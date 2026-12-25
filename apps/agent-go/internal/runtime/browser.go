package runtime

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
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
	port     int
	lastURL  string
	mu       sync.Mutex
	nextID   int
	lastUsed time.Time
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

func validateBrowserURL(raw string) error {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return errors.New("invalid-browser-url")
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return errors.New("unsupported-url-scheme")
	}
	return nil
}

func ensureBrowserSession(sessionID string) (*cdpSession, error) {
	if sessionID == "" {
		sessionID = "default"
	}
	browserMu.Lock()
	defer browserMu.Unlock()
	if s, ok := browserSessions[sessionID]; ok {
		s.lastUsed = time.Now()
		return s, nil
	}
	bin, err := findChromium()
	if err != nil {
		return nil, err
	}
	port := 9222 + (len(browserSessions) % 50)
	cmd := exec.Command(
		bin,
		"--headless=new",
		"--no-sandbox",
		"--disable-gpu",
		"--disable-dev-shm-usage",
		fmt.Sprintf("--remote-debugging-port=%d", port),
		"about:blank",
	)
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("chromium-start-failed:%w", err)
	}
	var wsURL string
	client := &http.Client{Timeout: 2 * time.Second}
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		resp, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d/json/list", port))
		if err == nil {
			body, _ := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
			_ = resp.Body.Close()
			var targets []struct {
				Type                 string `json:"type"`
				WebSocketDebuggerURL string `json:"webSocketDebuggerUrl"`
			}
			if json.Unmarshal(body, &targets) == nil {
				for _, t := range targets {
					if t.Type == "page" && t.WebSocketDebuggerURL != "" {
						wsURL = t.WebSocketDebuggerURL
						break
					}
				}
			}
			if wsURL != "" {
				break
			}
		}
		time.Sleep(250 * time.Millisecond)
	}
	if wsURL == "" {
		_ = cmd.Process.Kill()
		return nil, errors.New("chromium-cdp-unavailable")
	}
	s := &cdpSession{cmd: cmd, wsURL: wsURL, port: port, lastUsed: time.Now()}
	browserSessions[sessionID] = s
	return s, nil
}

func (s *cdpSession) call(method string, params map[string]any) (map[string]any, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.nextID++
	id := s.nextID

	conn, err := ws.Dial(s.wsURL, http.Header{}, 5*time.Second)
	if err != nil {
		return nil, err
	}
	defer conn.Close(1000, "done")

	req, err := json.Marshal(map[string]any{
		"id":     id,
		"method": method,
		"params": params,
	})
	if err != nil {
		return nil, err
	}
	if err := conn.WriteText(req); err != nil {
		return nil, err
	}

	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		raw, err := conn.ReadText()
		if err != nil {
			return nil, err
		}
		var msg struct {
			ID     int            `json:"id"`
			Result map[string]any `json:"result"`
			Error  *struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(raw, &msg) != nil || msg.ID != id {
			continue
		}
		if msg.Error != nil {
			return nil, errors.New(msg.Error.Message)
		}
		return msg.Result, nil
	}
	return nil, errors.New("cdp-timeout")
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
		if _, err := s.call("Page.enable", map[string]any{}); err != nil {
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
		if _, err := s.call("Page.navigate", map[string]any{"url": input.URL}); err != nil {
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
		s.lastURL = input.URL
		time.Sleep(600 * time.Millisecond)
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
		out, _ := json.Marshal(map[string]any{"clicked": true, "selector": input.Selector, "result": res["result"]})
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
		out, _ := json.Marshal(map[string]any{"typed": true, "selector": input.Selector, "result": res["result"]})
		return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
	}
	return ExecutionOutput{Allowed: false, Reason: "unsupported-browser-tool"}
}
