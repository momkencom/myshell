package discovery

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"myshell/agent-go/internal/config"
	"myshell/agent-go/internal/localdb"
)

type configSource struct {
	Label string
	Path  string
	Kind  string // json | toml
}

var (
	skillSlugRe   = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,63}$`)
	tomlSectionRe = regexp.MustCompile(`^\s*\[mcp_servers\.([a-zA-Z0-9_.\-"]+)\]\s*$`)
	tomlKVRe      = regexp.MustCompile(`^\s*([a-zA-Z0-9_\-]+)\s*=\s*(.+?)\s*$`)
	coreCLITools  = []string{
		"git", "docker", "node", "npm", "bun", "python3", "go",
		"curl", "jq", "sqlite3", "kubectl", "terraform", "gh",
		"codex", "claude", "gemini", "psql", "rsync",
	}
)

func assetKey(parts ...string) string {
	h := sha256.Sum256([]byte(strings.Join(parts, "\x00")))
	return hex.EncodeToString(h[:12])
}

func isSecretPathSegment(seg string) bool {
	if len(seg) >= 24 && !strings.Contains(seg, ".") {
		return true
	}
	lower := strings.ToLower(seg)
	for _, prefix := range []string{"sk-", "ghp_", "github_pat_", "xoxb-", "xoxp-", "xoxa-", "msh_", "akia"} {
		if strings.HasPrefix(lower, prefix) {
			return true
		}
	}
	return false
}

func sanitizeURL(raw string) (host, cleaned string) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", ""
	}
	u.User = nil
	u.RawQuery = ""
	u.Fragment = ""
	if u.Path != "" && u.Path != "/" {
		parts := strings.Split(u.Path, "/")
		redactRest := false
		for i, seg := range parts {
			if seg == "" {
				continue
			}
			if redactRest {
				parts[i] = "REDACTED"
				continue
			}
			lower := strings.ToLower(seg)
			if lower == "hooks" || lower == "webhook" || lower == "webhooks" || lower == "token" || lower == "secret" || lower == "apikey" || lower == "api-key" {
				redactRest = true
				continue
			}
			if isSecretPathSegment(seg) {
				parts[i] = "REDACTED"
			}
		}
		u.Path = strings.Join(parts, "/")
		u.RawPath = ""
	}
	return u.Host, u.String()
}

func sortedMapKeys(m map[string]any) []string {
	if len(m) == 0 {
		return nil
	}
	keys := make([]string, 0, len(m))
	for k := range m {
		trimmed := strings.TrimSpace(k)
		if trimmed != "" {
			keys = append(keys, trimmed)
		}
	}
	sort.Strings(keys)
	return keys
}

const maxDiscoveryFileBytes = 512 * 1024

func readLimitedFile(path string) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(io.LimitReader(f, maxDiscoveryFileBytes))
}

func parseJSONMcpConfig(src configSource) ([]localdb.DiscoveredAsset, string) {
	raw, err := readLimitedFile(src.Path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, ""
		}
		return nil, fmt.Sprintf("unable to read %s: %v", src.Path, err)
	}
	var root map[string]any
	if err := json.Unmarshal(raw, &root); err != nil {
		return nil, fmt.Sprintf("invalid JSON in %s: %v", src.Path, err)
	}
	var serversMap map[string]any
	for _, key := range []string{"mcpServers", "servers"} {
		if sub, ok := root[key].(map[string]any); ok {
			serversMap = sub
			break
		}
	}
	if len(serversMap) == 0 {
		return nil, ""
	}

	var out []localdb.DiscoveredAsset
	for name, val := range serversMap {
		entry, ok := val.(map[string]any)
		if !ok {
			continue
		}
		var envKeys, headerKeys []string
		if envObj, ok := entry["env"].(map[string]any); ok {
			envKeys = sortedMapKeys(envObj)
		}
		if hdrObj, ok := entry["headers"].(map[string]any); ok {
			headerKeys = sortedMapKeys(hdrObj)
		}
		urlStr, _ := entry["url"].(string)
		if urlStr == "" {
			urlStr, _ = entry["serverUrl"].(string)
		}
		if urlStr == "" {
			urlStr, _ = entry["httpUrl"].(string)
		}
		typStr, _ := entry["type"].(string)
		typStr = strings.ToLower(strings.TrimSpace(typStr))

		if urlStr != "" {
			host, cleanURL := sanitizeURL(urlStr)
			if cleanURL == "" {
				continue
			}
			transport := "streamable-http"
			if typStr == "sse" || strings.HasSuffix(strings.ToLower(cleanURL), "/sse") {
				transport = "sse"
			}
			out = append(out, localdb.DiscoveredAsset{
				AssetKey:     assetKey("mcp_http", src.Path, name, cleanURL),
				Kind:         "mcp_http",
				Name:         name,
				SourcePath:   src.Path,
				SourceLabel:  src.Label,
				Transport:    transport,
				EndpointHost: host,
				EndpointURL:  cleanURL,
				HeaderNames:  headerKeys,
				EnvKeyNames:  envKeys,
				Summary:      fmt.Sprintf("%s MCP server from %s", transport, src.Label),
			})
			continue
		}

		cmdStr, _ := entry["command"].(string)
		cmdStr = strings.TrimSpace(cmdStr)
		if cmdStr == "" {
			continue
		}
		var args []string
		if rawArgs, ok := entry["args"].([]any); ok {
			for _, a := range rawArgs {
				if s, ok := a.(string); ok {
					args = append(args, s)
				}
			}
		}
		// Passive discovery: never execute the command, redact secret-like inline flags.
		safeArgs := redactArgValues(args)
		out = append(out, localdb.DiscoveredAsset{
			AssetKey:    assetKey("mcp_stdio", src.Path, name, cmdStr),
			Kind:        "mcp_stdio",
			Name:        name,
			SourcePath:  src.Path,
			SourceLabel: src.Label,
			Transport:   "stdio",
			Command:     cmdStr,
			Args:        safeArgs,
			EnvKeyNames: envKeys,
			Summary:     fmt.Sprintf("stdio MCP server (%s) from %s", filepath.Base(cmdStr), src.Label),
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, ""
}

func redactArgValues(args []string) []string {
	out := make([]string, 0, len(args))
	secretFlag := false
	for _, a := range args {
		if secretFlag {
			out = append(out, "[REDACTED]")
			secretFlag = false
			continue
		}
		lower := strings.ToLower(a)
		if strings.Contains(lower, "token=") || strings.Contains(lower, "key=") ||
			strings.Contains(lower, "secret=") || strings.Contains(lower, "password=") ||
			strings.Contains(lower, "auth=") || strings.Contains(lower, "bearer=") {
			parts := strings.SplitN(a, "=", 2)
			out = append(out, parts[0]+"=[REDACTED]")
			continue
		}
		if lower == "--token" || lower == "--api-key" || lower == "--apikey" ||
			lower == "--secret" || lower == "--password" || lower == "--auth" || lower == "--bearer" {
			out = append(out, a)
			secretFlag = true
			continue
		}
		if strings.Contains(a, "://") && strings.Contains(a, "@") {
			if u, err := url.Parse(a); err == nil && u.User != nil {
				u.User = url.User("[REDACTED]")
				out = append(out, u.String())
				continue
			}
		}
		out = append(out, a)
	}
	return out
}

func parseCodexTomlConfig(src configSource) ([]localdb.DiscoveredAsset, string) {
	raw, err := readLimitedFile(src.Path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, ""
		}
		return nil, fmt.Sprintf("unable to read %s: %v", src.Path, err)
	}
	type entry struct {
		name    string
		url     string
		command string
		args    []string
	}
	var current *entry
	var entries []entry
	flush := func() {
		if current != nil && (current.url != "" || current.command != "") {
			entries = append(entries, *current)
		}
		current = nil
	}
	for _, line := range strings.Split(string(raw), "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		if m := tomlSectionRe.FindStringSubmatch(trimmed); len(m) == 2 {
			flush()
			current = &entry{name: strings.Trim(m[1], `"`)}
			continue
		}
		if strings.HasPrefix(trimmed, "[") {
			flush()
			continue
		}
		if current == nil {
			continue
		}
		kv := tomlKVRe.FindStringSubmatch(trimmed)
		if len(kv) != 3 {
			continue
		}
		key := kv[1]
		val := strings.TrimSpace(kv[2])
		switch key {
		case "url":
			current.url = strings.Trim(val, `"'`)
		case "command":
			current.command = strings.Trim(val, `"'`)
		case "args":
			if strings.HasPrefix(val, "[") && strings.HasSuffix(val, "]") {
				var parsed []string
				if json.Unmarshal([]byte(val), &parsed) == nil {
					current.args = parsed
				}
			}
		}
	}
	flush()

	var out []localdb.DiscoveredAsset
	for _, e := range entries {
		if e.url != "" {
			host, cleanURL := sanitizeURL(e.url)
			if cleanURL == "" {
				continue
			}
			out = append(out, localdb.DiscoveredAsset{
				AssetKey:     assetKey("mcp_http", src.Path, e.name, cleanURL),
				Kind:         "mcp_http",
				Name:         e.name,
				SourcePath:   src.Path,
				SourceLabel:  src.Label,
				Transport:    "streamable-http",
				EndpointHost: host,
				EndpointURL:  cleanURL,
				Summary:      fmt.Sprintf("streamable-http MCP server from %s", src.Label),
			})
		} else if e.command != "" {
			out = append(out, localdb.DiscoveredAsset{
				AssetKey:    assetKey("mcp_stdio", src.Path, e.name, e.command),
				Kind:        "mcp_stdio",
				Name:        e.name,
				SourcePath:  src.Path,
				SourceLabel: src.Label,
				Transport:   "stdio",
				Command:     e.command,
				Args:        redactArgValues(e.args),
				Summary:     fmt.Sprintf("stdio MCP server (%s) from %s", filepath.Base(e.command), src.Label),
			})
		}
	}
	return out, ""
}

func defaultMcpConfigSources(home string) []configSource {
	return []configSource{
		{Label: "MyShell", Path: filepath.Join(home, ".myshell", "mcp.json"), Kind: "json"},
		{Label: "Claude Desktop", Path: filepath.Join(home, ".config", "Claude", "claude_desktop_config.json"), Kind: "json"},
		{Label: "Claude Desktop (macOS)", Path: filepath.Join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json"), Kind: "json"},
		{Label: "Claude Code", Path: filepath.Join(home, ".claude.json"), Kind: "json"},
		{Label: "Claude Code (dir)", Path: filepath.Join(home, ".claude", "mcp.json"), Kind: "json"},
		{Label: "Codex", Path: filepath.Join(home, ".codex", "config.toml"), Kind: "toml"},
		{Label: "Cursor", Path: filepath.Join(home, ".cursor", "mcp.json"), Kind: "json"},
		{Label: "Gemini CLI", Path: filepath.Join(home, ".gemini", "settings.json"), Kind: "json"},
		{Label: "VS Code", Path: filepath.Join(home, ".vscode", "mcp.json"), Kind: "json"},
		{Label: "Windsurf", Path: filepath.Join(home, ".codeium", "windsurf", "mcp_config.json"), Kind: "json"},
	}
}

func parseSkillFrontmatter(content string) (name, desc string) {
	normalized := strings.ReplaceAll(content, "\r\n", "\n")
	if !strings.HasPrefix(normalized, "---\n") {
		return "", ""
	}
	rest := normalized[4:]
	end := strings.Index(rest, "\n---")
	if end < 0 {
		return "", ""
	}
	for _, line := range strings.Split(rest[:end], "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "name:") {
			name = strings.Trim(strings.TrimSpace(strings.TrimPrefix(line, "name:")), `"'`)
		} else if strings.HasPrefix(line, "description:") {
			desc = strings.Trim(strings.TrimSpace(strings.TrimPrefix(line, "description:")), `"'`)
		}
	}
	return name, desc
}

func scanSkillsDir(label, dir string) []localdb.DiscoveredAsset {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	var out []localdb.DiscoveredAsset
	for _, e := range entries {
		if !e.IsDir() || !skillSlugRe.MatchString(e.Name()) {
			continue
		}
		skillFile := filepath.Join(dir, e.Name(), "SKILL.md")
		if info, statErr := os.Lstat(skillFile); statErr != nil || info.Mode()&os.ModeSymlink != 0 {
			continue
		}
		raw, err := readLimitedFile(skillFile)
		if err != nil {
			continue
		}
		name, desc := parseSkillFrontmatter(string(raw))
		if name == "" {
			name = e.Name()
		}
		if len(desc) > 240 {
			desc = desc[:240]
		}
		out = append(out, localdb.DiscoveredAsset{
			AssetKey:    assetKey("skill", skillFile),
			Kind:        "skill",
			Name:        name,
			SourcePath:  skillFile,
			SourceLabel: label,
			Summary:     desc,
		})
	}
	return out
}

func detectVersion(binPath string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, binPath, "--version")
	var buf bytes.Buffer
	cmd.Stdout = &buf
	cmd.Stderr = &buf
	if err := cmd.Run(); err != nil {
		return ""
	}
	line := strings.TrimSpace(strings.Split(buf.String(), "\n")[0])
	if len(line) > 64 {
		line = line[:64]
	}
	return line
}

func scanCLIs() []localdb.DiscoveredAsset {
	type foundCLI struct {
		bin  string
		path string
		ver  string
	}
	var found []foundCLI
	for _, bin := range coreCLITools {
		path, err := exec.LookPath(bin)
		if err != nil {
			continue
		}
		found = append(found, foundCLI{bin: bin, path: path})
	}
	if len(found) == 0 {
		return nil
	}

	deadline := time.Now().Add(8 * time.Second)
	jobs := make(chan int, len(found))
	for i := range found {
		jobs <- i
	}
	close(jobs)

	workers := 4
	if len(found) < workers {
		workers = len(found)
	}
	var wg sync.WaitGroup
	wg.Add(workers)
	for w := 0; w < workers; w++ {
		go func() {
			defer wg.Done()
			for i := range jobs {
				if time.Now().Before(deadline) {
					found[i].ver = detectVersion(found[i].path)
				}
			}
		}()
	}
	wg.Wait()

	out := make([]localdb.DiscoveredAsset, len(found))
	for i, item := range found {
		out[i] = localdb.DiscoveredAsset{
			AssetKey:    assetKey("cli", item.bin),
			Kind:        "cli",
			Name:        item.bin,
			SourcePath:  item.path,
			SourceLabel: "PATH",
			Command:     item.path,
			Version:     item.ver,
			Summary:     fmt.Sprintf("Installed CLI tool (%s)", item.bin),
		}
	}
	return out
}

// Scan discovers local MCP configs (HTTP & stdio), SKILL.md modules, and CLI tools
// passively under the given home directory (defaults to os.UserHomeDir).
func Scan(home string) localdb.DiscoverySnapshot {
	if strings.TrimSpace(home) == "" {
		h, err := os.UserHomeDir()
		if err == nil {
			home = h
		}
	}
	snap := localdb.DiscoverySnapshot{
		ScannedAt: time.Now().UTC().Format(time.RFC3339),
		Assets:    []localdb.DiscoveredAsset{},
	}
	if home != "" {
		for _, src := range defaultMcpConfigSources(home) {
			var found []localdb.DiscoveredAsset
			var warn string
			if src.Kind == "toml" {
				found, warn = parseCodexTomlConfig(src)
			} else {
				found, warn = parseJSONMcpConfig(src)
			}
			snap.Assets = append(snap.Assets, found...)
			if warn != "" {
				snap.Warnings = append(snap.Warnings, warn)
			}
		}
		skillDirs := []struct{ label, path string }{
			{"Agents Skills", filepath.Join(home, ".agents", "skills")},
			{"Codex Skills", filepath.Join(home, ".codex", "skills")},
			{"Claude Skills", filepath.Join(home, ".claude", "skills")},
			{"MyShell Skills", filepath.Join(home, ".myshell", "skills")},
		}
		for _, sd := range skillDirs {
			snap.Assets = append(snap.Assets, scanSkillsDir(sd.label, sd.path)...)
		}
	}
	snap.Assets = append(snap.Assets, scanCLIs()...)
	return snap
}

// SyncToGateway posts redacted discovery snapshots and recent task runs to the MyShell API.
func SyncToGateway(creds config.Credentials, snap localdb.DiscoverySnapshot, runs []localdb.TaskRun) error {
	if strings.TrimSpace(creds.ServerURL) == "" || strings.TrimSpace(creds.AgentToken) == "" {
		return fmt.Errorf("agent not enrolled")
	}
	baseURL, err := config.ValidateServerURL(creds.ServerURL)
	if err != nil {
		return err
	}
	endpoint := baseURL + "/v1/agents/discovery"
	bodyBytes, err := json.Marshal(map[string]any{
		"scannedAt": snap.ScannedAt,
		"assets":    snap.Assets,
		"taskRuns":  runs,
	})
	if err != nil {
		return err
	}
	req, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(bodyBytes))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+creds.AgentToken)
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("discovery sync failed: http %d", resp.StatusCode)
	}
	return nil
}
