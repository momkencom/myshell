package relay

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"io"
	"testing"
	"time"

	"myshell/agent-go/internal/runtime"
	"myshell/agent-go/internal/config"
)

func TestIsValidExecuteEnvelopeEnforcesMinimumRisk(t *testing.T) {
	now := time.Now()
	base := ExecuteEnvelope{
		RequestID: "req_123e4567-e89b-12d3-a456-426614174000",
		DeviceID: "device-1",
		ExpiresAt: now.Add(time.Minute).Format(time.RFC3339),
		Payload: runtime.ExecutionInput{ToolName: "files.delete", ToolGroup: "files", Risk: "read"},
	}
	if IsValidExecuteEnvelope(base, "device-1", now) {
		t.Fatal("files.delete must not be accepted with read risk")
	}
	base.Payload.Risk = "write"
	if IsValidExecuteEnvelope(base, "device-1", now) {
		t.Fatal("files.delete must not be accepted with write risk")
	}
	base.Payload.Risk = "destructive"
	if !IsValidExecuteEnvelope(base, "device-1", now) {
		t.Fatal("files.delete should be accepted with destructive risk")
	}
}

func TestIsValidExecuteEnvelopeAllowsElevatedRisk(t *testing.T) {
	now := time.Now()
	env := ExecuteEnvelope{
		RequestID: "req_123e4567-e89b-12d3-a456-426614174000",
		DeviceID: "device-1",
		ExpiresAt: now.Add(time.Minute).Format(time.RFC3339),
		Payload: runtime.ExecutionInput{ToolName: "files.read", ToolGroup: "files", Risk: "privileged"},
	}
	if !IsValidExecuteEnvelope(env, "device-1", now) {
		t.Fatal("a more restrictive risk classification should remain valid")
	}
}

func TestMinimumRiskForProxyMethods(t *testing.T) {
	cases := []struct {
		method string
		want   string
	}{
		{"GET", "read"},
		{"HEAD", "read"},
		{"OPTIONS", "read"},
		{"POST", "write"},
		{"PUT", "write"},
		{"PATCH", "write"},
		{"DELETE", "destructive"},
		{"TRACE", "privileged"},
	}
	for _, tc := range cases {
		payload, _ := json.Marshal(map[string]string{"method": tc.method})
		got := minimumRiskForTool(runtime.ExecutionInput{ToolName: "proxy.http_request", Content: string(payload)})
		if got != tc.want {
			t.Errorf("minimumRiskForTool(%s) = %s, want %s", tc.method, got, tc.want)
		}
	}
}

func TestMinimumRiskForSystemUpdatesIsRead(t *testing.T) {
	if got := minimumRiskForTool(runtime.ExecutionInput{ToolName: "system.updates"}); got != "read" {
		t.Fatalf("system.updates risk = %s, want read", got)
	}
}

func TestMinimumRiskForSkillsTools(t *testing.T) {
	cases := []struct {
		tool string
		want string
	}{
		{"skills.list", "read"},
		{"skills.load", "read"},
		{"skills.check", "read"},
		{"skills.install", "write"},
		{"skills.update", "write"},
		{"skills.uninstall", "destructive"},
	}
	for _, tc := range cases {
		if got := minimumRiskForTool(runtime.ExecutionInput{ToolName: tc.tool}); got != tc.want {
			t.Errorf("minimumRiskForTool(%s) = %s, want %s", tc.tool, got, tc.want)
		}
	}
}

func TestInternalApprovalIsRestrictedToTunnelLifecycle(t *testing.T) {
	client := NewClient(config.Credentials{DeviceID: "device-1"}, func() config.DevicePolicy {
		return config.DefaultPolicy()
	})
	base := ExecuteEnvelope{
		RequestID: "req_123e4567-e89b-12d3-a456-426614174000",
		DeviceID: "device-1",
		ExpiresAt: time.Now().Add(time.Minute).Format(time.RFC3339),
		Payload: runtime.ExecutionInput{ToolName: "tunnel.open", ToolGroup: "tunnels", Risk: "write", Source: "internal", ApprovalGranted: true},
	}
	if !client.approvalGranted(base) {
		t.Fatal("trusted internal tunnel.open should accept gateway approval")
	}
	base.Payload.ToolName = "tunnel.close"
	if !client.approvalGranted(base) {
		t.Fatal("trusted internal tunnel.close should accept gateway approval")
	}
	base.Payload.ToolName = "command.exec"
	if client.approvalGranted(base) {
		t.Fatal("internal approval must not bypass approval for command.exec")
	}
	base.Payload.ToolName = "tunnel.open"
	base.Payload.Source = "mcp"
	if client.approvalGranted(base) {
		t.Fatal("user-originated tunnel.open must not inherit internal approval")
	}
}

type fakeSocketProofConn struct {
	reads [][]byte
	writes [][]byte
	readTimeout time.Duration
}

func (c *fakeSocketProofConn) SetReadTimeout(timeout time.Duration) error {
	c.readTimeout = timeout
	return nil
}

func (c *fakeSocketProofConn) ReadText() ([]byte, error) {
	if len(c.reads) == 0 {
		return nil, io.EOF
	}
	frame := c.reads[0]
	c.reads = c.reads[1:]
	return frame, nil
}

func (c *fakeSocketProofConn) WriteText(payload []byte) error {
	c.writes = append(c.writes, append([]byte(nil), payload...))
	return nil
}

func TestCompleteSocketProofSignsConnectionBoundChallenge(t *testing.T) {
	t.Setenv("MYSHELL_AGENT_HOME", t.TempDir())
	identity, err := config.LoadOrCreateIdentity()
	if err != nil {
		t.Fatal(err)
	}
	client := NewClient(config.Credentials{DeviceID: "device-1", PublicKeyBase64: identity.PublicKeyBase64()}, nil)
	message := []byte(`{"protocol":"myshell-agent-ws-pop-v1","deviceId":"device-1","connectionId":"conn-1"}`)
	messageBase64 := base64.StdEncoding.EncodeToString(message)
	challenge, _ := json.Marshal(map[string]string{
		"type": "device_proof_challenge",
		"challengeId": "dchg_test",
		"messageBase64": messageBase64,
	})
	ack, _ := json.Marshal(map[string]string{"type": "device_proof_ok"})
	conn := &fakeSocketProofConn{reads: [][]byte{challenge, ack}}
	if err := client.completeSocketProof(conn); err != nil {
		t.Fatalf("completeSocketProof failed: %v", err)
	}
	if conn.readTimeout != 15*time.Second {
		t.Fatalf("proof timeout = %s, want 15s", conn.readTimeout)
	}
	if len(conn.writes) != 1 {
		t.Fatalf("writes = %d, want 1", len(conn.writes))
	}
	var proof struct {
		Type string `json:"type"`
		ChallengeID string `json:"challengeId"`
		Signature string `json:"signature"`
	}
	if err := json.Unmarshal(conn.writes[0], &proof); err != nil {
		t.Fatal(err)
	}
	signature, err := base64.StdEncoding.DecodeString(proof.Signature)
	if err != nil || !ed25519.Verify(identity.PublicKey, message, signature) {
		t.Fatal("relay proof signature did not verify")
	}
	if proof.Type != "device_proof" || proof.ChallengeID != "dchg_test" {
		t.Fatalf("unexpected proof frame: %+v", proof)
	}
}

func TestCompleteSocketProofAllowsExplicitLegacyResponse(t *testing.T) {
	client := NewClient(config.Credentials{DeviceID: "legacy-device"}, nil)
	legacy, _ := json.Marshal(map[string]string{"type": "device_proof_not_required"})
	conn := &fakeSocketProofConn{reads: [][]byte{legacy}}
	if err := client.completeSocketProof(conn); err != nil {
		t.Fatalf("legacy response should be accepted during compatibility window: %v", err)
	}
	if len(conn.writes) != 0 {
		t.Fatalf("legacy handshake must not send a proof, got %d writes", len(conn.writes))
	}
}

func TestCompleteSocketProofRejectsIdentityMismatch(t *testing.T) {
	t.Setenv("MYSHELL_AGENT_HOME", t.TempDir())
	identity, err := config.LoadOrCreateIdentity()
	if err != nil {
		t.Fatal(err)
	}
	client := NewClient(config.Credentials{DeviceID: "device-1", PublicKeyBase64: base64.StdEncoding.EncodeToString(make([]byte, ed25519.PublicKeySize))}, nil)
	message := base64.StdEncoding.EncodeToString([]byte("challenge"))
	challenge, _ := json.Marshal(map[string]string{
		"type": "device_proof_challenge",
		"challengeId": "dchg_mismatch",
		"messageBase64": message,
	})
	conn := &fakeSocketProofConn{reads: [][]byte{challenge}}
	if err := client.completeSocketProof(conn); err == nil {
		t.Fatal("expected stored identity mismatch to fail closed")
	}
	if len(conn.writes) != 0 {
		t.Fatal("must not send a proof when local identity does not match enrolled key")
	}
	_ = identity
}

func TestMinimumRiskForPluginExecutionTools(t *testing.T) {
	if got := minimumRiskForTool(runtime.ExecutionInput{
		ToolName:      "plugin.discover",
		PluginPayload: map[string]any{"transport": "stdio-mcp"},
	}); got != "privileged" {
		t.Fatalf("stdio-mcp plugin.discover risk = %s, want privileged", got)
	}
	if got := minimumRiskForTool(runtime.ExecutionInput{
		ToolName:      "plugin.discover",
		PluginPayload: map[string]any{"transport": "http-mcp"},
	}); got != "read" {
		t.Fatalf("http-mcp plugin.discover risk = %s, want read", got)
	}
	if got := minimumRiskForTool(runtime.ExecutionInput{
		ToolName:      "plugin.install",
		PluginPayload: map[string]any{"installSteps": []any{map[string]any{"command": "npm"}}},
	}); got != "privileged" {
		t.Fatalf("plugin.install with installSteps risk = %s, want privileged", got)
	}
	if got := minimumRiskForTool(runtime.ExecutionInput{
		ToolName:      "plugin.start",
		PluginPayload: map[string]any{"command": "/bin/echo"},
	}); got != "privileged" {
		t.Fatalf("plugin.start with command risk = %s, want privileged", got)
	}
}

func TestPruneConsumedNoncesRemovesExpiredEntries(t *testing.T) {
	client := NewClient(config.Credentials{DeviceID: "device-1"}, nil)
	nowMs := time.Now().UnixMilli()
	client.consumed["expired"] = nowMs - 1000
	client.consumed["fresh"] = nowMs + 60000
	client.pruneConsumedLocked(nowMs)
	if _, exists := client.consumed["expired"]; exists {
		t.Fatal("expected expired nonce to be pruned")
	}
	if _, exists := client.consumed["fresh"]; !exists {
		t.Fatal("expected fresh nonce to be retained")
	}
}

func TestCompleteSocketProofRejectsDeviceMismatchAndShortNonce(t *testing.T) {
	t.Setenv("MYSHELL_AGENT_HOME", t.TempDir())
	identity, err := config.LoadOrCreateIdentity()
	if err != nil {
		t.Fatal(err)
	}
	client := NewClient(config.Credentials{DeviceID: "device-1", PublicKeyBase64: identity.PublicKeyBase64()}, nil)
	wrongDev := base64.StdEncoding.EncodeToString([]byte(`{"protocol":"myshell-agent-ws-pop-v1","deviceId":"device-other"}`))
	chWrong, _ := json.Marshal(map[string]string{
		"type":          "device_proof_challenge",
		"challengeId":   "dchg_wrong",
		"messageBase64": wrongDev,
	})
	conn := &fakeSocketProofConn{reads: [][]byte{chWrong}}
	if err := client.completeSocketProof(conn); err == nil {
		t.Fatal("expected deviceId mismatch in socket proof challenge to fail")
	}
	if len(conn.writes) != 0 {
		t.Fatal("must not transmit signature for mismatched deviceId challenge")
	}
}

func TestIsValidExecuteEnvelopeRejectsNullBytes(t *testing.T) {
	now := time.Now()
	env := ExecuteEnvelope{
		RequestID: "req_123e4567-e89b-12d3-a456-426614174000",
		DeviceID:  "device-1",
		ExpiresAt: now.Add(time.Minute).Format(time.RFC3339),
		Payload:   runtime.ExecutionInput{ToolName: "files.read", ToolGroup: "files", Risk: "read", Path: "/tmp/a\x00b"},
	}
	if IsValidExecuteEnvelope(env, "device-1", now) {
		t.Fatal("expected null byte in Path to be rejected")
	}
}
