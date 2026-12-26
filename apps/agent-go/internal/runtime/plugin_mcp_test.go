package runtime

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"strings"

	"myshell/agent-go/internal/config"
)

func TestStdioMCPTestServer(t *testing.T) {
	if os.Getenv("MYSHELL_TEST_STDIO_MCP") != "1" {
		return
	}
	scanner := bufio.NewScanner(os.Stdin)
	for scanner.Scan() {
		var request map[string]any
		if json.Unmarshal(scanner.Bytes(), &request) != nil {
			continue
		}
		id, hasID := request["id"]
		if !hasID {
			continue
		}
		method, _ := request["method"].(string)
		var result any
		switch method {
		case "initialize":
			result = map[string]any{"protocolVersion": "2024-11-05", "capabilities": map[string]any{}, "serverInfo": map[string]any{"name": "fixture", "version": "1"}}
		case "tools/list":
			result = map[string]any{"tools": []any{map[string]any{"name": "fixture.echo", "inputSchema": map[string]any{"type": "object"}}}}
		case "tools/call":
			result = map[string]any{"content": []any{map[string]any{"type": "text", "text": "stdio-invoked"}}}
		default:
			continue
		}
		response, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": id, "result": result})
		fmt.Fprintln(os.Stdout, string(response))
	}
}

func TestGoAgentDiscoversStdioMCPTools(t *testing.T) {
	cwd := t.TempDir()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	got := Execute(ExecutionInput{
		ToolName: "plugin.discover",
		Risk:     "read",
		Policy:   config.DevicePolicy{Mode: "full", ShellEnabled: true, AllowedPaths: []string{cwd}},
		PluginPayload: map[string]any{
			"pluginId": "stdio-fixture",
			"slug": "stdio-fixture",
			"sourceType": "local",
			"transport": "stdio-mcp",
			"localPath": cwd,
			"mcpCommand": exe,
			"mcpArgs": []any{"-test.run=TestStdioMCPTestServer"},
			"resolvedEnv": map[string]any{"MYSHELL_TEST_STDIO_MCP": "1"},
		},
	})
	if !got.Allowed {
		t.Fatalf("stdio MCP discovery should succeed: %+v", got)
	}
	if !strings.Contains(got.Output, "fixture.echo") {
		t.Fatalf("expected discovered tool in output, got %q", got.Output)
	}
}

func TestGoAgentInvokesStdioMCPTool(t *testing.T) {
	cwd := t.TempDir()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	got := Execute(ExecutionInput{
		ToolName: "plugin.invoke",
		Risk:     "read",
		Policy:   config.DevicePolicy{Mode: "full", ShellEnabled: true, AllowedPaths: []string{cwd}},
		PluginPayload: map[string]any{
			"pluginId": "stdio-fixture",
			"slug": "stdio-fixture",
			"sourceType": "local",
			"transport": "stdio-mcp",
			"localPath": cwd,
			"mcpCommand": exe,
			"mcpArgs": []any{"-test.run=TestStdioMCPTestServer"},
			"toolName": "fixture.echo",
			"toolArguments": map[string]any{"message": "hello"},
			"resolvedEnv": map[string]any{"MYSHELL_TEST_STDIO_MCP": "1"},
		},
	})
	if !got.Allowed {
		t.Fatalf("stdio MCP invocation should succeed: %+v", got)
	}
	if !strings.Contains(got.Output, "stdio-invoked") {
		t.Fatalf("expected stdio MCP result, got %q", got.Output)
	}
}

func TestPluginWorkingDirectoryRejectsSubdirectoryEscape(t *testing.T) {
	root := t.TempDir()
	got, err := pluginWorkingDirectory(map[string]any{
		"sourceType": "local",
		"localPath": filepath.Join(root, "plugin"),
		"workingSubdir": "../../outside",
	})
	if err == nil || got != "" {
		t.Fatalf("expected plugin subdirectory escape to be rejected, got %q, %v", got, err)
	}
}

func TestCappedPluginBufferBoundsSubprocessOutput(t *testing.T) {
	buffer := cappedPluginBuffer{limit: 5}
	written, err := buffer.Write([]byte("0123456789"))
	if err != nil || written != 10 {
		t.Fatalf("Write returned n=%d err=%v", written, err)
	}
	if got, want := buffer.String(), "01234\n...[output truncated]"; got != want {
		t.Fatalf("capped output = %q, want %q", got, want)
	}
}

func TestPluginResolvedEnvDoesNotInheritAgentSecrets(t *testing.T) {
	t.Setenv("PATH", "/safe/path")
	t.Setenv("MYSHELL_AGENT_TOKEN", "agent-secret")
	t.Setenv("MYSHELL_AGENT_HOME", "/private/agent-home")
	env := pluginResolvedEnv(map[string]any{
		"resolvedEnv": map[string]any{
			"PLUGIN_API_KEY": "plugin-secret",
			"MYSHELL_AGENT_TOKEN": "override-secret",
			"PATH": "/plugin/bin",
		},
	})
	values := make(map[string]string)
	for _, item := range env {
		key, value, found := strings.Cut(item, "=")
		if found {
			values[key] = value
		}
	}
	if _, exists := values["MYSHELL_AGENT_TOKEN"]; exists {
		t.Fatal("agent token leaked into plugin environment")
	}
	if _, exists := values["MYSHELL_AGENT_HOME"]; exists {
		t.Fatal("agent config path leaked into plugin environment")
	}
	if values["PLUGIN_API_KEY"] != "plugin-secret" {
		t.Fatalf("plugin-specific environment was not passed: %#v", values)
	}
	if values["PATH"] != "/plugin/bin" {
		t.Fatalf("plugin PATH override was not applied: %#v", values)
	}
}
