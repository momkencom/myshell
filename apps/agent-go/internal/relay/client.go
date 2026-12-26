package relay

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/rand"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"

	"myshell/agent-go/internal/config"
	"myshell/agent-go/internal/metrics"
	"myshell/agent-go/internal/runtime"
	"myshell/agent-go/internal/ws"
)

var (
	reqIDPattern = regexp.MustCompile(`(?i)^req_[0-9a-f-]{36}$`)
	allowedTools = map[string]bool{
		"browser.navigate": true, "browser.extract": true, "browser.screenshot": true,
		"browser.click": true, "browser.type": true, "metrics.snapshot": true,
		"proxy.probe": true, "proxy.http_request": true,
		"backup.create": true, "backup.verify": true, "backup.prune": true,
		"tunnel.open": true, "tunnel.close": true, "tunnel.probe": true,
		"command.exec": true, "files.list": true, "files.read": true, "files.search": true,
		"files.write": true, "files.edit": true, "files.mkdir": true, "files.rename": true,
		"files.delete": true, "system.updates": true,
		"agent.version": true, "agent.upgrade": true,
		"skills.list": true, "skills.load": true, "skills.install": true, "skills.uninstall": true,
		"skills.check": true, "skills.update": true,
		"plugin.install": true, "plugin.start": true, "plugin.stop": true, "plugin.restart": true,
		"plugin.health": true, "plugin.check-prereqs": true, "plugin.discover-local": true,
		"plugin.discover": true, "plugin.invoke": true, "plugin.logs": true, "plugin.uninstall": true,
	}
)

type ExecuteEnvelope struct {
	RequestID string                 `json:"requestId"`
	DeviceID  string                 `json:"deviceId"`
	ExpiresAt string                 `json:"expiresAt"`
	Payload   runtime.ExecutionInput `json:"payload"`
}

var riskRank = map[string]int{"read": 0, "write": 1, "destructive": 2, "privileged": 3}

// minimumRiskForTool is an agent-side safety floor. The server may raise a
// tool's risk classification, but it must never downgrade the local minimum.
func minimumRiskForTool(input runtime.ExecutionInput) string {
	switch input.ToolName {
	case "metrics.snapshot", "agent.version",
		"browser.navigate", "browser.extract", "browser.screenshot",
		"proxy.probe", "files.list", "files.read", "files.search", "system.updates",
		"backup.verify", "tunnel.probe", "skills.list", "skills.load", "skills.check",
		"plugin.health", "plugin.check-prereqs", "plugin.discover-local",
		"plugin.logs":
		return "read"
	case "plugin.discover":
		if input.PluginPayload != nil {
			transport, _ := input.PluginPayload["transport"].(string)
			t := strings.ToLower(strings.TrimSpace(transport))
			if t == "stdio-mcp" || t == "dual-http-mcp" {
				return "privileged"
			}
		}
		return "read"
	case "files.write", "files.edit", "files.mkdir", "files.rename",
		"backup.create", "tunnel.open", "tunnel.close",
		"skills.install", "skills.update", "plugin.stop",
		"browser.click", "browser.type":
		return "write"
	case "plugin.install":
		if input.PluginPayload != nil {
			if steps, ok := input.PluginPayload["installSteps"].([]any); ok && len(steps) > 0 {
				return "privileged"
			}
		}
		return "write"
	case "plugin.start", "plugin.restart":
		if input.PluginPayload != nil {
			if cmd, ok := input.PluginPayload["command"].(string); ok && strings.TrimSpace(cmd) != "" {
				return "privileged"
			}
		}
		return "write"
	case "files.delete", "backup.prune", "skills.uninstall", "plugin.uninstall":
		return "destructive"
	case "proxy.http_request":
		var request struct { Method string `json:"method"` }
		if err := json.Unmarshal([]byte(input.Content), &request); err != nil { return "privileged" }
		switch strings.ToUpper(strings.TrimSpace(request.Method)) {
		case "GET", "HEAD", "OPTIONS": return "read"
		case "DELETE": return "destructive"
		case "POST", "PUT", "PATCH": return "write"
		default: return "privileged"
		}
	case "command.exec", "agent.upgrade", "plugin.invoke":
		return "privileged"
	default:
		return "privileged"
	}
}

func IsValidExecuteEnvelope(env ExecuteEnvelope, expectedDeviceID string, now time.Time) bool {
	if !reqIDPattern.MatchString(env.RequestID) || env.DeviceID != expectedDeviceID {
		return false
	}
	if err := config.ValidateDeviceID(expectedDeviceID); err != nil {
		return false
	}
	exp, err := time.Parse(time.RFC3339, env.ExpiresAt)
	if err != nil {
		return false
	}
	if !exp.After(now) || exp.After(now.Add(5*time.Minute)) {
		return false
	}
	if !allowedTools[env.Payload.ToolName] {
		return false
	}
	toolGroup := strings.TrimSpace(env.Payload.ToolGroup)
	if toolGroup == "" || len(toolGroup) > 64 || config.HasControlChars(toolGroup) {
		return false
	}
	if len(env.Payload.Path) > 4096 || strings.ContainsRune(env.Payload.Path, 0) {
		return false
	}
	if len(env.Payload.Destination) > 4096 || strings.ContainsRune(env.Payload.Destination, 0) {
		return false
	}
	if len(env.Payload.Command) > 16384 || strings.ContainsRune(env.Payload.Command, 0) {
		return false
	}
	if len(env.Payload.SessionID) > 128 || config.HasControlChars(env.Payload.SessionID) {
		return false
	}
	if len(env.Payload.Source) > 64 || config.HasControlChars(env.Payload.Source) {
		return false
	}
	minimumRisk := minimumRiskForTool(env.Payload)
	providedRisk, providedKnown := riskRank[env.Payload.Risk]
	minimumRank, minimumKnown := riskRank[minimumRisk]
	if !providedKnown || !minimumKnown || providedRisk < minimumRank {
		return false
	}
	return true
}

type Client struct {
	Creds         config.Credentials
	AgentVersion  string
	GetPolicy     func() config.DevicePolicy
	OnState       func(state string)
	OnUpgraded    func()
	OnPolicySyncError func(error)
	tunnelManager *runtime.TunnelManager
	mu            sync.Mutex
	consumed      map[string]int64
	activeExecs   int
	maxConcurrent int
	policyRevision string
}

func (c *Client) resolvedVersion() string {
	if strings.TrimSpace(c.AgentVersion) != "" {
		return strings.TrimSpace(c.AgentVersion)
	}
	return config.DefaultVersion
}

func NewClient(creds config.Credentials, getPolicy func() config.DevicePolicy) *Client {
	return &Client{
		Creds:         creds,
		GetPolicy:     getPolicy,
		tunnelManager: runtime.NewTunnelManager(),
		consumed:      map[string]int64{},
		maxConcurrent: 4,
	}
}

func (c *Client) Run(ctx context.Context) error {
	attempt := 0
	for {
		if ctx.Err() != nil {
			c.tunnelManager.CloseAll()
			c.emitState("stopped")
			return ctx.Err()
		}
		c.emitState("connecting")
		connectionStartedAt := time.Now()
		err := c.runOnce(ctx)
		c.tunnelManager.CloseAll()
		if ctx.Err() != nil {
			c.emitState("stopped")
			return ctx.Err()
		}
		// A connection that stayed healthy for a full minute resets the
		// backoff, so a later transient drop retries promptly instead of
		// inheriting the maximum delay from an earlier outage.
		if err == nil || time.Since(connectionStartedAt) >= time.Minute {
			attempt = 0
		}
		c.emitState("disconnected")
		base := math.Min(30000, 1000*math.Pow(2, math.Min(float64(attempt), 16)))
		jitter := 0.5 + rand.Float64()*0.5
		delay := time.Duration(base*jitter) * time.Millisecond
		attempt++
		select {
		case <-ctx.Done():
			c.emitState("stopped")
			return ctx.Err()
		case <-time.After(delay):
		}
	}
}

func (c *Client) emitState(state string) {
	if c.OnState != nil {
		c.OnState(state)
	}
}

type socketProofConn interface {
	SetReadTimeout(time.Duration) error
	ReadText() ([]byte, error)
	WriteText([]byte) error
}

func (c *Client) completeSocketProof(conn socketProofConn) error {
	if err := conn.SetReadTimeout(15 * time.Second); err != nil {
		return err
	}
	raw, err := conn.ReadText()
	if err != nil {
		return fmt.Errorf("agent-socket-proof-handshake-failed: %w", err)
	}
	var challenge struct {
		Type         string `json:"type"`
		ChallengeID  string `json:"challengeId"`
		MessageBase64 string `json:"messageBase64"`
	}
	if err := json.Unmarshal(raw, &challenge); err != nil {
		return fmt.Errorf("agent-socket-proof-invalid-challenge: %w", err)
	}
	if challenge.Type == "device_proof_not_required" {
		return nil
	}
	if challenge.Type != "device_proof_challenge" ||
		config.ValidateChallengeID(challenge.ChallengeID) != nil ||
		strings.TrimSpace(challenge.MessageBase64) == "" {
		return errors.New("agent-socket-proof-unexpected-handshake-frame")
	}
	msgBytes, err := config.DecodeChallengeNonce(challenge.MessageBase64)
	if err != nil {
		return fmt.Errorf("agent-socket-proof-invalid-nonce: %w", err)
	}
	var structured struct {
		Protocol string `json:"protocol"`
		DeviceID string `json:"deviceId"`
	}
	if json.Unmarshal(msgBytes, &structured) == nil {
		if structured.Protocol != "" && structured.Protocol != "myshell-agent-ws-pop-v1" {
			return errors.New("agent-socket-proof-protocol-mismatch")
		}
		if structured.DeviceID != "" && structured.DeviceID != c.Creds.DeviceID {
			return errors.New("agent-socket-proof-device-mismatch")
		}
	}
	identity, err := config.LoadIdentity()
	if err != nil {
		return fmt.Errorf("agent-socket-proof-identity-unavailable: %w", err)
	}
	if c.Creds.PublicKeyBase64 == "" || identity.PublicKeyBase64() != c.Creds.PublicKeyBase64 {
		return errors.New("agent-socket-proof-identity-mismatch")
	}
	signature, err := identity.SignBase64(challenge.MessageBase64)
	if err != nil {
		return fmt.Errorf("agent-socket-proof-sign-failed: %w", err)
	}
	proof, err := json.Marshal(map[string]string{
		"type": "device_proof",
		"challengeId": challenge.ChallengeID,
		"signature": signature,
	})
	if err != nil {
		return err
	}
	if err := conn.WriteText(proof); err != nil {
		return fmt.Errorf("agent-socket-proof-send-failed: %w", err)
	}
	ackRaw, err := conn.ReadText()
	if err != nil {
		return fmt.Errorf("agent-socket-proof-ack-failed: %w", err)
	}
	var ack struct {
		Type string `json:"type"`
	}
	if err := json.Unmarshal(ackRaw, &ack); err != nil || ack.Type != "device_proof_ok" {
		return errors.New("agent-socket-proof-rejected")
	}
	return nil
}

func (c *Client) runOnce(ctx context.Context) error {
	safeServerURL, err := config.ValidateServerURL(c.Creds.ServerURL)
	if err != nil {
		return err
	}
	if err := config.ValidateDeviceID(c.Creds.DeviceID); err != nil {
		return err
	}
	if err := config.ValidateAgentToken(c.Creds.AgentToken); err != nil {
		return err
	}
	relayURL := config.RelayWebSocketURL(safeServerURL)
	headers := http.Header{}
	headers.Set("Authorization", "Bearer "+c.Creds.AgentToken)
	headers.Set("X-MyShell-Device-Id", c.Creds.DeviceID)
	headers.Set("X-MyShell-Agent-Version", c.resolvedVersion())
	headers.Set("X-MyShell-Agent-Capabilities", "ws-pop-v1")

	conn, err := ws.Dial(relayURL, headers, 10*time.Second)
	if err != nil {
		return err
	}
	defer conn.Close(1000, "agent-shutdown")
	if err := c.completeSocketProof(conn); err != nil {
		return err
	}
	c.syncPolicy(ctx)
	c.emitState("connected")

	done := make(chan struct{})
	defer close(done)

	go func() {
		select {
		case <-ctx.Done():
			_ = conn.Close(1000, "agent-shutdown")
		case <-done:
		}
	}()

	// Application heartbeats keep the server's device liveness current. RFC 6455
	// pings additionally detect half-open TCP connections where writes appear to
	// succeed but the peer is no longer reachable.
	sendHeartbeat := func() error {
		payload, err := json.Marshal(map[string]any{
			"type":         "heartbeat",
			"agentVersion": c.resolvedVersion(),
			"metrics":      metrics.Collect(),
		})
		if err != nil { return err }
		return conn.WriteText(payload)
	}
	if err := sendHeartbeat(); err != nil { return err }
	go func() {
		t := time.NewTicker(25 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-done:
				return
			case <-ctx.Done():
				return
			case <-t.C:
				c.syncPolicy(ctx)
				if err := sendHeartbeat(); err != nil {
					_ = conn.Close(1011, "heartbeat-write-failed")
					return
				}
				if err := conn.Ping([]byte("myshell-agent")); err != nil {
					_ = conn.Close(1011, "websocket-ping-failed")
					return
				}
			}
		}
	}()

	for {
		// The server's WebSocket implementation automatically answers control
		// pings. A missing pong/read for 75s is treated as a dead relay and the
		// outer Run loop reconnects with bounded exponential backoff.
		if err := conn.SetReadTimeout(75 * time.Second); err != nil {
			return err
		}
		raw, err := conn.ReadText()
		if err != nil {
			return err
		}
		var msg struct {
			Type        string          `json:"type"`
			Envelope    ExecuteEnvelope `json:"envelope"`
			TunnelID    string          `json:"tunnelId"`
			StreamID    string          `json:"streamId"`
			ChunkBase64 string          `json:"chunkBase64"`
			Reason      string          `json:"reason"`
		}
		if json.Unmarshal(raw, &msg) != nil {
			continue
		}
		if (msg.Type == "tunnel_stream_open" || msg.Type == "tunnel_stream_data" || msg.Type == "tunnel_stream_close") &&
			msg.TunnelID != "" && msg.StreamID != "" {
			inbound := runtime.TunnelInboundFrame{
				Type:        msg.Type,
				TunnelID:    msg.TunnelID,
				StreamID:    msg.StreamID,
				ChunkBase64: msg.ChunkBase64,
				Reason:      msg.Reason,
			}
			send := func(out runtime.TunnelOutboundFrame) {
				if data, err := json.Marshal(out); err == nil {
					_ = conn.WriteText(data)
				}
			}
			if msg.Type == "tunnel_stream_open" {
				go c.tunnelManager.HandleStreamFrame(inbound, send)
			} else {
				c.tunnelManager.HandleStreamFrame(inbound, send)
			}
			continue
		}
		if msg.Type != "execute" || !IsValidExecuteEnvelope(msg.Envelope, c.Creds.DeviceID, time.Now()) {
			continue
		}
		c.dispatchExecute(conn, msg.Envelope)
	}
}

func (c *Client) syncPolicy(parent context.Context) {
	ctx, cancel := context.WithTimeout(parent, 10*time.Second)
	defer cancel()
	revision, err := syncCloudPolicy(ctx, c.Creds, c.policyRevision)
	if err != nil {
		if c.OnPolicySyncError != nil {
			c.OnPolicySyncError(err)
		}
		return
	}
	c.policyRevision = revision
}

func (c *Client) pruneConsumedLocked(nowMs int64) {
	for nonce, exp := range c.consumed {
		if exp <= nowMs {
			delete(c.consumed, nonce)
		}
	}
	// Safety cap to prevent unbounded memory growth under abnormal load.
	if len(c.consumed) > 4096 {
		for nonce := range c.consumed {
			delete(c.consumed, nonce)
			if len(c.consumed) <= 2048 {
				break
			}
		}
	}
}

func (c *Client) approvalGranted(env ExecuteEnvelope) bool {
	// The authenticated gateway may mark its own narrowly scoped tunnel
	// lifecycle requests as internally approved. User-originated privileged
	// operations still require a single-use, device-bound approval token.
	approved := env.Payload.Source == "internal" &&
		env.Payload.ApprovalGranted &&
		(env.Payload.ToolName == "tunnel.open" || env.Payload.ToolName == "tunnel.close")
	if env.Payload.ApprovalToken != "" && c.Creds.AgentToken != "" {
		nowMs := time.Now().UnixMilli()
		c.mu.Lock()
		c.pruneConsumedLocked(nowMs)
		seen := make(map[string]bool, len(c.consumed))
		for nonce := range c.consumed {
			seen[nonce] = true
		}
		tokenApproved := runtime.VerifyApprovalToken(
			runtime.HashAgentTokenForApproval(c.Creds.AgentToken),
			env.Payload.ApprovalToken,
			c.Creds.DeviceID,
			env.Payload.ToolName,
			seen,
		)
		if tokenApproved {
			for nonce := range seen {
				if _, exists := c.consumed[nonce]; !exists {
					c.consumed[nonce] = nowMs + int64((15*time.Minute)/time.Millisecond)
				}
			}
		}
		c.mu.Unlock()
		approved = approved || tokenApproved
	}
	return approved
}

func (c *Client) dispatchExecute(conn *ws.Conn, env ExecuteEnvelope) {
	c.mu.Lock()
	if c.activeExecs >= c.maxConcurrent {
		c.mu.Unlock()
		resp, _ := json.Marshal(map[string]any{
			"type": "result",
			"payload": map[string]any{
				"requestId":     env.RequestID,
				"allowed":       false,
				"reason":        "agent-busy",
				"redactedCount": 0,
				"truncated":     false,
			},
		})
		_ = conn.WriteText(resp)
		return
	}
	c.activeExecs++
	c.mu.Unlock()
	go c.handleExecute(conn, env)
}

func (c *Client) handleExecute(conn *ws.Conn, env ExecuteEnvelope) {
	defer func() {
		c.mu.Lock()
		c.activeExecs--
		c.mu.Unlock()
	}()

	policy := c.GetPolicy()
	verifiedApproval := c.approvalGranted(env)

	input := env.Payload
	input.Policy = policy
	input.TunnelManager = c.tunnelManager
	input.ApprovalGranted = verifiedApproval
	input.AgentVersion = c.resolvedVersion()
	input.ServerURL = c.Creds.ServerURL

	res := runtime.Execute(input)
	payload := map[string]any{
		"requestId":     env.RequestID,
		"allowed":       res.Allowed,
		"reason":        res.Reason,
		"redactedCount": res.RedactedCount,
		"truncated":     res.Truncated,
	}
	if res.Output != "" {
		payload["output"] = res.Output
	}
	if res.ImageBase64 != "" {
		payload["imageBase64"] = res.ImageBase64
	}
	if res.ImageMimeType != "" {
		payload["imageMimeType"] = res.ImageMimeType
	}
	raw, _ := json.Marshal(map[string]any{"type": "result", "payload": payload})
	_ = conn.WriteText(raw)

	if env.Payload.ToolName == "agent.upgrade" && res.Allowed && c.OnUpgraded != nil {
		time.AfterFunc(800*time.Millisecond, c.OnUpgraded)
	}
}
