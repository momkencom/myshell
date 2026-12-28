package service

import (
	"encoding/xml"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
)

const serviceName = "myshell-agent"
const windowsTaskName = "MyShellConnectorAgent"

func unitPath() (string, bool, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", false, err
	}
	switch runtime.GOOS {
	case "linux":
		if os.Geteuid() == 0 {
			return "/etc/systemd/system/" + serviceName + ".service", true, nil
		}
		return filepath.Join(home, ".config", "systemd", "user", serviceName+".service"), false, nil
	case "darwin":
		return filepath.Join(home, "Library", "LaunchAgents", "com.myshell.agent.plist"), false, nil
	case "windows":
		if agentHome := strings.TrimSpace(os.Getenv("MYSHELL_AGENT_HOME")); agentHome != "" {
			return filepath.Join(agentHome, "service.ps1"), false, nil
		}
		appData := os.Getenv("APPDATA")
		if appData == "" {
			appData = filepath.Join(home, "AppData", "Roaming")
		}
		return filepath.Join(appData, "myshell-agent", "service.ps1"), false, nil
	default:
		return "", false, fmt.Errorf("unsupported-service-os:%s", runtime.GOOS)
	}
}

func Install() (string, error) {
	exe, err := os.Executable()
	if err != nil { return "", err }
	target, isSystem, err := unitPath()
	if err != nil { return "", err }
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil { return "", err }

	switch runtime.GOOS {
	case "linux":
		wantedBy := "default.target"
		args := []string{"--user"}
		if isSystem {
			wantedBy = "multi-user.target"
			args = nil
		}
		environmentLine := ""
		if agentHome := strings.TrimSpace(os.Getenv("MYSHELL_AGENT_HOME")); agentHome != "" {
			environmentLine = "Environment=MYSHELL_AGENT_HOME=" + strconv.Quote(agentHome) + "\n"
		}
		unit := fmt.Sprintf(`[Unit]
Description=MyShell Go Connector Agent
Wants=network-online.target
After=network-online.target
StartLimitIntervalSec=0

[Service]
Type=simple
ExecStart=%s run
Restart=always
RestartSec=3
TimeoutStopSec=15
KillSignal=SIGTERM
NoNewPrivileges=true
%s
[Install]
WantedBy=%s
`, strconv.Quote(exe), environmentLine, wantedBy)
		if err := os.WriteFile(target, []byte(unit), 0o644); err != nil { return "", err }
		reloadArgs := append(append([]string{}, args...), "daemon-reload")
		if out, err := exec.Command("systemctl", reloadArgs...).CombinedOutput(); err != nil {
			return "", fmt.Errorf("systemd-daemon-reload-failed: %s: %w", strings.TrimSpace(string(out)), err)
		}
		if !isSystem {
			// A user manager normally stops after logout. Linger keeps it alive
			// from boot so the connector remains available without an interactive
			// session. Do not report an always-on install if this prerequisite
			// could not be established.
			uid := strconv.Itoa(os.Getuid())
			if out, err := exec.Command("loginctl", "enable-linger", uid).CombinedOutput(); err != nil {
				return "", fmt.Errorf("systemd-user-linger-enable-failed: %s: %w", strings.TrimSpace(string(out)), err)
			}
		}
		enableArgs := append(append([]string{}, args...), "enable", "--now", serviceName)
		if out, err := exec.Command("systemctl", enableArgs...).CombinedOutput(); err != nil {
			return "", fmt.Errorf("systemd-enable-start-failed: %s: %w", strings.TrimSpace(string(out)), err)
		}
		return target, nil

	case "windows":
		configDir := filepath.Dir(target)
		script := buildWindowsAgentScript(configDir, exe)
		if err := os.WriteFile(target, []byte(script), 0o600); err != nil {
			return "", err
		}
		args := buildWindowsTaskCreateArgs(target)
		if out, err := exec.Command("schtasks", args...).CombinedOutput(); err != nil {
			return "", fmt.Errorf("windows-task-create-failed: %s: %w", strings.TrimSpace(string(out)), err)
		}
		if out, err := exec.Command("schtasks", "/Run", "/TN", windowsTaskName).CombinedOutput(); err != nil {
			return "", fmt.Errorf("windows-task-start-failed: %s: %w", strings.TrimSpace(string(out)), err)
		}
		return target, nil

	case "darwin":
		uid := strconv.Itoa(os.Getuid())
		domain := "gui/" + uid
		escapedExe := xmlEscape(exe)
		environmentBlock := ""
		if agentHome := strings.TrimSpace(os.Getenv("MYSHELL_AGENT_HOME")); agentHome != "" {
			environmentBlock = "<key>EnvironmentVariables</key><dict><key>MYSHELL_AGENT_HOME</key><string>" + xmlEscape(agentHome) + "</string></dict>"
		}
		plist := fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.myshell.agent</string>
  <key>ProgramArguments</key><array><string>%s</string><string>run</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  %s
</dict></plist>
`, escapedExe, environmentBlock)
		if err := os.WriteFile(target, []byte(plist), 0o600); err != nil { return "", err }
		_, _ = exec.Command("launchctl", "bootout", domain, target).CombinedOutput()
		if out, err := exec.Command("launchctl", "enable", domain+"/com.myshell.agent").CombinedOutput(); err != nil {
			return "", fmt.Errorf("launchctl-enable-failed: %s: %w", strings.TrimSpace(string(out)), err)
		}
		if out, err := exec.Command("launchctl", "bootstrap", domain, target).CombinedOutput(); err != nil {
			return "", fmt.Errorf("launchctl-bootstrap-failed: %s: %w", strings.TrimSpace(string(out)), err)
		}
		if out, err := exec.Command("launchctl", "kickstart", "-k", domain+"/com.myshell.agent").CombinedOutput(); err != nil {
			return "", fmt.Errorf("launchctl-kickstart-failed: %s: %w", strings.TrimSpace(string(out)), err)
		}
		return target, nil
	default:
		return "", fmt.Errorf("unsupported-service-os:%s", runtime.GOOS)
	}
}

func powershellQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", "''") + "'"
}

func buildWindowsAgentScript(configDir, executable string) string {
	return "$ErrorActionPreference = 'Stop'\n" +
		"$env:MYSHELL_AGENT_HOME = " + powershellQuote(configDir) + "\n" +
		"& " + powershellQuote(executable) + " run\n" +
		"exit $LASTEXITCODE\n"
}

func buildWindowsTaskCreateArgs(scriptPath string) []string {
	action := "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File " + "\"" + scriptPath + "\""
	return []string{"/Create", "/F", "/SC", "ONLOGON", "/TN", windowsTaskName, "/TR", action}
}
func xmlEscape(value string) string {
	var b strings.Builder
	_ = xml.EscapeText(&b, []byte(value))
	return b.String()
}

func Control(action string) (string, error) {
	target, isSystem, err := unitPath()
	if err != nil {
		return "", err
	}
	switch runtime.GOOS {
	case "linux":
		args := []string{}
		if !isSystem {
			args = append(args, "--user")
		}
		switch action {
		case "start", "stop", "restart", "status":
			args = append(args, action, serviceName)
		case "uninstall":
			_, _ = Control("stop")
			_ = os.Remove(target)
			if isSystem {
				_ = exec.Command("systemctl", "daemon-reload").Run()
			} else {
				_ = exec.Command("systemctl", "--user", "daemon-reload").Run()
			}
			return "uninstalled", nil
		default:
			return "", fmt.Errorf("unknown-service-action:%s", action)
		}
		out, err := exec.Command("systemctl", args...).CombinedOutput()
		text := strings.TrimSpace(string(out))
		if err != nil && action != "status" {
			return text, fmt.Errorf("%s: %w", text, err)
		}
		return text, nil
	case "windows":
		switch action {
		case "start":
			out, err := exec.Command("schtasks", "/Run", "/TN", windowsTaskName).CombinedOutput()
			return strings.TrimSpace(string(out)), err
		case "stop":
			out, err := exec.Command("schtasks", "/End", "/TN", windowsTaskName).CombinedOutput()
			text := strings.TrimSpace(string(out))
			if err != nil && (strings.Contains(strings.ToLower(text), "not running") || strings.Contains(strings.ToLower(text), "cannot find")) {
				return "stopped", nil
			}
			return text, err
		case "restart":
			_, _ = Control("stop")
			return Control("start")
		case "status":
			out, err := exec.Command("schtasks", "/Query", "/TN", windowsTaskName, "/FO", "LIST", "/V").CombinedOutput()
			if err != nil {
				return "stopped", nil
			}
			return strings.TrimSpace(string(out)), nil
		case "uninstall":
			_, _ = Control("stop")
			out, err := exec.Command("schtasks", "/Delete", "/F", "/TN", windowsTaskName).CombinedOutput()
			if err != nil && !strings.Contains(strings.ToLower(string(out)), "cannot find") {
				return strings.TrimSpace(string(out)), err
			}
			_ = os.Remove(target)
			return "uninstalled", nil
		default:
			return "", fmt.Errorf("unknown-service-action:%s", action)
		}
	case "darwin":
		domain := "gui/" + strconv.Itoa(os.Getuid())
		label := domain + "/com.myshell.agent"
		switch action {
		case "start":
			// kickstart is idempotent for an already-loaded LaunchAgent.
			if out, err := exec.Command("launchctl", "kickstart", "-k", label).CombinedOutput(); err == nil {
				return strings.TrimSpace(string(out)), nil
			}
			if out, err := exec.Command("launchctl", "bootstrap", domain, target).CombinedOutput(); err != nil {
				return strings.TrimSpace(string(out)), fmt.Errorf("launchctl-bootstrap-failed: %w", err)
			}
			out, err := exec.Command("launchctl", "kickstart", "-k", label).CombinedOutput()
			return strings.TrimSpace(string(out)), err
		case "stop":
			out, err := exec.Command("launchctl", "bootout", domain, target).CombinedOutput()
			if err != nil && strings.Contains(strings.ToLower(string(out)), "could not find") { return "stopped", nil }
			return strings.TrimSpace(string(out)), err
		case "restart":
			_, _ = Control("stop")
			return Control("start")
		case "status":
			out, err := exec.Command("launchctl", "list", label).CombinedOutput()
			if err != nil { return "stopped", nil }
			return strings.TrimSpace(string(out)), nil
		case "uninstall":
			_, _ = Control("stop")
			_ = os.Remove(target)
			_, _ = exec.Command("launchctl", "disable", label).CombinedOutput()
			return "uninstalled", nil
		default:
			return "", fmt.Errorf("unknown-service-action:%s", action)
		}
	default:
		return "", fmt.Errorf("unsupported-service-os:%s", runtime.GOOS)
	}
}


// RestartIfInstalled restarts the background agent after credentials are rotated.
// It is a no-op when the agent is running only in the foreground or no service
// has been installed yet.
func RestartIfInstalled() (bool, error) {
	target, _, err := unitPath()
	if err != nil {
		return false, err
	}
	return restartIfInstalled(target, func(path string) error {
		_, err := os.Stat(path)
		return err
	}, func() error {
		_, err := Control("restart")
		return err
	})
}

func restartIfInstalled(target string, stat func(string) error, restart func() error) (bool, error) {
	err := stat(target)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if err := restart(); err != nil {
		return true, err
	}
	return true, nil
}
