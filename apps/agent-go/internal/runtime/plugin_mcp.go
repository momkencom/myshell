package runtime

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"myshell/agent-go/internal/config"
	"myshell/agent-go/internal/discovery"
)

var safePluginBinaryName = regexp.MustCompile(`^[a-zA-Z0-9._+-]{1,64}$`)

func pluginPayloadString(payload map[string]any, key, fallback string) string {
	if value, ok := payload[key].(string); ok && strings.TrimSpace(value) != "" {
		return strings.TrimSpace(value)
	}
	return fallback
}

func pluginPayloadInt(payload map[string]any, key string) int {
	switch value := payload[key].(type) {
	case float64:
		return int(value)
	case int:
		return value
	case int64:
		return int(value)
	case string:
		n, _ := strconv.Atoi(value)
		return n
	default:
		return 0
	}
}

func pluginPayloadStrings(payload map[string]any, key string) []string {
	raw, ok := payload[key].([]any)
	if !ok {
		return nil
	}
	out := make([]string, 0, len(raw))
	for _, value := range raw {
		if text, ok := value.(string); ok {
			out = append(out, text)
		}
	}
	return out
}

func pluginResolvedEnv(payload map[string]any) []string {
	// Plugin child processes receive a small OS/runtime baseline, never the
	// connector's complete environment (which can contain device credentials).
	allowedBase := map[string]bool{
		"PATH": true, "HOME": true, "USER": true, "USERNAME": true, "USERPROFILE": true,
		"TEMP": true, "TMP": true, "TMPDIR": true, "LANG": true, "LC_ALL": true, "LC_CTYPE": true,
		"SYSTEMROOT": true, "WINDIR": true, "COMSPEC": true, "PATHEXT": true,
		"APPDATA": true, "LOCALAPPDATA": true, "PROGRAMDATA": true,
		"XDG_CONFIG_HOME": true, "XDG_CACHE_HOME": true, "XDG_DATA_HOME": true,
	}
	protected := map[string]bool{
		"MYSHELL_AGENT_HOME": true, "MYSHELL_AGENT_TOKEN": true, "MYSHELL_DEVICE_TOKEN": true,
		"MYSHELL_BACKUP_KEY": true, "MYSHELL_DATABASE_URL": true,
	}
	values := make(map[string]string)
	for _, item := range os.Environ() {
		key, value, found := strings.Cut(item, "=")
		upper := strings.ToUpper(key)
		if found && allowedBase[upper] && !protected[upper] {
			values[key] = value
		}
	}
	if raw, ok := payload["resolvedEnv"].(map[string]any); ok {
		for key, value := range raw {
			text, ok := value.(string)
			upper := strings.ToUpper(strings.TrimSpace(key))
			if !ok || strings.TrimSpace(key) == "" || strings.ContainsAny(key, "=\r\n\x00") ||
				strings.ContainsAny(text, "\r\n\x00") || protected[upper] {
				continue
			}
			values[key] = text
		}
	}
	keys := make([]string, 0, len(values))
	for key := range values {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	env := make([]string, 0, len(keys))
	for _, key := range keys {
		env = append(env, key+"="+values[key])
	}
	return env
}

func pluginWorkingDirectory(payload map[string]any) (string, error) {
	sourceType := pluginPayloadString(payload, "sourceType", "")
	base := ""
	if sourceType == "local" {
		base = pluginPayloadString(payload, "localPath", "")
		if base == "" {
			return "", errors.New("local-plugin-path-required")
		}
	} else {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		root := strings.TrimSpace(os.Getenv("MYSHELL_PLUGINS_DIR"))
		if root == "" {
			root = filepath.Join(home, ".myshell", "plugins")
		}
		slug := pluginPayloadString(payload, "slug", "")
		if !skillSlugPattern.MatchString(slug) {
			return "", errors.New("invalid-plugin-slug")
		}
		base = filepath.Join(root, slug)
	}
	base, err := filepath.Abs(filepath.Clean(base))
	if err != nil {
		return "", err
	}
	subdir := pluginPayloadString(payload, "workingSubdir", "")
	if subdir != "" {
		target, targetErr := resolvePluginSubdirectory(base, subdir)
		if targetErr != nil {
			return "", targetErr
		}
		base = target
	}
	return base, nil
}

func pluginWorkingDirectoryForPolicy(payload map[string]any, policy config.DevicePolicy) (string, error) {
	cwd, err := pluginWorkingDirectory(payload)
	if err != nil {
		return "", err
	}
	if pluginPayloadString(payload, "sourceType", "") == "local" {
		confined, confErr := ResolveConfinedPath(cwd, policy.AllowedPaths)
		if confErr != nil {
			return "", confErr
		}
		return confined, nil
	}
	return cwd, nil
}

func resolvePluginExecutable(command, cwd string) (string, error) {
	command = strings.TrimSpace(command)
	if command == "" || strings.ContainsAny(command, "\r\n\x00") {
		return "", errors.New("invalid-plugin-command")
	}
	if strings.HasPrefix(command, "./") || strings.HasPrefix(command, "../") {
		target := filepath.Clean(filepath.Join(cwd, command))
		rel, err := filepath.Rel(cwd, target)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) {
			return "", errors.New("plugin-executable-escape-blocked")
		}
		return target, nil
	}
	return command, nil
}

const maxPluginCommandOutputBytes = 64 * 1024

type cappedPluginBuffer struct {
	buffer    bytes.Buffer
	limit     int
	truncated bool
}

func (b *cappedPluginBuffer) Write(p []byte) (int, error) {
	original := len(p)
	remaining := b.limit - b.buffer.Len()
	if remaining > 0 {
		writeLen := len(p)
		if writeLen > remaining {
			writeLen = remaining
		}
		_, _ = b.buffer.Write(p[:writeLen])
	}
	if remaining < len(p) {
		b.truncated = true
	}
	return original, nil
}

func (b *cappedPluginBuffer) String() string {
	result := b.buffer.String()
	if b.truncated {
		result += "\n...[output truncated]"
	}
	return result
}

func runPluginCommand(command string, args []string, cwd string, env []string, timeout time.Duration) (int, string, string, error) {
	executable, err := resolvePluginExecutable(command, cwd)
	if err != nil {
		return -1, "", "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, executable, args...)
	cmd.Dir = cwd
	cmd.Env = env
	configureProcessGroup(cmd)
	cmd.Cancel = func() error {
		killProcessTree(cmd)
		return nil
	}
	stdout := cappedPluginBuffer{limit: maxPluginCommandOutputBytes}
	stderr := cappedPluginBuffer{limit: maxPluginCommandOutputBytes}
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err = cmd.Run()
	if ctx.Err() == context.DeadlineExceeded {
		return -1, stdout.String(), stderr.String(), fmt.Errorf("command-timeout:%s", command)
	}
	code := 0
	if err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			code = exitErr.ExitCode()
		} else {
			return -1, stdout.String(), stderr.String(), err
		}
	}
	return code, stdout.String(), stderr.String(), nil
}

func formatRedactedStdioError(stderr string, fallback string) error {
	trimmed := strings.TrimSpace(stderr)
	if trimmed == "" {
		return errors.New(fallback)
	}
	clean, _ := RedactSecrets(trimmed)
	return errors.New(truncateUTF8(clean, 512))
}

func callStdioMCP(command string, args []string, cwd string, env []string, requests []map[string]any, timeout time.Duration) ([]map[string]any, error) {
	executable, err := resolvePluginExecutable(command, cwd)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, executable, args...)
	cmd.Dir = cwd
	cmd.Env = env
	configureProcessGroup(cmd)
	cmd.Cancel = func() error {
		killProcessTree(cmd)
		return nil
	}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	stderr := cappedPluginBuffer{limit: 16 * 1024}
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	reaped := false
	cleanup := func() error {
		_ = stdin.Close()
		if !reaped {
			killProcessTree(cmd)
			reaped = true
			return cmd.Wait()
		}
		return nil
	}
	defer func() {
		_ = cleanup()
	}()

	writeMsg := func(msg map[string]any) error {
		encoded, marshalErr := json.Marshal(msg)
		if marshalErr != nil {
			return marshalErr
		}
		if _, writeErr := stdin.Write(append(encoded, '\n')); writeErr != nil {
			return fmt.Errorf("stdio-mcp-write-failed: %w", writeErr)
		}
		return nil
	}

	// Send initialize first when present, wait for its response, then send
	// notifications/initialized and the actual request while keeping stdin open.
	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 4096), 1024*1024)
	readUntilID := func(targetID string) (map[string]any, bool, error) {
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if line == "" {
				continue
			}
			var response map[string]any
			if json.Unmarshal([]byte(line), &response) != nil {
				continue
			}
			id, hasID := response["id"]
			if !hasID || fmt.Sprint(id) != targetID {
				continue
			}
			return response, true, nil
		}
		return nil, false, scanner.Err()
	}

	responses := make([]map[string]any, 0, len(requests))
	expected := map[string]bool{}
	sentInit := false
	for _, request := range requests {
		method, _ := request["method"].(string)
		if !sentInit && method == "initialize" {
			sentInit = true
			initID, hasInitID := request["id"]
			if err := writeMsg(request); err != nil {
				_ = cleanup()
				return nil, err
			}
			if hasInitID {
				resp, found, scanErr := readUntilID(fmt.Sprint(initID))
				if scanErr != nil {
					_ = cleanup()
					return nil, scanErr
				}
				if !found {
					waitErr := cleanup()
					if ctx.Err() == context.DeadlineExceeded {
						return nil, formatRedactedStdioError(stderr.String(), "stdio-mcp-timeout")
					}
					if strings.TrimSpace(stderr.String()) != "" {
						return nil, formatRedactedStdioError(stderr.String(), "stdio-mcp-init-failed")
					}
					if waitErr != nil {
						return nil, fmt.Errorf("stdio-mcp-exited-without-response: %w", waitErr)
					}
					return nil, errors.New("stdio-mcp-no-init-response")
				}
				responses = append(responses, resp)
			}
			continue
		}
		if id, ok := request["id"]; ok {
			expected[fmt.Sprint(id)] = true
		}
		if err := writeMsg(request); err != nil {
			_ = cleanup()
			return nil, err
		}
	}

	for len(expected) > 0 && scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var response map[string]any
		if json.Unmarshal([]byte(line), &response) != nil {
			continue
		}
		id, hasID := response["id"]
		if !hasID || !expected[fmt.Sprint(id)] {
			continue
		}
		responses = append(responses, response)
		delete(expected, fmt.Sprint(id))
	}
	scanErr := scanner.Err()
	waitErr := cleanup()
	if ctx.Err() == context.DeadlineExceeded {
		return nil, formatRedactedStdioError(stderr.String(), "stdio-mcp-timeout")
	}
	if scanErr != nil {
		return nil, scanErr
	}
	if len(expected) > 0 {
		if strings.TrimSpace(stderr.String()) != "" {
			return nil, formatRedactedStdioError(stderr.String(), "stdio-mcp-no-tool-response")
		}
		if waitErr != nil {
			return nil, fmt.Errorf("stdio-mcp-exited-without-response: %w", waitErr)
		}
		return nil, errors.New("stdio-mcp-no-tool-response")
	}
	return responses, nil
}

func mcpRequests(method string, payload map[string]any) []map[string]any {
	initialize := map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "initialize",
		"params": map[string]any{
			"protocolVersion": "2024-11-05",
			"capabilities": map[string]any{},
			"clientInfo": map[string]any{"name": "myshell-agent", "version": "1.0.0"},
		},
	}
	notifications := map[string]any{"jsonrpc": "2.0", "method": "notifications/initialized", "params": map[string]any{}}
	var request map[string]any
	if method == "tools/list" {
		request = map[string]any{"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": map[string]any{}}
	} else {
		args, _ := payload["toolArguments"].(map[string]any)
		request = map[string]any{
			"jsonrpc": "2.0", "id": 2, "method": "tools/call",
			"params": map[string]any{"name": pluginPayloadString(payload, "toolName", ""), "arguments": args},
		}
	}
	return []map[string]any{initialize, notifications, request}
}

func doPluginHTTPRequest(payload map[string]any, method string, rawPath string, body io.Reader, timeout time.Duration) ExecutionOutput {
	host := strings.ToLower(pluginPayloadString(payload, "httpHost", "127.0.0.1"))
	if host != "127.0.0.1" && host != "localhost" && host != "::1" {
		return ExecutionOutput{Allowed: false, Reason: "plugin-http-host-must-be-loopback"}
	}
	port := pluginPayloadInt(payload, "httpPort")
	if port < 1 || port > 65535 {
		return ExecutionOutput{Allowed: false, Reason: "plugin-port-required"}
	}
	if strings.Contains(rawPath, "..") || strings.ContainsAny(rawPath, "\r\n\x00") {
		return ExecutionOutput{Allowed: false, Reason: "invalid-plugin-path"}
	}
	if !strings.HasPrefix(rawPath, "/") {
		rawPath = "/" + rawPath
	}
	u := url.URL{Scheme: "http", Host: net.JoinHostPort(host, strconv.Itoa(port)), Path: rawPath}
	if params, ok := payload["resolvedQueryParams"].(map[string]any); ok {
		query := u.Query()
		for key, value := range params {
			if text, ok := value.(string); ok {
				query.Set(key, text)
			}
		}
		u.RawQuery = query.Encode()
	}
	req, err := http.NewRequest(method, u.String(), body)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: "invalid-plugin-request"}
	}
	req.Header.Set("Accept", "application/json, text/event-stream")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if headers, ok := payload["resolvedHeaders"].(map[string]any); ok {
		for key, value := range headers {
			text, ok := value.(string)
			if !ok || strings.ContainsAny(key+text, "\r\n\x00") {
				return ExecutionOutput{Allowed: false, Reason: "invalid-plugin-header"}
			}
			if strings.EqualFold(key, "host") || strings.EqualFold(key, "content-length") ||
				strings.EqualFold(key, "transfer-encoding") || strings.EqualFold(key, "connection") {
				continue
			}
			req.Header.Set(key, text)
		}
	}
	client := &http.Client{
		Timeout:       timeout,
		Transport:     &http.Transport{Proxy: nil},
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse },
	}
	resp, err := client.Do(req)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: "plugin-http-request-failed"}
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, MaxOutputBytes+1))
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: "plugin-http-response-read-failed"}
	}
	if len(data) > MaxOutputBytes {
		return ExecutionOutput{Allowed: false, Reason: "plugin-http-response-too-large"}
	}
	if resp.StatusCode >= 400 {
		return ExecutionOutput{Allowed: false, Reason: "plugin-http-status-" + strconv.Itoa(resp.StatusCode)}
	}
	return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(data)}
}

func executePluginMCPHTTP(payload map[string]any, method string) ExecutionOutput {
	endpoint := pluginPayloadString(payload, "mcpEndpointPath", "/mcp")
	params := map[string]any{}
	if method == "tools/call" {
		args, _ := payload["toolArguments"].(map[string]any)
		toolName := pluginPayloadString(payload, "toolName", "")
		if toolName == "" {
			return ExecutionOutput{Allowed: false, Reason: "plugin-tool-name-required"}
		}
		params = map[string]any{"name": toolName, "arguments": args}
	}
	body, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: "plugin-request-encode-failed"}
	}
	res := doPluginHTTPRequest(payload, http.MethodPost, endpoint, bytes.NewReader(body), 15*time.Second)
	if !res.Allowed {
		return res
	}
	var response map[string]any
	if err := json.Unmarshal([]byte(res.Output), &response); err != nil {
		return ExecutionOutput{Allowed: false, Reason: "plugin-mcp-invalid-response"}
	}
	if method == "tools/list" {
		result, _ := response["result"].(map[string]any)
		if result == nil {
			result = map[string]any{}
		}
		out, _ := json.Marshal(map[string]any{"tools": result["tools"]})
		return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)}
	}
	return res
}

func executePluginToolWithMCP(input ExecutionInput) ExecutionOutput {
	payload := input.PluginPayload
	if payload == nil {
		return ExecutionOutput{Allowed: false, Reason: "plugin-payload-missing"}
	}
	transport := pluginPayloadString(payload, "transport", "")
	switch input.ToolName {
	case "plugin.invoke":
		switch transport {
		case "local-http":
			return executePluginHTTP(payload, false)
		case "http-mcp":
			return executePluginHTTP(payload, true)
		case "stdio-mcp", "dual-http-mcp":
			command := pluginPayloadString(payload, "mcpCommand", pluginPayloadString(payload, "command", ""))
			if command == "" {
				return ExecutionOutput{Allowed: false, Reason: "mcp-command-required"}
			}
			cwd, err := pluginWorkingDirectoryForPolicy(payload, input.Policy)
			if err != nil {
				return ExecutionOutput{Allowed: false, Reason: err.Error()}
			}
			if _, err := os.Stat(cwd); err != nil {
				return ExecutionOutput{Allowed: false, Reason: "plugin-dir-not-found"}
			}
			args := pluginPayloadStrings(payload, "mcpArgs")
			if len(args) == 0 {
				args = pluginPayloadStrings(payload, "args")
			}
			responses, err := callStdioMCP(command, args, cwd, pluginResolvedEnv(payload), mcpRequests("tools/call", payload), 60*time.Second)
			if err != nil {
				return ExecutionOutput{Allowed: false, Reason: err.Error()}
			}
			for _, response := range responses {
				if fmt.Sprint(response["id"]) == "2" {
					result := response["result"]
					if result == nil {
						result = response["error"]
					}
					out, _ := json.Marshal(result)
					return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)})
				}
			}
			return ExecutionOutput{Allowed: false, Reason: "stdio-mcp-no-tool-response"}
		default:
			return ExecutionOutput{Allowed: false, Reason: "plugin-transport-not-implemented"}
		}

	case "plugin.discover-local":
		snap := discovery.Scan("")
		out, _ := json.Marshal(map[string]any{"scannedAt": snap.ScannedAt, "assets": snap.Assets, "plugins": snap.Assets, "warnings": snap.Warnings, "host": "go-agent"})
		return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)})

	case "plugin.discover":
		switch transport {
		case "http-mcp":
			return executePluginMCPHTTP(payload, "tools/list")
		case "stdio-mcp", "dual-http-mcp":
			command := pluginPayloadString(payload, "mcpCommand", pluginPayloadString(payload, "command", ""))
			if command == "" {
				return ExecutionOutput{Allowed: false, Reason: "mcp-command-required"}
			}
			cwd, err := pluginWorkingDirectoryForPolicy(payload, input.Policy)
			if err != nil {
				return ExecutionOutput{Allowed: false, Reason: err.Error()}
			}
			if _, err := os.Stat(cwd); err != nil {
				return ExecutionOutput{Allowed: false, Reason: "plugin-dir-not-found"}
			}
			args := pluginPayloadStrings(payload, "mcpArgs")
			if len(args) == 0 {
				args = pluginPayloadStrings(payload, "args")
			}
			responses, err := callStdioMCP(command, args, cwd, pluginResolvedEnv(payload), mcpRequests("tools/list", payload), 20*time.Second)
			if err != nil {
				return ExecutionOutput{Allowed: false, Reason: err.Error()}
			}
			for _, response := range responses {
				if fmt.Sprint(response["id"]) == "2" {
					result, _ := response["result"].(map[string]any)
					out, _ := json.Marshal(map[string]any{"tools": result["tools"]})
					return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)})
				}
			}
			return ExecutionOutput{Allowed: false, Reason: "stdio-mcp-no-tool-response"}
		default:
			snap := discovery.Scan("")
			out, _ := json.Marshal(map[string]any{"scannedAt": snap.ScannedAt, "assets": snap.Assets, "plugins": snap.Assets, "warnings": snap.Warnings, "host": "go-agent"})
			return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)})
		}

	case "plugin.check-prereqs":
		candidates := pluginPayloadStrings(payload, "prerequisites")
		if len(candidates) == 0 {
			command := pluginPayloadString(payload, "command", "")
			if command != "" {
				candidates = []string{filepath.Base(command)}
			}
		}
		unique := map[string]bool{}
		items := make([]map[string]any, 0, len(candidates))
		allFound := true
		for _, name := range candidates {
			name = strings.TrimSpace(name)
			if !safePluginBinaryName.MatchString(name) || unique[name] {
				continue
			}
			unique[name] = true
			path, err := exec.LookPath(name)
			item := map[string]any{"name": name, "found": err == nil}
			if err == nil {
				item["path"] = path
			} else {
				allFound = false
			}
			items = append(items, item)
			if len(items) >= 32 {
				break
			}
		}
		out, _ := json.Marshal(map[string]any{"checkedAt": time.Now().UTC().Format(time.RFC3339Nano), "allFound": allFound, "items": items})
		return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)})

	case "plugin.health":
		pluginID := pluginPayloadString(payload, "pluginId", "")
		pluginMu.Lock()
		proc, exists := pluginProcs[pluginID]
		running := exists && proc != nil && !pluginExited[pluginID]
		pluginMu.Unlock()
		if pluginPayloadInt(payload, "httpPort") > 0 {
			probePayload := map[string]any{
				"httpHost": payload["httpHost"], "httpPort": payload["httpPort"],
				"toolArguments": map[string]any{"method": "GET", "path": pluginPayloadString(payload, "healthPath", "/health")},
			}
			probe := executePluginHTTP(probePayload, false)
			if !probe.Allowed {
				return probe
			}
			return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: fmt.Sprintf("Healthy (HTTP endpoint) %s", pluginPayloadString(payload, "slug", pluginID))})
		}
		out, _ := json.Marshal(map[string]any{"pluginId": pluginID, "running": running && proc != nil && proc.Process != nil})
		return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)})

	case "plugin.install":
		return executePluginInstallWithPolicy(payload, input.Policy)
	case "plugin.start":
		return executePluginStartWithPolicy(payload, input.Policy)
	case "plugin.restart":
		_ = stopManagedPlugin(pluginPayloadString(payload, "pluginId", ""))
		return executePluginStartWithPolicy(payload, input.Policy)
	case "plugin.stop":
		return stopManagedPlugin(pluginPayloadString(payload, "pluginId", ""))
	case "plugin.logs":
		return pluginLogsResult(pluginPayloadString(payload, "pluginId", ""))
	case "plugin.uninstall":
		return executePluginUninstall(payload)

	default:
		return ExecutionOutput{Allowed: false, Reason: "plugin-operation-not-implemented"}
	}
}
