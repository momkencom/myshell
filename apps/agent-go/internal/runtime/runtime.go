package runtime

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"myshell/agent-go/internal/config"
	"myshell/agent-go/internal/metrics"
	"myshell/agent-go/internal/updater"
)

const (
	MaxReadBytes   = 256 * 1024
	MaxOutputBytes = 64 * 1024
)

type ExecutionInput struct {
	ToolName        string              `json:"toolName"`
	ToolGroup       string              `json:"toolGroup"`
	Risk            string              `json:"risk"`
	Policy          config.DevicePolicy `json:"policy"`
	Command         string              `json:"command,omitempty"`
	Path            string              `json:"path,omitempty"`
	Destination     string              `json:"destination,omitempty"`
	OldText         string              `json:"oldText,omitempty"`
	NewText         string              `json:"newText,omitempty"`
	Query           string              `json:"query,omitempty"`
	URL             string              `json:"url,omitempty"`
	Selector        string              `json:"selector,omitempty"`
	Text            string              `json:"text,omitempty"`
	SessionID       string              `json:"sessionId,omitempty"`
	FullPage        bool                `json:"fullPage,omitempty"`
	Content         string              `json:"content,omitempty"`
	PluginPayload   map[string]any      `json:"pluginPayload,omitempty"`
	ApprovalGranted bool                `json:"approvalGranted,omitempty"`
	ApprovalToken   string              `json:"approvalToken,omitempty"`
	Source          string              `json:"source,omitempty"`
	TunnelManager   *TunnelManager      `json:"-"`
	AgentVersion    string              `json:"-"`
	ServerURL       string              `json:"-"`
}

type ExecutionOutput struct {
	Allowed       bool   `json:"allowed"`
	Reason        string `json:"reason"`
	Output        string `json:"output,omitempty"`
	ImageBase64   string `json:"imageBase64,omitempty"`
	ImageMimeType string `json:"imageMimeType,omitempty"`
	RedactedCount int    `json:"redactedCount"`
	Truncated     bool   `json:"truncated"`
}

var (
	secretPatterns = []*regexp.Regexp{
		regexp.MustCompile(`(?i)(bearer\s+)[a-z0-9._\-]{16,}`),
		regexp.MustCompile(`ghp_[a-zA-Z0-9]{20,}`),
		regexp.MustCompile(`github_pat_[a-zA-Z0-9_]{22,}`),
		regexp.MustCompile(`msh_(?:dev|tok|setup)_[a-zA-Z0-9_\-]{12,}`),
		regexp.MustCompile(`sk-[a-zA-Z0-9_\-]{20,}`),
		regexp.MustCompile(`AKIA[0-9A-Z]{16}`),
		regexp.MustCompile(`xox[baprs]-[a-zA-Z0-9-]{10,}`),
		regexp.MustCompile(`-----BEGIN [A-Z ]*PRIVATE KEY-----`),
		regexp.MustCompile(`://[^/\s:@]+:[^/\s@]+@`),
	}
	skillSlugPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,63}$`)
	pluginMu         sync.Mutex
	pluginProcs      = map[string]*exec.Cmd{}
)

func truncateUTF8(s string, maxBytes int) string {
	if maxBytes <= 0 || len(s) <= maxBytes {
		return s
	}
	i := maxBytes
	for i > 0 && !utf8.RuneStart(s[i]) {
		i--
	}
	return s[:i]
}

func RedactSecrets(raw string) (string, int) {
	count := 0
	out := raw
	for _, pat := range secretPatterns {
		out = pat.ReplaceAllStringFunc(out, func(match string) string {
			count++
			if strings.HasPrefix(strings.ToLower(match), "bearer ") {
				return "Bearer [REDACTED]"
			}
			if strings.HasPrefix(match, "://") && strings.HasSuffix(match, "@") {
				return "://[REDACTED]@"
			}
			return "[REDACTED]"
		})
	}
	return out, count
}

func HashAgentTokenForApproval(token string) string {
	sum := sha256.Sum256([]byte("myshell-approval:" + token))
	return hex.EncodeToString(sum[:])
}

func VerifyApprovalToken(signingKeyHex string, token string, deviceID string, toolName string, consumed map[string]bool) bool {
	parts := strings.Split(token, ".")
	if len(parts) != 2 {
		return false
	}
	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return false
	}
	sigBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return false
	}
	mac := hmac.New(sha256.New, []byte(signingKeyHex))
	mac.Write([]byte(parts[0]))
	if !hmac.Equal(sigBytes, mac.Sum(nil)) {
		return false
	}
	var claims struct {
		DeviceID  string `json:"deviceId"`
		ToolName  string `json:"toolName"`
		Nonce     string `json:"nonce"`
		ExpiresAt int64  `json:"expiresAt"`
	}
	if err := json.Unmarshal(payloadBytes, &claims); err != nil {
		return false
	}
	if claims.DeviceID != deviceID || claims.ToolName != toolName || claims.Nonce == "" {
		return false
	}
	if claims.ExpiresAt <= time.Now().UnixMilli() {
		return false
	}
	if consumed[claims.Nonce] {
		return false
	}
	consumed[claims.Nonce] = true
	return true
}

func ResolveConfinedPath(requested string, allowedRoots []string) (string, error) {
	if strings.TrimSpace(requested) == "" {
		return "", errors.New("path-required")
	}
	if len(allowedRoots) == 0 {
		return "", errors.New("no-allowed-roots-configured")
	}
	absReq, err := filepath.Abs(filepath.Clean(requested))
	if err != nil {
		return "", err
	}

	// Resolve the closest existing ancestor, then append the missing suffix.
	// Resolving only the immediate parent is insufficient when multiple
	// destination directories do not exist below a symlink.
	probe := absReq
	missing := make([]string, 0, 4)
	var evalReq string
	for {
		resolved, resolveErr := filepath.EvalSymlinks(probe)
		if resolveErr == nil {
			evalReq = resolved
			for i := len(missing) - 1; i >= 0; i-- {
				evalReq = filepath.Join(evalReq, missing[i])
			}
			break
		}
		parent := filepath.Dir(probe)
		if parent == probe {
			return "", errors.New("path-cannot-be-resolved")
		}
		missing = append(missing, filepath.Base(probe))
		probe = parent
	}

	for _, root := range allowedRoots {
		cleanedRoot := strings.TrimSpace(root)
		if cleanedRoot == "" {
			continue
		}
		if cleanedRoot == "/" || cleanedRoot == "*" {
			return evalReq, nil
		}
		absRoot, err := filepath.Abs(filepath.Clean(cleanedRoot))
		if err != nil {
			continue
		}
		if resolvedRoot, err := filepath.EvalSymlinks(absRoot); err == nil {
			absRoot = resolvedRoot
		}
		sep := string(os.PathSeparator)
		if evalReq == absRoot || strings.HasPrefix(evalReq, absRoot+sep) {
			return evalReq, nil
		}
	}
	return "", errors.New("path-outside-allowed-roots")
}

var operationRiskRank = map[string]int{"read": 0, "write": 1, "destructive": 2, "privileged": 3}

func requiresApproval(policy config.DevicePolicy, risk string) bool {
	if policy.Mode == "full" {
		return false
	}
	requestedRank, ok := operationRiskRank[risk]
	if !ok {
		return true
	}
	for _, required := range policy.RequireApprovalFor {
		requiredRank, known := operationRiskRank[required]
		if known && requestedRank >= requiredRank {
			return true
		}
	}
	return false
}

var shellMetaPattern = regexp.MustCompile(`[;&|\x60$<>()\n\r\x00]`)

func normalizeCommandRule(command string) string {
	return strings.ToLower(strings.Join(strings.Fields(strings.TrimSpace(command)), " "))
}

func commandMatchesRule(command string, rawRule string) bool {
	rule := normalizeCommandRule(rawRule)
	if rule == "" {
		return false
	}
	if command == rule || strings.HasPrefix(command, rule+" ") {
		return true
	}
	commandFields := strings.Fields(command)
	ruleFields := strings.Fields(rule)
	if len(commandFields) == 0 || len(ruleFields) == 0 {
		return false
	}
	if filepath.Base(commandFields[0]) != filepath.Base(ruleFields[0]) {
		return false
	}
	if len(ruleFields) == 1 {
		return true
	}
	commandTail := strings.Join(commandFields[1:], " ")
	ruleTail := strings.Join(ruleFields[1:], " ")
	return commandTail == ruleTail || strings.HasPrefix(commandTail, ruleTail+" ")
}

func validateCommand(policy config.DevicePolicy, command string) string {
	if !policy.ShellEnabled {
		return "shell-disabled-by-policy"
	}
	normalized := normalizeCommandRule(command)
	if normalized == "" {
		return "command-required"
	}
	if shellMetaPattern.MatchString(command) {
		return "shell-metacharacters-not-allowed"
	}
	for _, blocked := range policy.BlockedCommands {
		if commandMatchesRule(normalized, blocked) {
			return "command-blocked-by-policy"
		}
	}
	if policy.AllowedCommands != nil {
		permitted := false
		for _, allowed := range policy.AllowedCommands {
			if commandMatchesRule(normalized, allowed) {
				permitted = true
				break
			}
		}
		if !permitted {
			return "command-not-allowlisted"
		}
	}
	return ""
}

func isCommandBlocked(policy config.DevicePolicy, command string) bool {
	return validateCommand(policy, command) == "command-blocked-by-policy"
}

func finalize(out ExecutionOutput) ExecutionOutput {
	if out.Output != "" {
		redacted, count := RedactSecrets(out.Output)
		out.Output = redacted
		out.RedactedCount = count
		if len(out.Output) > MaxOutputBytes {
			out.Output = truncateUTF8(out.Output, MaxOutputBytes)
			out.Truncated = true
		}
	}
	return out
}

func writeLocalFileAtomic(target string, data []byte, perm os.FileMode) error {
	dir := filepath.Dir(target)
	tmp, err := os.CreateTemp(dir, ".myshell-tmp-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()
	if err := tmp.Chmod(perm); err != nil {
		_ = tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpName, target); err != nil {
		return err
	}
	cleanup = false
	return nil
}

func Execute(input ExecutionInput) ExecutionOutput {
	if _, ok := operationRiskRank[input.Risk]; !ok {
		return ExecutionOutput{Allowed: false, Reason: "unknown-risk"}
	}
	if input.Policy.Mode != "read-only" && input.Policy.Mode != "restricted" && input.Policy.Mode != "full" {
		return ExecutionOutput{Allowed: false, Reason: "invalid-policy-mode"}
	}
	if input.Policy.Mode == "read-only" && input.Risk != "read" {
		return ExecutionOutput{Allowed: false, Reason: "read-only"}
	}
	if requiresApproval(input.Policy, input.Risk) && !input.ApprovalGranted {
		return ExecutionOutput{Allowed: false, Reason: "approval-required"}
	}

	if strings.HasPrefix(input.ToolName, "browser.") {
		return finalize(executeBrowserTool(input))
	}

	switch input.ToolName {
	case "metrics.snapshot":
		snap := metrics.Collect()
		data, _ := json.Marshal(snap)
		return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(data)})

	case "agent.version":
		ver := strings.TrimSpace(input.AgentVersion)
		if ver == "" {
			ver = config.DefaultVersion
		}
		exePath, _ := os.Executable()
		data, _ := json.Marshal(map[string]any{
			"agentVersion":   ver,
			"platform":       config.DetectPlatform(),
			"arch":           config.DetectArch(),
			"executablePath": exePath,
		})
		return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(data)})

	case "agent.upgrade":
		var opts struct {
			ServerURL  string `json:"serverUrl"`
			FromSource bool   `json:"fromSource"`
		}
		if strings.TrimSpace(input.Content) != "" {
			_ = json.Unmarshal([]byte(input.Content), &opts)
		}
		srv := strings.TrimSpace(input.ServerURL)
		if srv == "" {
			srv = strings.TrimSpace(opts.ServerURL)
		}
		if srv == "" {
			return ExecutionOutput{Allowed: false, Reason: "server-url-required"}
		}
		prevVer := strings.TrimSpace(input.AgentVersion)
		if prevVer == "" {
			prevVer = config.DefaultVersion
		}
		res, err := updater.SelfUpdate(srv, "", opts.FromSource)
		if err != nil {
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
		nextVer := prevVer
		if rel, relErr := updater.FetchLatestRelease(srv); relErr == nil && strings.TrimSpace(rel.LatestVersion) != "" {
			nextVer = strings.TrimSpace(rel.LatestVersion)
		}
		out, _ := json.Marshal(map[string]any{
			"upgraded":         true,
			"previousVersion":  prevVer,
			"agentVersion":     nextVer,
			"targetPath":       res.TargetPath,
			"artifact":         res.Artifact,
			"source":           res.Source,
			"sha256":           res.SHA256,
			"restartScheduled": true,
		})
		return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)})

	case "system.updates":
		return finalize(checkSystemUpdates())

	case "command.exec":
		return finalize(execCommand(input.Policy, input.Command))

	case "files.list":
		return finalize(filesList(input.Policy, input.Path))
	case "files.read":
		return finalize(filesRead(input.Policy, input.Path))
	case "files.search":
		return finalize(filesSearch(input.Policy, input.Path, input.Query))
	case "files.write":
		return finalize(filesWrite(input.Policy, input.Path, input.Content))
	case "files.edit":
		return finalize(filesEdit(input.Policy, input.Path, input.OldText, input.NewText))
	case "files.mkdir":
		return finalize(filesMkdir(input.Policy, input.Path))
	case "files.rename":
		return finalize(filesRename(input.Policy, input.Path, input.Destination))
	case "files.delete":
		return finalize(filesDelete(input.Policy, input.Path))

	case "proxy.probe":
		return finalize(proxyRequest(input.URL, input.Content, false))
	case "proxy.http_request":
		return finalize(proxyRequest(input.URL, input.Content, input.Source == "internal"))

	case "tunnel.open":
		if input.TunnelManager == nil {
			return ExecutionOutput{Allowed: false, Reason: "tunnel-manager-unavailable"}
		}
		var p struct {
			TunnelID   string `json:"tunnelId"`
			TargetHost string `json:"targetHost"`
			TargetPort int    `json:"targetPort"`
			RemotePort int    `json:"remotePort"`
			TTLMinutes int    `json:"ttlMinutes"`
		}
		if err := json.Unmarshal([]byte(input.Content), &p); err != nil {
			return ExecutionOutput{Allowed: false, Reason: "invalid-tunnel-payload"}
		}
		port := p.TargetPort
		if port == 0 { port = p.RemotePort }
		out, err := input.TunnelManager.Open(p.TunnelID, p.TargetHost, port, p.TTLMinutes)
		if err != nil {
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
		return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: out})

	case "tunnel.close":
		if input.TunnelManager == nil {
			return ExecutionOutput{Allowed: false, Reason: "tunnel-manager-unavailable"}
		}
		var p struct {
			TunnelID string `json:"tunnelId"`
		}
		_ = json.Unmarshal([]byte(input.Content), &p)
		return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: input.TunnelManager.Close(p.TunnelID)})

	case "tunnel.probe":
		if input.TunnelManager == nil {
			return ExecutionOutput{Allowed: false, Reason: "tunnel-manager-unavailable"}
		}
		var p struct {
			TargetPort int `json:"targetPort"`
			RemotePort int `json:"remotePort"`
		}
		if err := json.Unmarshal([]byte(input.Content), &p); err != nil {
			return ExecutionOutput{Allowed: false, Reason: "invalid-tunnel-probe-payload"}
		}
		port := p.TargetPort
		if port == 0 { port = p.RemotePort }
		out, err := input.TunnelManager.Probe(port)
		if err != nil {
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
		return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: out})

	case "backup.create", "backup.verify", "backup.prune":
		return finalize(executeBackupTool(input))

	case "skills.list":
		return finalize(skillsList())
	case "skills.check":
		return finalize(skillsCheck())
	case "skills.load":
		return finalize(skillsLoad(input.Query, input.Destination))
	case "skills.install":
		return finalize(skillsInstall(input.Query, input.Content, input.URL))
	case "skills.update":
		return finalize(skillsUpdate(input.Query, input.Content, input.URL))
	case "skills.uninstall":
		return finalize(skillsUninstall(input.Query))

	case "plugin.discover-local", "plugin.discover", "plugin.health", "plugin.check-prereqs",
		"plugin.install", "plugin.start", "plugin.stop", "plugin.restart",
		"plugin.invoke", "plugin.logs", "plugin.uninstall":
		return finalize(executePluginTool(input))

	default:
		return ExecutionOutput{Allowed: false, Reason: "unsupported-agent-tool"}
	}
}

func execCommand(policy config.DevicePolicy, command string) ExecutionOutput {
	trimmed := strings.TrimSpace(command)
	if reason := validateCommand(policy, trimmed); reason != "" {
		return ExecutionOutput{Allowed: false, Reason: reason}
	}
	fields := strings.Fields(trimmed)
	if len(fields) == 0 {
		return ExecutionOutput{Allowed: false, Reason: "command-required"}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	// Execute argv directly; never route user-controlled commands through a shell.
	cmd := exec.CommandContext(ctx, fields[0], fields[1:]...)
	configureProcessGroup(cmd)
	cmd.Cancel = func() error {
		killProcessTree(cmd)
		return nil
	}
	stdout := cappedPluginBuffer{limit: MaxOutputBytes}
	stderr := cappedPluginBuffer{limit: MaxOutputBytes}
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	if ctx.Err() == context.DeadlineExceeded {
		return ExecutionOutput{Allowed: false, Reason: "command-timeout"}
	}
	exitCode := 0
	if err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			exitCode = exitErr.ExitCode()
		} else {
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
	}
	out, _ := json.Marshal(map[string]any{
		"exitCode": exitCode,
		"stdout":   stdout.String(),
		"stderr":   stderr.String(),
	})
	return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
}

func filesList(policy config.DevicePolicy, rawPath string) ExecutionOutput {
	target, err := ResolveConfinedPath(rawPath, policy.AllowedPaths)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	entries, err := os.ReadDir(target)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	items := make([]map[string]any, 0, len(entries))
	for _, e := range entries {
		info, _ := e.Info()
		t := "file"
		if e.IsDir() {
			t = "directory"
		}
		var size int64
		if info != nil {
			size = info.Size()
		}
		items = append(items, map[string]any{"name": e.Name(), "type": t, "size": size})
	}
	out, _ := json.Marshal(map[string]any{"path": target, "entries": items})
	return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
}

func filesRead(policy config.DevicePolicy, rawPath string) ExecutionOutput {
	target, err := ResolveConfinedPath(rawPath, policy.AllowedPaths)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	f, err := os.Open(target)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, MaxReadBytes+1))
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	truncated := len(data) > MaxReadBytes
	if truncated {
		data = data[:MaxReadBytes]
	}
	out, _ := json.Marshal(map[string]any{"path": target, "content": string(data), "truncated": truncated})
	return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out), Truncated: truncated}
}

func filesSearch(policy config.DevicePolicy, rawPath string, query string) ExecutionOutput {
	target, err := ResolveConfinedPath(rawPath, policy.AllowedPaths)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	q := strings.ToLower(strings.TrimSpace(query))
	if q == "" {
		return ExecutionOutput{Allowed: false, Reason: "search-query-required"}
	}
	matches := []string{}
	_ = filepath.WalkDir(target, func(p string, d os.DirEntry, err error) error {
		if err != nil || len(matches) >= 100 {
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		if strings.Contains(strings.ToLower(d.Name()), q) {
			matches = append(matches, p)
			return nil
		}
		if !d.IsDir() {
			if info, err := d.Info(); err == nil && info.Size() <= 256*1024 {
				if raw, err := os.ReadFile(p); err == nil && strings.Contains(strings.ToLower(string(raw)), q) {
					matches = append(matches, p)
				}
			}
		}
		return nil
	})
	out, _ := json.Marshal(map[string]any{"path": target, "query": query, "matches": matches})
	return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
}

func filesWrite(policy config.DevicePolicy, rawPath string, content string) ExecutionOutput {
	if policy.Mode == "read-only" {
		return ExecutionOutput{Allowed: false, Reason: "write-disabled-in-read-only-mode"}
	}
	target, err := ResolveConfinedPath(rawPath, policy.AllowedPaths)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	perm := os.FileMode(0o644)
	if info, statErr := os.Stat(target); statErr == nil {
		perm = info.Mode().Perm()
	}
	if err := writeLocalFileAtomic(target, []byte(content), perm); err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	out, _ := json.Marshal(map[string]any{"written": true, "path": target, "bytes": len(content)})
	return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
}

func filesEdit(policy config.DevicePolicy, rawPath string, oldText string, newText string) ExecutionOutput {
	if policy.Mode == "read-only" {
		return ExecutionOutput{Allowed: false, Reason: "write-disabled-in-read-only-mode"}
	}
	target, err := ResolveConfinedPath(rawPath, policy.AllowedPaths)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	info, err := os.Stat(target)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	f, err := os.Open(target)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	raw, readErr := io.ReadAll(io.LimitReader(f, MaxReadBytes+1))
	_ = f.Close()
	if readErr != nil {
		return ExecutionOutput{Allowed: false, Reason: readErr.Error()}
	}
	if len(raw) > MaxReadBytes {
		return ExecutionOutput{Allowed: false, Reason: "file-too-large-to-edit"}
	}
	src := string(raw)
	if !strings.Contains(src, oldText) {
		return ExecutionOutput{Allowed: false, Reason: "edit-target-not-found"}
	}
	updated := strings.Replace(src, oldText, newText, 1)
	if err := writeLocalFileAtomic(target, []byte(updated), info.Mode().Perm()); err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	out, _ := json.Marshal(map[string]any{"edited": true, "path": target})
	return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
}

func filesMkdir(policy config.DevicePolicy, rawPath string) ExecutionOutput {
	if policy.Mode == "read-only" {
		return ExecutionOutput{Allowed: false, Reason: "write-disabled-in-read-only-mode"}
	}
	target, err := ResolveConfinedPath(rawPath, policy.AllowedPaths)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	if err := os.MkdirAll(target, 0o755); err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	out, _ := json.Marshal(map[string]any{"created": true, "path": target})
	return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
}

func filesRename(policy config.DevicePolicy, rawSrc string, rawDst string) ExecutionOutput {
	if policy.Mode == "read-only" {
		return ExecutionOutput{Allowed: false, Reason: "write-disabled-in-read-only-mode"}
	}
	src, err := ResolveConfinedPath(rawSrc, policy.AllowedPaths)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	dst, err := ResolveConfinedPath(rawDst, policy.AllowedPaths)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	if err := os.Rename(src, dst); err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	out, _ := json.Marshal(map[string]any{"renamed": true, "from": src, "to": dst})
	return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
}

func filesDelete(policy config.DevicePolicy, rawPath string) ExecutionOutput {
	if policy.Mode == "read-only" {
		return ExecutionOutput{Allowed: false, Reason: "write-disabled-in-read-only-mode"}
	}
	target, err := ResolveConfinedPath(rawPath, policy.AllowedPaths)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	for _, root := range policy.AllowedPaths {
		cleaned := strings.TrimSpace(root)
		if cleaned == "" {
			continue
		}
		if cleaned == "*" {
			if target == string(os.PathSeparator) || target == filepath.VolumeName(target)+string(os.PathSeparator) {
				return ExecutionOutput{Allowed: false, Reason: "cannot-delete-allowed-root"}
			}
			continue
		}
		absRoot, absErr := filepath.Abs(filepath.Clean(cleaned))
		if absErr != nil {
			continue
		}
		if resolvedRoot, evalErr := filepath.EvalSymlinks(absRoot); evalErr == nil {
			absRoot = resolvedRoot
		}
		if target == absRoot {
			return ExecutionOutput{Allowed: false, Reason: "cannot-delete-allowed-root"}
		}
	}
	if err := os.RemoveAll(target); err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	out, _ := json.Marshal(map[string]any{"deleted": true, "path": target})
	return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
}

// validateTunnelProxyURL permits only literal loopback IPs. It intentionally does not
// allow RFC1918/LAN hosts, DNS names, metadata endpoints, or redirects off loopback.
func validateTunnelProxyURL(raw string) error {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" || u.User != nil {
		return errors.New("invalid-proxy-url")
	}
	if scheme := strings.ToLower(u.Scheme); scheme != "http" && scheme != "https" {
		return errors.New("unsupported-url-scheme")
	}
	ip := net.ParseIP(u.Hostname())
	if ip == nil || !ip.IsLoopback() {
		return errors.New("ssrf-blocked-host")
	}
	return nil
}

func proxyRequest(rawURL string, rawPayload string, allowLoopback bool) ExecutionOutput {
	if !strings.HasPrefix(rawURL, "http://") && !strings.HasPrefix(rawURL, "https://") {
		return ExecutionOutput{Allowed: false, Reason: "invalid-proxy-url"}
	}
	validate := func(target string) error {
		if allowLoopback {
			return validateTunnelProxyURL(target)
		}
		return validateOutboundURL(target, "")
	}
	if err := validate(rawURL); err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	var payload struct {
		Method  string            `json:"method"`
		Headers map[string]string `json:"headers"`
		Body    string            `json:"body"`
	}
	if strings.TrimSpace(rawPayload) != "" {
		if err := json.Unmarshal([]byte(rawPayload), &payload); err != nil {
			return ExecutionOutput{Allowed: false, Reason: "invalid-proxy-payload"}
		}
	}
	method := strings.ToUpper(strings.TrimSpace(payload.Method))
	if method == "" {
		method = http.MethodGet
	}
	switch method {
	case http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete, http.MethodOptions:
	default:
		return ExecutionOutput{Allowed: false, Reason: "unsupported-proxy-method"}
	}
	req, err := http.NewRequest(method, rawURL, strings.NewReader(payload.Body))
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: "invalid-proxy-request"}
	}
	for name, value := range payload.Headers {
		if strings.ContainsAny(name+value, "\r\n\x00") {
			return ExecutionOutput{Allowed: false, Reason: "invalid-proxy-header"}
		}
		if strings.EqualFold(name, "host") || strings.EqualFold(name, "content-length") ||
			strings.EqualFold(name, "transfer-encoding") || strings.EqualFold(name, "connection") {
			continue
		}
		req.Header.Set(name, value)
	}
	client := &http.Client{
		Timeout:   10 * time.Second,
		Transport: &http.Transport{Proxy: nil},
		CheckRedirect: func(nextReq *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("too-many-redirects")
			}
			return validate(nextReq.URL.String())
		},
	}
	resp, err := client.Do(req)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, MaxOutputBytes))
	out, _ := json.Marshal(map[string]any{
		"status": resp.StatusCode,
		"body":   string(body),
	})
	return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
}

func executeBackupTool(input ExecutionInput) ExecutionOutput {
	return executeEncryptedBackupTool(input)
}

var skillSourceSlugPattern = regexp.MustCompile(`^[a-zA-Z0-9._-]{1,64}/[a-zA-Z0-9._-]{1,100}$`)

type storedSkillMeta struct {
	Name          string `json:"name"`
	Description   string `json:"description,omitempty"`
	Source        string `json:"source,omitempty"`
	SourceURL     string `json:"sourceUrl,omitempty"`
	InstallMethod string `json:"installMethod,omitempty"`
	InstalledAt   string `json:"installedAt,omitempty"`
}

func skillsBaseDir() (string, error) {
	if custom := strings.TrimSpace(os.Getenv("MYSHELL_SKILLS_DIR")); custom != "" {
		return filepath.Abs(custom)
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".agents", "skills"), nil
}

func runNpxSkills(args []string, timeout time.Duration) (string, error) {
	if _, err := exec.LookPath("npx"); err != nil {
		return "", errors.New("npx-not-found")
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmdArgs := append([]string{"--yes", "skills"}, args...)
	cmd := exec.CommandContext(ctx, "npx", cmdArgs...)
	cmd.Env = append(os.Environ(), "DISABLE_TELEMETRY=1", "DO_NOT_TRACK=1", "CI=1")
	stdout := cappedPluginBuffer{limit: MaxOutputBytes}
	stderr := cappedPluginBuffer{limit: MaxOutputBytes}
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	combined := strings.TrimSpace(stdout.String() + "\n" + stderr.String())
	if err != nil {
		return combined, err
	}
	return combined, nil
}

func readStoredSkillMeta(dir string) storedSkillMeta {
	f, err := os.Open(filepath.Join(dir, ".myshell-skill.json"))
	if err != nil {
		return storedSkillMeta{}
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, 64*1024))
	if err != nil {
		return storedSkillMeta{}
	}
	var m storedSkillMeta
	_ = json.Unmarshal(raw, &m)
	return m
}

func writeStoredSkillMeta(dir string, meta storedSkillMeta) {
	raw, err := json.MarshalIndent(meta, "", "  ")
	if err != nil {
		return
	}
	_ = writeLocalFileAtomic(filepath.Join(dir, ".myshell-skill.json"), append(raw, '\n'), 0o600)
}

func fetchSkillMarkdownHTTP(rawURL string) (string, error) {
	if !strings.HasPrefix(rawURL, "https://") {
		return "", errors.New("skill-source-requires-https")
	}
	if err := validateOutboundURL(rawURL, ""); err != nil {
		return "", err
	}
	client := &http.Client{
		Timeout:   12 * time.Second,
		Transport: &http.Transport{Proxy: nil},
		CheckRedirect: func(nextReq *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("too-many-redirects")
			}
			if nextReq.URL.Scheme != "https" {
				return errors.New("skill-source-requires-https")
			}
			return validateOutboundURL(nextReq.URL.String(), "")
		},
	}
	resp, err := client.Get(rawURL)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("skill-source-http-%d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, MaxReadBytes+1))
	if err != nil {
		return "", err
	}
	if len(data) == 0 {
		return "", errors.New("skill-source-empty")
	}
	if len(data) > MaxReadBytes {
		return "", errors.New("skill-source-too-large")
	}
	return string(data), nil
}

func fetchSkillFromSourceSlug(sourceSlug string, slug string) (string, string, error) {
	candidates := []string{
		fmt.Sprintf("https://raw.githubusercontent.com/%s/HEAD/skills/%s/SKILL.md", sourceSlug, slug),
		fmt.Sprintf("https://raw.githubusercontent.com/%s/HEAD/.agents/skills/%s/SKILL.md", sourceSlug, slug),
		fmt.Sprintf("https://raw.githubusercontent.com/%s/HEAD/%s/SKILL.md", sourceSlug, slug),
		fmt.Sprintf("https://raw.githubusercontent.com/%s/HEAD/SKILL.md", sourceSlug),
	}
	var lastErr error = errors.New("skill-source-not-found")
	for _, u := range candidates {
		if body, err := fetchSkillMarkdownHTTP(u); err == nil {
			return body, u, nil
		} else {
			lastErr = err
		}
	}
	return "", "", lastErr
}

type skillLockEntry struct {
	Source       string `json:"source"`
	SourceURL    string `json:"sourceUrl"`
	ComputedHash string `json:"computedHash"`
	InstalledAt  string `json:"installedAt"`
}

func readSkillLockEntries() map[string]skillLockEntry {
	entries := map[string]skillLockEntry{}
	if strings.TrimSpace(os.Getenv("MYSHELL_SKILLS_DIR")) != "" {
		return entries
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return entries
	}
	raw, err := os.ReadFile(filepath.Join(home, ".agents", ".skill-lock.json"))
	if err != nil {
		return entries
	}
	var doc struct {
		Skills map[string]skillLockEntry `json:"skills"`
	}
	if err := json.Unmarshal(raw, &doc); err == nil && doc.Skills != nil {
		return doc.Skills
	}
	return entries
}

func parseSkillFrontmatter(content string) map[string]string {
	fm := map[string]string{}
	normalized := strings.ReplaceAll(content, "\r\n", "\n")
	if !strings.HasPrefix(normalized, "---\n") {
		return fm
	}
	rest := normalized[4:]
	end := strings.Index(rest, "\n---")
	if end < 0 {
		return fm
	}
	for _, line := range strings.Split(rest[:end], "\n") {
		idx := strings.Index(line, ":")
		if idx <= 0 {
			continue
		}
		k := strings.TrimSpace(line[:idx])
		v := strings.TrimSpace(line[idx+1:])
		if len(v) >= 2 && ((v[0] == '"' && v[len(v)-1] == '"') || (v[0] == '\'' && v[len(v)-1] == '\'')) {
			v = v[1 : len(v)-1]
		}
		if k != "" && v != "" {
			fm[k] = v
		}
	}
	return fm
}

func skillsList() ExecutionOutput {
	base, err := skillsBaseDir()
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	entries, err := os.ReadDir(base)
	if err != nil {
		out, _ := json.Marshal(map[string]any{"skillsRoot": base, "skills": []any{}, "total": 0})
		return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
	}
	lockEntries := readSkillLockEntries()
	skills := []map[string]any{}
	for _, e := range entries {
		if !e.IsDir() || !skillSlugPattern.MatchString(e.Name()) {
			continue
		}
		skillDir := filepath.Join(base, e.Name())
		skillFile := filepath.Join(skillDir, "SKILL.md")
		info, err := os.Stat(skillFile)
		if err != nil {
			continue
		}
		files := []string{}
		hasScripts := false
		hasReferences := false
		var totalSize int64
		_ = filepath.WalkDir(skillDir, func(p string, d fs.DirEntry, walkErr error) error {
			if walkErr != nil {
				return nil
			}
			if d.Type()&os.ModeSymlink != 0 {
				return nil
			}
			if d.IsDir() {
				return nil
			}
			rel, relErr := filepath.Rel(skillDir, p)
			if relErr != nil {
				return nil
			}
			rel = filepath.ToSlash(rel)
			if rel == ".myshell-skill.json" {
				return nil
			}
			if len(files) < 100 {
				files = append(files, rel)
			}
			if strings.HasPrefix(rel, "scripts/") {
				hasScripts = true
			}
			if strings.HasPrefix(rel, "references/") {
				hasReferences = true
			}
			if fi, fiErr := d.Info(); fiErr == nil {
				totalSize += fi.Size()
			}
			return nil
		})
		if len(files) == 0 {
			files = []string{"SKILL.md"}
			totalSize = info.Size()
		}
		meta := readStoredSkillMeta(skillDir)
		lockMeta, hasLock := lockEntries[e.Name()]
		desc := strings.TrimSpace(meta.Description)
		if desc == "" {
			if raw, readErr := os.ReadFile(skillFile); readErr == nil {
				fm := parseSkillFrontmatter(string(raw))
				desc = fm["description"]
			}
		}
		source := strings.TrimSpace(meta.Source)
		if source == "" && hasLock {
			source = strings.TrimSpace(lockMeta.Source)
		}
		sourceURL := strings.TrimSpace(meta.SourceURL)
		if sourceURL == "" && hasLock {
			sourceURL = strings.TrimSpace(lockMeta.SourceURL)
		}
		installedAt := strings.TrimSpace(meta.InstalledAt)
		if installedAt == "" && hasLock {
			installedAt = strings.TrimSpace(lockMeta.InstalledAt)
		}
		method := meta.InstallMethod
		if method == "" {
			if hasLock {
				method = "npx-skills"
			} else {
				method = "unknown"
			}
		}
		item := map[string]any{
			"name":          e.Name(),
			"description":   desc,
			"path":          skillDir,
			"hasScripts":    hasScripts,
			"hasReferences": hasReferences,
			"files":         files,
			"installMethod": method,
			"sizeBytes":     totalSize,
		}
		if source != "" {
			item["source"] = source
		}
		if sourceURL != "" {
			item["sourceUrl"] = sourceURL
		}
		if hasLock && strings.TrimSpace(lockMeta.ComputedHash) != "" {
			item["computedHash"] = strings.TrimSpace(lockMeta.ComputedHash)
		}
		if installedAt != "" {
			item["installedAt"] = installedAt
		}
		skills = append(skills, item)
	}
	out, _ := json.Marshal(map[string]any{"skillsRoot": base, "skills": skills, "total": len(skills)})
	return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
}

func skillsCheck() ExecutionOutput {
	listOut := skillsList()
	if !listOut.Allowed {
		return listOut
	}
	var parsed map[string]any
	_ = json.Unmarshal([]byte(listOut.Output), &parsed)
	cliOutput := ""
	var cliErr error
	if strings.TrimSpace(os.Getenv("MYSHELL_SKILLS_DIR")) == "" {
		cliOutput, cliErr = runNpxSkills([]string{"check", "-g"}, 20*time.Second)
	} else {
		cliErr = errors.New("skipped-custom-skills-dir")
	}
	updatesAvailable := []string{}
	lowerOut := strings.ToLower(cliOutput)
	hasUpdateKeyword := strings.Contains(lowerOut, "update") || strings.Contains(lowerOut, "outdated")
	if rawSkills, ok := parsed["skills"].([]any); ok {
		for _, entry := range rawSkills {
			skillMap, ok := entry.(map[string]any)
			if !ok {
				continue
			}
			skillName, _ := skillMap["name"].(string)
			skillNameLower := strings.ToLower(skillName)
			isOutdated := false
			if hasUpdateKeyword && skillNameLower != "" {
				for _, line := range strings.Split(lowerOut, "\n") {
					if strings.Contains(line, skillNameLower) &&
						(strings.Contains(line, "update available") || strings.Contains(line, "outdated") || strings.Contains(line, "->")) {
						isOutdated = true
						break
					}
				}
			}
			if isOutdated {
				skillMap["updateAvailable"] = true
				updatesAvailable = append(updatesAvailable, skillName)
			}
		}
	}
	parsed["cliChecked"] = cliErr == nil || strings.TrimSpace(cliOutput) != ""
	parsed["updatesCount"] = len(updatesAvailable)
	parsed["updatesAvailable"] = updatesAvailable
	if cliOutput != "" {
		parsed["cliOutput"] = cliOutput
	}
	out, _ := json.Marshal(parsed)
	return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
}

func skillsLoad(name string, subfile string) ExecutionOutput {
	slug := strings.TrimSpace(name)
	if !skillSlugPattern.MatchString(slug) {
		return ExecutionOutput{Allowed: false, Reason: "invalid-skill-name"}
	}
	base, err := skillsBaseDir()
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	rel := "SKILL.md"
	if strings.TrimSpace(subfile) != "" {
		rel = filepath.Clean(subfile)
	}
	dir := filepath.Join(base, slug)
	target, err := ResolveConfinedPath(filepath.Join(dir, rel), []string{dir})
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	raw, err := os.ReadFile(target)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	out, _ := json.Marshal(map[string]any{"name": slug, "loadedFile": rel, "file": rel, "content": string(raw)})
	return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
}

func skillsInstall(name string, rawJSON string, fallbackURL string) ExecutionOutput {
	slug := strings.TrimSpace(name)
	if !skillSlugPattern.MatchString(slug) {
		return ExecutionOutput{Allowed: false, Reason: "invalid-skill-name"}
	}
	var payload struct {
		Description string            `json:"description"`
		Content     string            `json:"content"`
		Files       map[string]string `json:"files"`
		Source      string            `json:"source"`
		SourceURL   string            `json:"sourceUrl"`
		Overwrite   *bool             `json:"overwrite"`
		UseCLI      *bool             `json:"useCli"`
	}
	if err := json.Unmarshal([]byte(rawJSON), &payload); err != nil {
		payload.Content = rawJSON
	}
	if payload.SourceURL == "" {
		payload.SourceURL = fallbackURL
	}
	base, err := skillsBaseDir()
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	if err := os.MkdirAll(base, 0o755); err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	dir := filepath.Join(base, slug)
	if payload.Overwrite != nil && !*payload.Overwrite {
		if _, statErr := os.Stat(filepath.Join(dir, "SKILL.md")); statErr == nil {
			return ExecutionOutput{Allowed: false, Reason: "skill-already-exists"}
		}
	}
	sourceSlug := strings.TrimSpace(payload.Source)
	sourceSlug = strings.TrimPrefix(sourceSlug, "https://github.com/")
	sourceSlug = strings.TrimSuffix(strings.TrimSuffix(sourceSlug, "/"), ".git")
	useCLI := (payload.UseCLI == nil || *payload.UseCLI) &&
		strings.TrimSpace(os.Getenv("MYSHELL_SKILLS_DIR")) == "" &&
		skillSourceSlugPattern.MatchString(sourceSlug) &&
		strings.TrimSpace(payload.Content) == "" &&
		len(payload.Files) == 0

	var cliFallbackReason string
	if useCLI {
		if _, cliErr := runNpxSkills([]string{"add", sourceSlug, "--skill", slug, "-g", "-y"}, 45*time.Second); cliErr == nil {
			if _, statErr := os.Stat(filepath.Join(dir, "SKILL.md")); statErr == nil {
				writeStoredSkillMeta(dir, storedSkillMeta{
					Name:          slug,
					Description:   payload.Description,
					Source:        sourceSlug,
					SourceURL:     payload.SourceURL,
					InstallMethod: "npx-skills",
					InstalledAt:   time.Now().UTC().Format(time.RFC3339),
				})
				out, _ := json.Marshal(map[string]any{
					"installed":  true,
					"name":       slug,
					"methodUsed": "npx-skills",
				})
				return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
			}
		} else {
			cliFallbackReason = cliErr.Error()
		}
	}

	var fetchErr error
	if strings.TrimSpace(payload.Content) == "" && len(payload.Files) == 0 {
		if payload.SourceURL != "" {
			if body, err := fetchSkillMarkdownHTTP(payload.SourceURL); err == nil {
				payload.Content = body
			} else {
				fetchErr = err
			}
		}
		if strings.TrimSpace(payload.Content) == "" && skillSourceSlugPattern.MatchString(sourceSlug) {
			body, resolved, err := fetchSkillFromSourceSlug(sourceSlug, slug)
			if err != nil {
				return ExecutionOutput{Allowed: false, Reason: err.Error()}
			}
			payload.Content = body
			payload.SourceURL = resolved
		}
	}

	if strings.TrimSpace(payload.Content) == "" && len(payload.Files) == 0 {
		if fetchErr != nil {
			return ExecutionOutput{Allowed: false, Reason: fetchErr.Error()}
		}
		return ExecutionOutput{Allowed: false, Reason: "skill-content-or-source-required"}
	}

	if err := os.MkdirAll(dir, 0o755); err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	if payload.Content != "" {
		_ = os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte(payload.Content), 0o644)
	}
	for k, v := range payload.Files {
		target, err := ResolveConfinedPath(filepath.Join(dir, k), []string{dir})
		if err != nil {
			continue
		}
		_ = os.MkdirAll(filepath.Dir(target), 0o755)
		_ = os.WriteFile(target, []byte(v), 0o644)
	}
	writeStoredSkillMeta(dir, storedSkillMeta{
		Name:          slug,
		Description:   payload.Description,
		Source:        sourceSlug,
		SourceURL:     payload.SourceURL,
		InstallMethod: "native",
		InstalledAt:   time.Now().UTC().Format(time.RFC3339),
	})
	resp := map[string]any{
		"installed":  true,
		"name":       slug,
		"methodUsed": "native",
	}
	if cliFallbackReason != "" {
		resp["fallbackReason"] = cliFallbackReason
	}
	out, _ := json.Marshal(resp)
	return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
}

func skillsUpdate(name string, rawJSON string, fallbackURL string) ExecutionOutput {
	var payload struct {
		Name      string `json:"name"`
		Source    string `json:"source"`
		SourceURL string `json:"sourceUrl"`
	}
	_ = json.Unmarshal([]byte(rawJSON), &payload)
	slug := strings.TrimSpace(name)
	if slug == "" {
		slug = strings.TrimSpace(payload.Name)
	}
	if slug != "" && !skillSlugPattern.MatchString(slug) {
		return ExecutionOutput{Allowed: false, Reason: "invalid-skill-name"}
	}
	if strings.TrimSpace(os.Getenv("MYSHELL_SKILLS_DIR")) == "" {
		args := []string{"update", "-g", "-y"}
		if slug != "" {
			args = []string{"update", slug, "-g", "-y"}
		}
		if cliOut, err := runNpxSkills(args, 45*time.Second); err == nil {
			out, _ := json.Marshal(map[string]any{
				"updated":    true,
				"name":       slug,
				"all":        slug == "",
				"methodUsed": "npx-skills",
				"cliOutput":  cliOut,
			})
			return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
		}
	}
	base, err := skillsBaseDir()
	if err == nil {
		if slug != "" {
			meta := readStoredSkillMeta(filepath.Join(base, slug))
			src := strings.TrimSpace(payload.Source)
			if src == "" {
				src = meta.Source
			}
			srcURL := strings.TrimSpace(payload.SourceURL)
			if srcURL == "" {
				srcURL = fallbackURL
			}
			if srcURL == "" {
				srcURL = meta.SourceURL
			}
			if src != "" || srcURL != "" {
				reinstallPayload, _ := json.Marshal(map[string]any{
					"source":    src,
					"sourceUrl": srcURL,
					"overwrite": true,
					"useCli":    false,
				})
				res := skillsInstall(slug, string(reinstallPayload), srcURL)
				if res.Allowed {
					out, _ := json.Marshal(map[string]any{
						"updated":    true,
						"name":       slug,
						"methodUsed": "native",
					})
					return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
				}
				return res
			}
		} else {
			entries, readErr := os.ReadDir(base)
			if readErr == nil {
				updatedNames := []string{}
				failedNames := []string{}
				for _, e := range entries {
					if !e.IsDir() || !skillSlugPattern.MatchString(e.Name()) {
						continue
					}
					meta := readStoredSkillMeta(filepath.Join(base, e.Name()))
					if strings.TrimSpace(meta.Source) == "" && strings.TrimSpace(meta.SourceURL) == "" {
						continue
					}
					reinstallPayload, _ := json.Marshal(map[string]any{
						"source":    meta.Source,
						"sourceUrl": meta.SourceURL,
						"overwrite": true,
						"useCli":    false,
					})
					res := skillsInstall(e.Name(), string(reinstallPayload), meta.SourceURL)
					if res.Allowed {
						updatedNames = append(updatedNames, e.Name())
					} else {
						failedNames = append(failedNames, e.Name())
					}
				}
				if len(updatedNames) > 0 || len(failedNames) > 0 {
					out, _ := json.Marshal(map[string]any{
						"updated":      len(updatedNames) > 0,
						"all":          true,
						"updatedNames": updatedNames,
						"failedNames":  failedNames,
						"methodUsed":   "native",
					})
					reason := "permitted"
					if len(updatedNames) == 0 {
						reason = "skill-update-failed"
					}
					return ExecutionOutput{Allowed: len(updatedNames) > 0, Reason: reason, Output: string(out)}
				}
			}
		}
	}
	return ExecutionOutput{Allowed: false, Reason: "skill-update-source-unavailable"}
}

func skillsUninstall(name string) ExecutionOutput {
	slug := strings.TrimSpace(name)
	if !skillSlugPattern.MatchString(slug) {
		return ExecutionOutput{Allowed: false, Reason: "invalid-skill-name"}
	}
	base, err := skillsBaseDir()
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	methodUsed := "native"
	if strings.TrimSpace(os.Getenv("MYSHELL_SKILLS_DIR")) == "" {
		if _, err := runNpxSkills([]string{"remove", slug, "-g", "-y"}, 20*time.Second); err == nil {
			methodUsed = "npx-skills"
		}
	}
	dir := filepath.Join(base, slug)
	if err := os.RemoveAll(dir); err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	out, _ := json.Marshal(map[string]any{"uninstalled": true, "name": slug, "methodUsed": methodUsed})
	return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
}

func executePluginHTTP(payload map[string]any, mcp bool) ExecutionOutput {
	rawPath := "/"
	method := "GET"
	var body io.Reader
	if mcp {
		if p, ok := payload["mcpEndpointPath"].(string); ok && strings.TrimSpace(p) != "" {
			rawPath = p
		} else {
			rawPath = "/mcp"
		}
		toolName, _ := payload["toolName"].(string)
		if strings.TrimSpace(toolName) == "" {
			return ExecutionOutput{Allowed: false, Reason: "plugin-tool-name-required"}
		}
		args, _ := payload["toolArguments"].(map[string]any)
		data, err := json.Marshal(map[string]any{
			"jsonrpc": "2.0", "id": 1, "method": "tools/call",
			"params": map[string]any{"name": toolName, "arguments": args},
		})
		if err != nil {
			return ExecutionOutput{Allowed: false, Reason: "plugin-request-encode-failed"}
		}
		method = "POST"
		body = bytes.NewReader(data)
	} else {
		args, _ := payload["toolArguments"].(map[string]any)
		if v, ok := args["method"].(string); ok && strings.TrimSpace(v) != "" {
			method = strings.ToUpper(strings.TrimSpace(v))
		}
		switch method {
		case "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS":
		default:
			return ExecutionOutput{Allowed: false, Reason: "invalid-http-method"}
		}
		if v, ok := args["path"].(string); ok && strings.TrimSpace(v) != "" {
			rawPath = v
		}
		if args["body"] != nil && method != "GET" && method != "HEAD" {
			data, err := json.Marshal(args["body"])
			if err != nil {
				return ExecutionOutput{Allowed: false, Reason: "plugin-request-encode-failed"}
			}
			body = bytes.NewReader(data)
		}
	}
	return doPluginHTTPRequest(payload, method, rawPath, body, 30*time.Second)
}

func executePluginTool(input ExecutionInput) ExecutionOutput {
	return executePluginToolWithMCP(input)
}
