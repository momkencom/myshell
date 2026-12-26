package runtime

import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"encoding/json"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"myshell/agent-go/internal/config"
)

var (
	pluginLogs       = map[string][]string{}
	pluginStartedAt  = map[string]string{}
	pluginExited     = map[string]bool{}
	pluginDone       = map[string]chan struct{}{}
)

func pluginRootDirectory() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	root := strings.TrimSpace(os.Getenv("MYSHELL_PLUGINS_DIR"))
	if root == "" {
		root = filepath.Join(home, ".myshell", "plugins")
	}
	return filepath.Abs(filepath.Clean(root))
}

func pluginDirectory(slug string) (string, error) {
	if !skillSlugPattern.MatchString(slug) {
		return "", errors.New("invalid-plugin-slug")
	}
	root, err := pluginRootDirectory()
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(root, 0o700); err != nil {
		return "", err
	}
	root, err = filepath.EvalSymlinks(root)
	if err != nil {
		return "", err
	}
	target := filepath.Join(root, slug)
	if info, err := os.Lstat(target); err == nil && info.Mode()&os.ModeSymlink != 0 {
		return "", errors.New("plugin-directory-symlink-blocked")
	}
	return target, nil
}

func resolvePluginSubdirectory(base, subdir string) (string, error) {
	if filepath.IsAbs(subdir) || strings.ContainsAny(subdir, "\\%\r\n\x00") {
		return "", errors.New("plugin-subdir-escape-blocked")
	}
	baseAbs, err := filepath.Abs(filepath.Clean(base))
	if err != nil {
		return "", err
	}
	if resolvedBase, resolveErr := filepath.EvalSymlinks(baseAbs); resolveErr == nil {
		baseAbs = resolvedBase
	}
	target := filepath.Clean(filepath.Join(baseAbs, subdir))
	rel, err := filepath.Rel(baseAbs, target)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) {
		return "", errors.New("plugin-subdir-escape-blocked")
	}

	candidate := target
	missing := make([]string, 0, 4)
	for {
		resolved, resolveErr := filepath.EvalSymlinks(candidate)
		if resolveErr == nil {
			for i := len(missing) - 1; i >= 0; i-- {
				resolved = filepath.Join(resolved, missing[i])
			}
			realRel, relErr := filepath.Rel(baseAbs, resolved)
			if relErr != nil || realRel == ".." || strings.HasPrefix(realRel, ".."+string(os.PathSeparator)) {
				return "", errors.New("plugin-subdir-escape-blocked")
			}
			return resolved, nil
		}
		parent := filepath.Dir(candidate)
		if parent == candidate {
			return "", errors.New("plugin-subdir-escape-blocked")
		}
		missing = append(missing, filepath.Base(candidate))
		candidate = parent
	}
}

func appendPluginLog(pluginID, stream, raw string) {
	pluginMu.Lock()
	defer pluginMu.Unlock()
	for _, line := range strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n") {
		if line == "" {
			continue
		}
		clean, _ := RedactSecrets(line)
		clean = truncateUTF8(clean, 500)
		pluginLogs[pluginID] = append(pluginLogs[pluginID], fmt.Sprintf("[%s] [%s] %s", time.Now().UTC().Format(time.RFC3339), stream, clean))
		if len(pluginLogs[pluginID]) > 200 {
			pluginLogs[pluginID] = append([]string(nil), pluginLogs[pluginID][len(pluginLogs[pluginID])-200:]...)
		}
	}
}

func startManagedPlugin(pluginID, command string, args []string, cwd string, env []string) ExecutionOutput {
	if strings.TrimSpace(pluginID) == "" {
		return ExecutionOutput{Allowed: false, Reason: "plugin-id-required"}
	}
	if strings.TrimSpace(command) == "" {
		return ExecutionOutput{Allowed: false, Reason: "plugin-command-required"}
	}
	pluginMu.Lock()
	if existing := pluginProcs[pluginID]; existing != nil && !pluginExited[pluginID] {
		pid := existing.Process.Pid
		pluginMu.Unlock()
		out := fmt.Sprintf("Plugin already running (PID %d)", pid)
		return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: out})
	}
	pluginMu.Unlock()

	if _, err := os.Stat(cwd); err != nil {
		return ExecutionOutput{Allowed: false, Reason: "plugin-dir-not-found"}
	}
	executable, err := resolvePluginExecutable(command, cwd)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	cmd := exec.Command(executable, args...)
	cmd.Dir = cwd
	cmd.Env = env
	configureProcessGroup(cmd)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	if err := cmd.Start(); err != nil {
		return ExecutionOutput{Allowed: false, Reason: "plugin-start-failed"}
	}

	done := make(chan struct{})
	pluginMu.Lock()
	pluginProcs[pluginID] = cmd
	pluginStartedAt[pluginID] = time.Now().UTC().Format(time.RFC3339)
	pluginExited[pluginID] = false
	pluginDone[pluginID] = done
	pluginLogs[pluginID] = nil
	pluginMu.Unlock()
	appendPluginLog(pluginID, "sys", fmt.Sprintf("Started %s %s", command, strings.Join(args, " ")))

	var readers sync.WaitGroup
	readers.Add(2)
	readPipe := func(stream string, pipe interface{ Read([]byte) (int, error) }) {
		defer readers.Done()
		scanner := bufio.NewScanner(pipe)
		scanner.Buffer(make([]byte, 4096), 64*1024)
		for scanner.Scan() {
			appendPluginLog(pluginID, stream, scanner.Text())
		}
	}
	go readPipe("stdout", stdout)
	go readPipe("stderr", stderr)
	go func() {
		readers.Wait()
		err := cmd.Wait()
		code := 0
		if err != nil {
			code = -1
			if exitErr, ok := err.(*exec.ExitError); ok {
				code = exitErr.ExitCode()
			}
		}
		pluginMu.Lock()
		pluginExited[pluginID] = true
		pluginMu.Unlock()
		appendPluginLog(pluginID, "sys", fmt.Sprintf("Process exited with code %d", code))
		close(done)
	}()

	time.Sleep(600 * time.Millisecond)
	pluginMu.Lock()
	exited := pluginExited[pluginID]
	pid := cmd.Process.Pid
	started := pluginStartedAt[pluginID]
	pluginMu.Unlock()
	if exited {
		return ExecutionOutput{Allowed: false, Reason: "plugin-exited-immediately"}
	}
	return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: fmt.Sprintf("Running (PID %d) since %s", pid, started)})
}

func stopManagedPlugin(pluginID string) ExecutionOutput {
	pluginMu.Lock()
	cmd := pluginProcs[pluginID]
	done := pluginDone[pluginID]
	exited := pluginExited[pluginID]
	pluginMu.Unlock()
	if cmd == nil || cmd.Process == nil || exited {
		return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: "Plugin was not running."})
	}
	interruptProcessTree(cmd)
	if done != nil {
		select {
		case <-done:
		case <-time.After(400 * time.Millisecond):
			killProcessTree(cmd)
			select {
			case <-done:
			case <-time.After(2 * time.Second):
				return ExecutionOutput{Allowed: false, Reason: "plugin-stop-timeout"}
			}
		}
	} else {
		killProcessTree(cmd)
	}
	return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: "Plugin stopped."})
}

func pluginLogsResult(pluginID string) ExecutionOutput {
	pluginMu.Lock()
	lines := append([]string(nil), pluginLogs[pluginID]...)
	pluginMu.Unlock()
	out, _ := json.Marshal(map[string]any{"lines": lines})
	return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(out)})
}

func validatePluginRepositoryURL(raw string) (*url.URL, error) {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || parsed.Scheme != "https" || parsed.Host == "" || parsed.User != nil ||
		parsed.Port() != "" || parsed.RawQuery != "" || parsed.Fragment != "" || parsed.Opaque != "" {
		return nil, errors.New("plugin-repo-requires-https")
	}
	host := strings.TrimSuffix(strings.ToLower(parsed.Hostname()), ".")
	allowed := map[string]bool{"github.com": true}
	for _, configured := range strings.Split(os.Getenv("MYSHELL_PLUGIN_GIT_HOST_ALLOWLIST"), ",") {
		configured = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(configured)), ".")
		if configured != "" && !strings.ContainsAny(configured, "/:@\\\\") {
			allowed[configured] = true
		}
	}
	if !allowed[host] {
		return nil, errors.New("plugin-repo-host-not-allowed")
	}
	segments := strings.Split(strings.Trim(parsed.Path, "/"), "/")
	if len(segments) != 2 {
		return nil, errors.New("invalid-plugin-repository-path")
	}
	for _, segment := range segments {
		if segment == "" || segment == "." || segment == ".." ||
			strings.Contains(segment, "..") || strings.ContainsAny(segment, "\\%\r\n\x00") {
			return nil, errors.New("invalid-plugin-repository-path")
		}
		for _, r := range segment {
			if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '_' || r == '-' || r == '.') {
				return nil, errors.New("invalid-plugin-repository-path")
			}
		}
	}
	return parsed, nil
}

func executePluginInstall(payload map[string]any) ExecutionOutput {
	return executePluginInstallWithPolicy(payload, config.DevicePolicy{})
}

func executePluginInstallWithPolicy(payload map[string]any, policy config.DevicePolicy) ExecutionOutput {
	sourceType := pluginPayloadString(payload, "sourceType", "")
	switch sourceType {
	case "local", "github", "catalog", "package":
	default:
		return ExecutionOutput{Allowed: false, Reason: "unsupported-plugin-source-type"}
	}
	if sourceType == "local" {
		cwd, err := pluginWorkingDirectoryForPolicy(payload, policy)
		if err != nil {
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
		if _, err := os.Stat(cwd); err != nil {
			return ExecutionOutput{Allowed: false, Reason: "local-plugin-path-not-found"}
		}
		return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: "Verified local plugin path: " + cwd})
	}

	slug := pluginPayloadString(payload, "slug", "")
	pluginDir, err := pluginDirectory(slug)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	root, _ := pluginRootDirectory()
	if err := os.MkdirAll(root, 0o700); err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	env := pluginResolvedEnv(payload)
	var logs []string

	sourceURL := pluginPayloadString(payload, "sourceUrl", "")
	if sourceType == "github" || sourceType == "catalog" {
		if sourceURL != "" {
			parsed, parseErr := validatePluginRepositoryURL(sourceURL)
			if parseErr != nil {
				return ExecutionOutput{Allowed: false, Reason: parseErr.Error()}
			}
			if _, statErr := os.Stat(filepath.Join(pluginDir, ".git")); statErr != nil {
				ref := pluginPayloadString(payload, "sourceRef", "")
				if strings.HasPrefix(ref, "-") || strings.ContainsAny(ref, "\r\n\x00") {
					return ExecutionOutput{Allowed: false, Reason: "invalid-plugin-source-ref"}
				}
				args := []string{"clone", "--depth", "1"}
				if ref != "" {
					args = append(args, "--branch", ref)
				}
				args = append(args, "--", parsed.String(), pluginDir)
				code, stdout, stderr, runErr := runPluginCommand("git", args, root, env, 2*time.Minute)
				if runErr != nil || code != 0 {
					return ExecutionOutput{Allowed: false, Reason: "git-clone-failed"}
				}
				logs = append(logs, strings.TrimSpace(stdout), strings.TrimSpace(stderr))
			} else {
				gitDir := filepath.Join(pluginDir, ".git")
				if info, statErr := os.Lstat(gitDir); statErr == nil && info.Mode()&os.ModeSymlink != 0 {
					return ExecutionOutput{Allowed: false, Reason: "plugin-git-metadata-symlink-blocked"}
				}
				remoteCode, remoteURL, _, remoteErr := runPluginCommand("git", []string{"remote", "get-url", "origin"}, pluginDir, env, 15*time.Second)
				if remoteErr != nil || remoteCode != 0 {
					return ExecutionOutput{Allowed: false, Reason: "plugin-git-origin-unavailable"}
				}
				if _, validateErr := validatePluginRepositoryURL(strings.TrimSpace(remoteURL)); validateErr != nil {
					return ExecutionOutput{Allowed: false, Reason: validateErr.Error()}
				}
				code, stdout, stderr, runErr := runPluginCommand("git", []string{"pull", "--ff-only"}, pluginDir, env, 2*time.Minute)
				if runErr != nil || code != 0 {
					return ExecutionOutput{Allowed: false, Reason: "git-pull-failed"}
				}
				logs = append(logs, strings.TrimSpace(stdout), strings.TrimSpace(stderr))
			}
		} else if err := os.MkdirAll(pluginDir, 0o700); err != nil {
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
	} else if err := os.MkdirAll(pluginDir, 0o700); err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}

	if sourceType == "package" {
		spec := pluginPayloadString(payload, "packageSpec", "")
		if spec != "" {
			if strings.HasPrefix(spec, "-") || strings.ContainsAny(spec, "\r\n\x00") {
				return ExecutionOutput{Allowed: false, Reason: "invalid-plugin-package-spec"}
			}
			code, stdout, stderr, runErr := runPluginCommand("npm", []string{"install", "--prefix", pluginDir, "--", spec}, pluginDir, env, 2*time.Minute)
			if runErr != nil || code != 0 {
				return ExecutionOutput{Allowed: false, Reason: "package-install-failed"}
			}
			logs = append(logs, strings.TrimSpace(stdout), strings.TrimSpace(stderr))
		}
	}

	if steps, ok := payload["installSteps"].([]any); ok {
		for _, raw := range steps {
			step, ok := raw.(map[string]any)
			if !ok {
				continue
			}
			stepPayload := map[string]any{"sourceType": "catalog", "slug": slug, "workingSubdir": step["workingSubdir"]}
			cwd, err := pluginWorkingDirectory(stepPayload)
			if err != nil {
				return ExecutionOutput{Allowed: false, Reason: err.Error()}
			}
			command := pluginPayloadString(step, "command", "")
			args := pluginPayloadStrings(step, "args")
			code, stdout, stderr, runErr := runPluginCommand(command, args, cwd, env, 2*time.Minute)
			if runErr != nil || code != 0 {
				label := pluginPayloadString(step, "label", "unknown")
				return ExecutionOutput{Allowed: false, Reason: "install-step-failed:" + label}
			}
			logs = append(logs, strings.TrimSpace(stdout), strings.TrimSpace(stderr))
		}
	}
	summary := strings.TrimSpace(strings.Join(logs, "\n"))
	if summary == "" {
		summary = "Plugin ready at " + pluginDir
	}
	return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: summary})
}

func executePluginStart(payload map[string]any) ExecutionOutput {
	return executePluginStartWithPolicy(payload, config.DevicePolicy{})
}

func executePluginStartWithPolicy(payload map[string]any, policy config.DevicePolicy) ExecutionOutput {
	transport := pluginPayloadString(payload, "transport", "")
	if transport == "stdio-mcp" {
		cwd, err := pluginWorkingDirectoryForPolicy(payload, policy)
		if err != nil {
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
		if _, err := os.Stat(cwd); err != nil {
			return ExecutionOutput{Allowed: false, Reason: "plugin-dir-not-found"}
		}
		return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: "stdio-mcp plugin runs on demand during discover/invoke."})
	}
	command := pluginPayloadString(payload, "command", "")
	if command == "" {
		// Attach-only local HTTP/HTTP MCP services are checked, never spawned.
		port := pluginPayloadInt(payload, "httpPort")
		if port < 1 {
			return ExecutionOutput{Allowed: false, Reason: "plugin-command-required"}
		}
		probe := executePluginHTTP(map[string]any{
			"httpHost": payload["httpHost"], "httpPort": payload["httpPort"],
			"toolArguments": map[string]any{"method": "GET", "path": pluginPayloadString(payload, "healthPath", "/health")},
		}, false)
		if !probe.Allowed {
			return probe
		}
		return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: "Attached to running local endpoint."})
	}
	cwd, err := pluginWorkingDirectoryForPolicy(payload, policy)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	return startManagedPlugin(pluginPayloadString(payload, "pluginId", ""), command, pluginPayloadStrings(payload, "args"), cwd, pluginResolvedEnv(payload))
}

func executePluginUninstall(payload map[string]any) ExecutionOutput {
	pluginID := pluginPayloadString(payload, "pluginId", "")
	_ = stopManagedPlugin(pluginID)
	pluginMu.Lock()
	delete(pluginLogs, pluginID)
	delete(pluginProcs, pluginID)
	delete(pluginStartedAt, pluginID)
	delete(pluginExited, pluginID)
	delete(pluginDone, pluginID)
	pluginMu.Unlock()
	if pluginPayloadString(payload, "sourceType", "") != "local" {
		dir, err := pluginDirectory(pluginPayloadString(payload, "slug", ""))
		if err != nil {
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
		if err := os.RemoveAll(dir); err != nil {
			return ExecutionOutput{Allowed: false, Reason: err.Error()}
		}
	}
	return finalize(ExecutionOutput{Allowed: true, Reason: "permitted", Output: "Plugin removed from device."})
}
