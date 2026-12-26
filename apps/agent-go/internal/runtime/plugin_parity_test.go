package runtime

import (
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"myshell/agent-go/internal/config"
)

func TestPluginOperationsFailClosedOnMissingRequiredConfiguration(t *testing.T) {
	policy := config.DevicePolicy{Mode: "full", ShellEnabled: true}
	for _, test := range []struct {
		tool string
		payload map[string]any
		reason string
	}{
		{tool: "plugin.install", payload: map[string]any{"sourceType": "catalog"}, reason: "invalid-plugin-slug"},
		{tool: "plugin.start", payload: map[string]any{"pluginId": "missing-command"}, reason: "plugin-command-required"},
		{tool: "plugin.invoke", payload: map[string]any{"pluginId": "unknown", "transport": "unknown"}, reason: "plugin-transport-not-implemented"},
	} {
		t.Run(test.tool, func(t *testing.T) {
			got := Execute(ExecutionInput{ToolName: test.tool, Risk: "write", ApprovalGranted: true, Policy: policy, PluginPayload: test.payload})
			if got.Allowed || got.Reason != test.reason {
				t.Fatalf("%s must reject incomplete configuration: %+v", test.tool, got)
			}
			if got.Output != "" {
				t.Fatalf("denied %s returned output: %q", test.tool, got.Output)
			}
		})
	}
}

func TestPluginHealthReportsActualStoppedState(t *testing.T) {
	got := Execute(ExecutionInput{
		ToolName:      "plugin.health",
		Risk:          "read",
		Policy:        config.DevicePolicy{Mode: "full", ShellEnabled: true},
		PluginPayload: map[string]any{"pluginId": "missing-plugin"},
	})
	if !got.Allowed {
		t.Fatalf("plugin.health should report observed state: %+v", got)
	}
	if got.Output == "" {
		t.Fatal("plugin.health must return observed plugin state")
	}
}

func TestPluginInvokeSupportsLoopbackHTTPTransport(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			t.Errorf("expected POST, got %s", r.Method)
		}
		if r.URL.Path != "/invoke" {
			t.Errorf("expected /invoke, got %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer server.Close()

	addr := server.Listener.Addr().(*net.TCPAddr)
	got := Execute(ExecutionInput{
		ToolName: "plugin.invoke",
		Risk:     "read",
		Policy:   config.DevicePolicy{Mode: "full", ShellEnabled: true},
		PluginPayload: map[string]any{
			"pluginId": "http-plugin",
			"transport": "local-http",
			"httpHost": "127.0.0.1",
			"httpPort": addr.Port,
			"toolArguments": map[string]any{"method": "POST", "path": "/invoke", "body": map[string]any{"ping": "pong"}},
		},
	})
	if !got.Allowed {
		t.Fatalf("loopback HTTP invocation should succeed: %+v", got)
	}
	if got.Output != `{"ok":true}` {
		t.Fatalf("unexpected plugin response: %q", got.Output)
	}
}

func TestPluginInvokeRejectsNonLoopbackHTTPHost(t *testing.T) {
	got := Execute(ExecutionInput{
		ToolName: "plugin.invoke",
		Risk:     "read",
		Policy:   config.DevicePolicy{Mode: "full", ShellEnabled: true},
		PluginPayload: map[string]any{
			"pluginId": "http-plugin",
			"transport": "local-http",
			"httpHost": "169.254.169.254",
			"httpPort": 80,
			"toolArguments": map[string]any{"method": "GET", "path": "/"},
		},
	})
	if got.Allowed || got.Reason != "plugin-http-host-must-be-loopback" {
		t.Fatalf("non-loopback plugin host must be rejected: %+v", got)
	}
	if strings.Contains(got.Output, "169.254.169.254") {
		t.Fatalf("denial must not echo sensitive target details: %q", got.Output)
	}
}
