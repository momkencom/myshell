package runtime

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"net/url"
	"os/exec"
	"strings"
	"sync"
	"time"

	"myshell/agent-go/internal/ws"
)

type cdpSession struct {
	cmd      *exec.Cmd
	wsURL    string
	conn     *ws.Conn
	port     int
	lastURL  string
	mu       sync.Mutex
	nextID   int
	lastUsed time.Time
	done     chan struct{}
}

var (
	browserMu       sync.Mutex
	browserSessions = map[string]*cdpSession{}
)

func findChromium() (string, error) {
	candidates := []string{
		"chromium",
		"chromium-browser",
		"google-chrome",
		"google-chrome-stable",
	}
	for _, bin := range candidates {
		if path, err := exec.LookPath(bin); err == nil {
			return path, nil
		}
	}
	return "", errors.New("chromium-not-installed")
}

var browserSpecialUseNetworks = func() []*net.IPNet {
	cidrs := []string{
		"0.0.0.0/8", "100.64.0.0/10", "192.0.0.0/24", "192.0.2.0/24",
		"192.88.99.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24",
		"224.0.0.0/4", "240.0.0.0/4",
		"2001:db8::/32", "2001:10::/28", "2001:20::/28", "2002::/16",
		"64:ff9b:1::/48",
	}
	networks := make([]*net.IPNet, 0, len(cidrs))
	for _, cidr := range cidrs {
		_, network, err := net.ParseCIDR(cidr)
		if err == nil {
			networks = append(networks, network)
		}
	}
	return networks
}()

var browserMetadataIPs = []net.IP{
	net.ParseIP("100.100.100.200"),
	net.ParseIP("fd00:ec2::254"),
}

func browserIPBlocked(ip net.IP, allowLocal bool) bool {
	if ip == nil {
		return true
	}
	if v4 := ip.To4(); v4 != nil {
		ip = v4
	}
	if ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() || ip.IsMulticast() {
		return true
	}
	for _, metadataIP := range browserMetadataIPs {
		if ip.Equal(metadataIP) {
			return true
		}
	}
	for _, network := range browserSpecialUseNetworks {
		if network.Contains(ip) {
			return true
		}
	}
	if allowLocal {
		return false
	}
	return ip.IsLoopback() || ip.IsPrivate()
}

func validateOutboundURL(raw string, allowLocalEnv string) error {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" || u.User != nil {
		return errors.New("invalid-url")
	}
	if scheme := strings.ToLower(u.Scheme); scheme != "http" && scheme != "https" {
		return errors.New("unsupported-url-scheme")
	}
	host := strings.ToLower(strings.TrimSuffix(u.Hostname(), "."))
	allowLocal := allowLocalEnv != "" && os.Getenv(allowLocalEnv) == "true"
	if host == "" || host == "metadata" || host == "metadata.google.internal" ||
		strings.HasSuffix(host, ".metadata.google.internal") ||
		strings.HasPrefix(host, "169.254.") || strings.HasPrefix(host, "fe80:") {
		return errors.New("ssrf-blocked-host")
	}
	if !allowLocal && (host == "localhost" || strings.HasSuffix(host, ".localhost") ||
		strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal") ||
		strings.HasSuffix(host, ".lan") || strings.HasSuffix(host, ".home") ||
		strings.HasSuffix(host, ".corp")) {
		return errors.New("ssrf-blocked-host")
	}
	if ip := net.ParseIP(host); ip != nil {
		if browserIPBlocked(ip, allowLocal) {
			return errors.New("ssrf-blocked-host")
		}
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	ips, lookupErr := net.DefaultResolver.LookupIP(ctx, "ip", host)
	if lookupErr != nil || len(ips) == 0 {
		if allowLocal {
			return nil
		}
		return errors.New("host-resolution-failed")
	}
	for _, ip := range ips {
		if browserIPBlocked(ip, allowLocal) {
			return errors.New("ssrf-blocked-host")
		}
	}
	return nil
}

func validateBrowserURL(raw string) error {
	err := validateOutboundURL(raw, "MYSHELL_ALLOW_LOCAL_BROWSER")
	if err != nil {
		if err.Error() == "invalid-url" {
			return errors.New("invalid-browser-url")
		}
		if err.Error() == "host-resolution-failed" {
			return errors.New("browser-host-resolution-failed")
		}
	}
	return err
}

func browserNetworkBlockPatterns() []string {
	patterns := []string{
		"*://metadata/*", "*://metadata.google.internal/*", "*://*.metadata.google.internal/*",
		"*://169.254.*/*", "*://100.64.*/*", "*://100.100.100.200/*",
		"*://192.0.0.*/*", "*://192.0.2.*/*", "*://192.88.99.*/*",
		"*://198.18.*/*", "*://198.19.*/*", "*://198.51.100.*/*", "*://203.0.113.*/*",
		"*://224.*/*", "*://240.*/*", "*://[fe80:*]/*", "*://[2001:db8:*]/*",
		"*://[fd00:ec2::254]/*",
	}
	if os.Getenv("MYSHELL_ALLOW_LOCAL_BROWSER") != "true" {
		patterns = append(patterns, "*://localhost/*", "*://*.localhost/*", "*://*.local/*", "*://*.internal/*", "*://*.lan/*", "*://*.home/*", "*://*.corp/*",
			"*://0.0.0.0/*", "*://127.*/*", "*://10.*/*", "*://192.168.*/*",
			"*://[::1]/*", "*://[fc*]/*", "*://[fd*]/*")
		for second := 16; second <= 31; second++ {
			patterns = append(patterns, fmt.Sprintf("*://172.%d.*/*", second))
		}
	}
	return patterns
}

func closeCDPSession(session *cdpSession) {
	if session == nil {
		return
	}
	session.mu.Lock()
	conn := session.conn
	session.conn = nil
	session.mu.Unlock()
	if conn != nil {
		_ = conn.Close(1000, "session-closed")
	}
	if session.cmd == nil || session.cmd.Process == nil {
		return
	}
	_ = session.cmd.Process.Kill()
	if session.done != nil {
		select {
		case <-session.done:
		case <-time.After(2 * time.Second):
		}
	}
}

func pruneBrowserSessionsLocked(now time.Time) {
	for id, session := range browserSessions {
		exited := false
		if session.done != nil {
			select { case <-session.done: exited = true; default: }
		}
		if exited || now.Sub(session.lastUsed) > 10*time.Minute {
			delete(browserSessions, id)
			closeCDPSession(session)
		}
	}
}

func nextBrowserPortLocked() (int, error) {
	used := map[int]bool{}
	for _, session := range browserSessions { used[session.port] = true }
	for port := 9222; port < 9272; port++ {
		if !used[port] { return port, nil }
	}
	return 0, errors.New("browser-session-port-capacity-exceeded")
}

func ensureBrowserSession(sessionID string) (*cdpSession, error) {
	if sessionID == "" { sessionID = "default" }
	browserMu.Lock()
	defer browserMu.Unlock()
	now := time.Now()
	pruneBrowserSessionsLocked(now)
	if s, ok := browserSessions[sessionID]; ok { s.lastUsed = now; return s, nil }
	if len(browserSessions) >= 3 {
		oldestID := ""
		var oldest time.Time
		for id, session := range browserSessions {
			if oldestID == "" || session.lastUsed.Before(oldest) { oldestID, oldest = id, session.lastUsed }
		}
		if oldestID != "" { closeCDPSession(browserSessions[oldestID]); delete(browserSessions, oldestID) }
	}
	bin, err := findChromium()
	if err != nil { return nil, err }
	port, err := nextBrowserPortLocked()
	if err != nil { return nil, err }
	cmd := exec.Command(bin, "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
		"--remote-debugging-address=127.0.0.1",
		fmt.Sprintf("--remote-debugging-port=%d", port), "about:blank")
	if err := cmd.Start(); err != nil { return nil, fmt.Errorf("chromium-start-failed:%w", err) }
	done := make(chan struct{})
	go func() { _ = cmd.Wait(); close(done) }()
	var wsURL string
	client := &http.Client{Timeout: 2 * time.Second}
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		resp, reqErr := client.Get(fmt.Sprintf("http://127.0.0.1:%d/json/list", port))
		if reqErr == nil {
			body, _ := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
			_ = resp.Body.Close()
			var targets []struct {
				Type string `json:"type"`
				WebSocketDebuggerURL string `json:"webSocketDebuggerUrl"`
			}
			if json.Unmarshal(body, &targets) == nil {
				for _, target := range targets {
					if target.Type == "page" && target.WebSocketDebuggerURL != "" { wsURL = target.WebSocketDebuggerURL; break }
				}
			}
			if wsURL != "" { break }
		}
		select { case <-done: return nil, errors.New("chromium-exited-before-cdp-ready"); default: }
		time.Sleep(250 * time.Millisecond)
	}
	if wsURL == "" {
		closeCDPSession(&cdpSession{cmd: cmd, done: done})
		return nil, errors.New("chromium-cdp-unavailable")
	}
	s := &cdpSession{cmd: cmd, wsURL: wsURL, port: port, lastUsed: now, done: done}
	if _, err := s.call("Network.enable", map[string]any{}); err != nil {
		closeCDPSession(s)
		return nil, errors.New("chromium-network-guard-unavailable")
	}
	if _, err := s.call("Network.setBlockedURLs", map[string]any{"urls": browserNetworkBlockPatterns()}); err != nil {
		closeCDPSession(s)
		return nil, errors.New("chromium-network-guard-unavailable")
	}
	browserSessions[sessionID] = s
	return s, nil
}

func (s *cdpSession) ensureConnLocked() (*ws.Conn, error) {
	if s.conn != nil {
		return s.conn, nil
	}
	conn, err := ws.Dial(s.wsURL, http.Header{}, 5*time.Second)
	if err != nil {
		return nil, err
	}
	_ = conn.SetReadTimeout(15 * time.Second)
	s.conn = conn
	return conn, nil
}

func (s *cdpSession) dropConnLocked() {
	if s.conn != nil {
		_ = s.conn.Close(1000, "reset")
		s.conn = nil
	}
}

func (s *cdpSession) callLocked(method string, params map[string]any, waitEvent string, eventTimeout time.Duration) (map[string]any, error) {
	s.nextID++
	id := s.nextID

	conn, err := s.ensureConnLocked()
	if err != nil {
		return nil, err
	}

	req, err := json.Marshal(map[string]any{
		"id":     id,
		"method": method,
		"params": params,
	})
	if err != nil {
		return nil, err
	}
	if err := conn.WriteText(req); err != nil {
		s.dropConnLocked()
		return nil, err
	}

	deadline := time.Now().Add(15 * time.Second)
	var result map[string]any
	gotResponse := false
	for time.Now().Before(deadline) {
		raw, err := conn.ReadText()
		if err != nil {
			s.dropConnLocked()
			return nil, err
		}
		var msg struct {
			ID     int            `json:"id"`
			Method string         `json:"method"`
			Result map[string]any `json:"result"`
			Error  *struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(raw, &msg) != nil {
			continue
		}
		if msg.ID == id {
			if msg.Error != nil {
				return nil, errors.New(msg.Error.Message)
			}
			result = msg.Result
			gotResponse = true
			if waitEvent == "" {
				return result, nil
			}
			break
		}
	}
	if !gotResponse {
		return nil, errors.New("cdp-timeout")
	}
	if waitEvent != "" {
		evDeadline := time.Now().Add(eventTimeout)
		for time.Now().Before(evDeadline) {
			_ = conn.SetReadTimeout(time.Until(evDeadline))
			raw, err := conn.ReadText()
			if err != nil {
				break
			}
			var ev struct {
				Method string `json:"method"`
			}
			if json.Unmarshal(raw, &ev) == nil && ev.Method == waitEvent {
				break
			}
		}
		_ = conn.SetReadTimeout(15 * time.Second)
	}
	return result, nil
}

func (s *cdpSession) call(method string, params map[string]any) (map[string]any, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.callLocked(method, params, "", 0)
}

func cdpEvalBoolResult(res map[string]any) bool {
	if res == nil {
		return false
	}
	inner, ok := res["result"].(map[string]any)
	if !ok {
		return false
	}
	val, ok := inner["value"].(bool)
	return ok && val
}

func executeBrowserTool(input ExecutionInput) ExecutionOutput {
	s, err := ensureBrowserSession(input.SessionID)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	switch input.ToolName {
	case "browser.navigate":
		if err := validateBrowserURL(input.URL); err != nil {
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
		s.mu.Lock()
		if _, err := s.callLocked("Page.enable", map[string]any{}, "", 0); err != nil {
			s.mu.Unlock()
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
		if _, err := s.callLocked("Page.navigate", map[string]any{"url": input.URL}, "Page.loadEventFired", 2*time.Second); err != nil {
			s.mu.Unlock()
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
		s.lastURL = input.URL
		s.mu.Unlock()
		out, _ := json.Marshal(map[string]any{"url": input.URL, "status": "navigated"})
		return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}

	case "browser.extract":
		expr := "({title: document.title, url: location.href, text: (document.body?.innerText || '').slice(0, 32000)})"
		res, err := s.call("Runtime.evaluate", map[string]any{"expression": expr, "returnByValue": true})
		if err != nil {
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
		out, _ := json.Marshal(res["result"])
		return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}

	case "browser.screenshot":
		res, err := s.call("Page.captureScreenshot", map[string]any{
			"format":                "png",
			"captureBeyondViewport": input.FullPage,
		})
		if err != nil {
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
		b64, _ := res["data"].(string)
		return ExecutionOutput{
			Allowed:       true,
			Reason:        "permitted",
			Output:        `{"captured":true,"format":"png"}`,
			ImageBase64:   b64,
			ImageMimeType: "image/png",
		}

	case "browser.click":
		if strings.TrimSpace(input.Selector) == "" {
			return ExecutionOutput{Allowed: false, Reason: "browser-selector-required"}
		}
		selJSON, _ := json.Marshal(input.Selector)
		expr := fmt.Sprintf("(()=>{const el=document.querySelector(%s);if(!el)return false;el.click();return true;})()", selJSON)
		res, err := s.call("Runtime.evaluate", map[string]any{"expression": expr, "returnByValue": true})
		if err != nil {
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
		out, _ := json.Marshal(map[string]any{"clicked": cdpEvalBoolResult(res), "selector": input.Selector, "result": res["result"]})
		return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}

	case "browser.type":
		if strings.TrimSpace(input.Selector) == "" {
			return ExecutionOutput{Allowed: false, Reason: "browser-selector-required"}
		}
		selJSON, _ := json.Marshal(input.Selector)
		txtJSON, _ := json.Marshal(input.Text)
		expr := fmt.Sprintf("(()=>{const el=document.querySelector(%s);if(!el)return false;el.focus();el.value=%s;el.dispatchEvent(new Event('input',{bubbles:true}));return true;})()", selJSON, txtJSON)
		res, err := s.call("Runtime.evaluate", map[string]any{"expression": expr, "returnByValue": true})
		if err != nil {
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
		out, _ := json.Marshal(map[string]any{"typed": cdpEvalBoolResult(res), "selector": input.Selector, "result": res["result"]})
		return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
	}
	return ExecutionOutput{Allowed: false, Reason: "unsupported-browser-tool"}
}
