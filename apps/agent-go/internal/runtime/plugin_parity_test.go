package runtime

import (
	"testing"

	"myshell/agent-go/internal/config"
)

func TestUnsupportedPluginOperationsFailClosed(t *testing.T) {
	policy := config.DevicePolicy{
		Mode:         "full",
		ShellEnabled: true,
	}

	for _, tool := range []string{
		"plugin.install",
		"plugin.start",
		"plugin.restart",
		"plugin.invoke",
		"plugin.logs",
	} {
		t.Run(tool, func(t *testing.T) {
			got := Execute(ExecutionInput{
				ToolName:      tool,
				Risk:          "write",
				Policy:        policy,
				PluginPayload: map[string]any{"pluginId": "plugin-test"},
			})
			if got.Allowed {
				t.Fatalf("%s must not report success before implementation: %+v", tool, got)
			}
			if got.Reason != "plugin-operation-not-implemented" {
				t.Fatalf("unexpected denial reason for %s: %q", tool, got.Reason)
			}
			if got.Output != "" {
				t.Fatalf("denied %s returned output: %q", tool, got.Output)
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
