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
	return filepath.Join(root, slug), nil
}

func appendPluginLog(pluginID, stream, raw string) {
	pluginMu.Lock()
	defer pluginMu.Unlock()
	for _, line := range strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n") {
		if line == "" {
			continue
		}
		clean, _ := RedactSecrets(line)
		if len(clean) > 500 {
			clean = clean[:500]
		}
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
	_ = cmd.Process.Signal(os.Interrupt)
	if done != nil {
		select {
		case <-done:
		case <-time.After(400 * time.Millisecond):
			_ = cmd.Process.Kill()
			select {
			case <-done:
			case <-time.After(2 * time.Second):
				return ExecutionOutput{Allowed: false, Reason: "plugin-stop-timeout"}
			}
		}
	} else {
		_ = cmd.Process.Kill()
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

func executePluginInstall(payload map[string]any) ExecutionOutput {
	sourceType := pluginPayloadString(payload, "sourceType", "")
	if sourceType == "local" {
		cwd, err := pluginWorkingDirectory(payload)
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
			parsed, parseErr := url.Parse(sourceURL)
			if parseErr != nil || parsed.Scheme != "https" || parsed.Host == "" || parsed.User != nil {
				return ExecutionOutput{Allowed: false, Reason: "plugin-repo-requires-https"}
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
	transport := pluginPayloadString(payload, "transport", "")
	if transport == "stdio-mcp" {
		cwd, err := pluginWorkingDirectory(payload)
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
	cwd, err := pluginWorkingDirectory(payload)
	if err != nil {
		return ExecutionOutput{Allowed: false, Reason: err.Error()}
	}
	return startManagedPlugin(pluginPayloadString(payload, "pluginId", ""), command, pluginPayloadStrings(payload, "args"), cwd, pluginResolvedEnv(payload))
}

func executePluginUninstall(payload map[string]any) ExecutionOutput {
	pluginID := pluginPayloadString(payload, "pluginId", "")
	_ = stopManagedPlugin(pluginID)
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
