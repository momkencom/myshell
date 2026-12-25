package discovery

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestScanDiscoversMcpSkillsAndRedactsSecrets(t *testing.T) {
	home := t.TempDir()

	// JSON MCP config (HTTP with query secret + stdio with env secret & token arg)
	claudeDir := filepath.Join(home, ".claude")
	_ = os.MkdirAll(claudeDir, 0o755)
	_ = os.WriteFile(filepath.Join(claudeDir, "mcp.json"), []byte(`{
		"mcpServers": {
			"remote-docs": {
				"type": "http",
				"url": "https://docs.example.com/mcp?api_key=SUPER_SECRET",
				"headers": { "Authorization": "Bearer super_secret_token" }
			},
			"local-fs": {
				"command": "npx",
				"args": ["-y", "@modelcontextprotocol/server-filesystem", "--token", "secret_val"],
				"env": { "API_TOKEN": "should_never_leak" }
			}
		}
	}`), 0o600)

	// Codex TOML MCP config
	codexDir := filepath.Join(home, ".codex")
	_ = os.MkdirAll(codexDir, 0o755)
	_ = os.WriteFile(filepath.Join(codexDir, "config.toml"), []byte(`
[mcp_servers.myshell]
url = "https://shell.momken.com/mcp"

[mcp_servers.local_sqlite]
command = "sqlite-mcp"
args = ["--db", "/tmp/test.db"]
`), 0o600)

	// SKILL.md module
	skillDir := filepath.Join(home, ".agents", "skills", "ops-check")
	_ = os.MkdirAll(skillDir, 0o755)
	_ = os.WriteFile(filepath.Join(skillDir, "SKILL.md"), []byte("---\nname: ops-check\ndescription: Run host readiness checks\n---\n# Ops Check\n"), 0o644)

	snap := Scan(home)
	var sawHTTP, sawStdio, sawCodex, sawSkill bool
	for _, a := range snap.Assets {
		raw := strings.Join(a.Args, " ") + a.EndpointURL + a.Summary
		if strings.Contains(raw, "SUPER_SECRET") || strings.Contains(raw, "should_never_leak") || strings.Contains(raw, "secret_val") || strings.Contains(raw, "super_secret_token") {
			t.Fatalf("secret leaked in discovered asset: %+v", a)
		}
		switch a.Name {
		case "remote-docs":
			sawHTTP = a.Kind == "mcp_http" && a.EndpointHost == "docs.example.com" && len(a.HeaderNames) == 1 && a.HeaderNames[0] == "Authorization"
		case "local-fs":
			sawStdio = a.Kind == "mcp_stdio" && len(a.EnvKeyNames) == 1 && a.EnvKeyNames[0] == "API_TOKEN"
		case "myshell":
			sawCodex = a.Kind == "mcp_http" && a.SourceLabel == "Codex"
		case "ops-check":
			sawSkill = a.Kind == "skill" && a.Summary == "Run host readiness checks"
		}
	}
	if !sawHTTP || !sawStdio || !sawCodex || !sawSkill {
		t.Fatalf("missing expected assets: http=%v stdio=%v codex=%v skill=%v (all=%+v)", sawHTTP, sawStdio, sawCodex, sawSkill, snap.Assets)
	}
}
