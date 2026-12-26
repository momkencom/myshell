package runtime

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"myshell/agent-go/internal/config"
)

func TestPluginProcessHelper(t *testing.T) {
	if os.Getenv("MYSHELL_PLUGIN_TEST_HELPER") != "1" {
		return
	}
	fmt.Fprintln(os.Stdout, "plugin-process-ready")
	time.Sleep(30 * time.Second)
}

func TestPluginLifecycleStartsLogsRestartsAndStopsProcess(t *testing.T) {
	cwd := t.TempDir()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	payload := map[string]any{
		"pluginId": "lifecycle-fixture",
		"slug": "lifecycle-fixture",
		"sourceType": "local",
		"transport": "local-http",
		"localPath": cwd,
		"command": exe,
		"args": []any{"-test.run=TestPluginProcessHelper"},
		"resolvedEnv": map[string]any{"MYSHELL_PLUGIN_TEST_HELPER": "1"},
	}
	policy := config.DevicePolicy{Mode: "full", ShellEnabled: true, AllowedPaths: []string{cwd}}

	start := Execute(ExecutionInput{ToolName: "plugin.start", Risk: "write", ApprovalGranted: true, Policy: policy, PluginPayload: payload})
	if !start.Allowed {
		t.Fatalf("plugin start failed: %+v", start)
	}

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		logs := Execute(ExecutionInput{ToolName: "plugin.logs", Risk: "read", Policy: policy, PluginPayload: payload})
		if strings.Contains(logs.Output, "plugin-process-ready") {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	logs := Execute(ExecutionInput{ToolName: "plugin.logs", Risk: "read", Policy: policy, PluginPayload: payload})
	if !logs.Allowed || !strings.Contains(logs.Output, "plugin-process-ready") {
		t.Fatalf("expected captured plugin output, got %+v", logs)
	}
	health := Execute(ExecutionInput{ToolName: "plugin.health", Risk: "read", Policy: policy, PluginPayload: payload})
	var healthData map[string]any
	if err := json.Unmarshal([]byte(health.Output), &healthData); err != nil || healthData["running"] != true {
		t.Fatalf("expected running plugin health, output=%q err=%v", health.Output, err)
	}

	restarted := Execute(ExecutionInput{ToolName: "plugin.restart", Risk: "write", ApprovalGranted: true, Policy: policy, PluginPayload: payload})
	if !restarted.Allowed {
		t.Fatalf("plugin restart failed: %+v", restarted)
	}
	stopped := Execute(ExecutionInput{ToolName: "plugin.stop", Risk: "write", ApprovalGranted: true, Policy: policy, PluginPayload: payload})
	if !stopped.Allowed {
		t.Fatalf("plugin stop failed: %+v", stopped)
	}
	health = Execute(ExecutionInput{ToolName: "plugin.health", Risk: "read", Policy: policy, PluginPayload: payload})
	if err := json.Unmarshal([]byte(health.Output), &healthData); err != nil || healthData["running"] != false {
		t.Fatalf("expected stopped plugin health, output=%q err=%v", health.Output, err)
	}
}

func TestPluginInstallLocalPathAndUninstallConfinedPlugin(t *testing.T) {
	root := t.TempDir()
	t.Setenv("MYSHELL_PLUGINS_DIR", root)
	local := t.TempDir()
	policy := config.DevicePolicy{Mode: "full", ShellEnabled: true, AllowedPaths: []string{local}}

	verified := Execute(ExecutionInput{
		ToolName: "plugin.install", Risk: "write", ApprovalGranted: true, Policy: policy,
		PluginPayload: map[string]any{"pluginId": "local", "slug": "local", "sourceType": "local", "localPath": local},
	})
	if !verified.Allowed {
		t.Fatalf("local plugin path verification failed: %+v", verified)
	}

	pluginDir := filepath.Join(root, "fixture-plugin")
	if err := os.MkdirAll(pluginDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(pluginDir, "manifest.json"), []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	removed := Execute(ExecutionInput{
		ToolName: "plugin.uninstall", Risk: "write", ApprovalGranted: true, Policy: policy,
		PluginPayload: map[string]any{"pluginId": "fixture", "slug": "fixture-plugin", "sourceType": "catalog"},
	})
	if !removed.Allowed {
		t.Fatalf("plugin uninstall failed: %+v", removed)
	}
	if _, err := os.Stat(pluginDir); !os.IsNotExist(err) {
		t.Fatalf("expected plugin directory to be removed, stat error=%v", err)
	}
}

func TestValidatePluginRepositoryURLAllowlist(t *testing.T) {
	t.Setenv("MYSHELL_PLUGIN_GIT_HOST_ALLOWLIST", "")
	parsed, err := validatePluginRepositoryURL("https://github.com/momkencom/myshell.git")
	if err != nil || parsed.Hostname() != "github.com" {
		t.Fatalf("expected GitHub repository URL to be accepted, parsed=%v err=%v", parsed, err)
	}

	t.Setenv("MYSHELL_PLUGIN_GIT_HOST_ALLOWLIST", "git.example.internal")
	parsed, err = validatePluginRepositoryURL("https://git.example.internal/team/plugin")
	if err != nil || parsed.Hostname() != "git.example.internal" {
		t.Fatalf("expected explicitly allowlisted enterprise host to be accepted, parsed=%v err=%v", parsed, err)
	}
}

func TestValidatePluginRepositoryURLRejectsUnsafeURLs(t *testing.T) {
	t.Setenv("MYSHELL_PLUGIN_GIT_HOST_ALLOWLIST", "")
	unsafe := []string{
		"http://github.com/org/repo",
		"https://evil.example/org/repo",
		"https://github.com:8443/org/repo",
		"https://user:pass@github.com/org/repo",
		"https://github.com/org/repo?redirect=https://evil.example",
		"https://github.com/org/repo/tree/main",
		"https://github.com/org/../repo",
		"https://github.com/org/%2e%2e",
	}
	for _, raw := range unsafe {
		t.Run(raw, func(t *testing.T) {
			if _, err := validatePluginRepositoryURL(raw); err == nil {
				t.Fatalf("expected unsafe repository URL to be rejected: %s", raw)
			}
		})
	}
}

func TestPluginDirectoryRejectsSymlinkedPluginRoot(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	t.Setenv("MYSHELL_PLUGINS_DIR", root)
	if err := os.Symlink(outside, filepath.Join(root, "linked-plugin")); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	if _, err := pluginDirectory("linked-plugin"); err == nil || err.Error() != "plugin-directory-symlink-blocked" {
		t.Fatalf("expected symlinked plugin directory to be rejected, got %v", err)
	}
}

func TestResolvePluginSubdirectoryRejectsSymlinkEscape(t *testing.T) {
	base := t.TempDir()
	outside := t.TempDir()
	if err := os.Symlink(outside, filepath.Join(base, "linked")); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	if _, err := resolvePluginSubdirectory(base, filepath.Join("linked", "child")); err == nil {
		t.Fatal("expected plugin working subdirectory symlink escape to be rejected")
	}
}

func TestPluginInstallRejectsUnknownSourceType(t *testing.T) {
	result := executePluginInstall(map[string]any{
		"pluginId": "bad-source",
		"slug": "bad-source",
		"sourceType": "unknown",
	})
	if result.Allowed || result.Reason != "unsupported-plugin-source-type" {
		t.Fatalf("unknown plugin source type was not rejected: %+v", result)
	}
}

func TestPluginInstallRejectsUnconfinedLocalPath(t *testing.T) {
	local := t.TempDir()
	res := executePluginInstallWithPolicy(map[string]any{
		"pluginId":   "unconfined",
		"slug":       "unconfined",
		"sourceType": "local",
		"localPath":  local,
	}, config.DevicePolicy{Mode: "full", AllowedPaths: []string{t.TempDir()}})
	if res.Allowed || res.Reason != "path-outside-allowed-roots" {
		t.Fatalf("expected unconfined local plugin path to be rejected, got %+v", res)
	}
}
