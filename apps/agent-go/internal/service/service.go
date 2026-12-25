package service

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

const serviceName = "myshell-agent"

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
	default:
		return "", false, fmt.Errorf("unsupported-service-os:%s", runtime.GOOS)
	}
}

func Install() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	target, isSystem, err := unitPath()
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return "", err
	}

	switch runtime.GOOS {
	case "linux":
		wantedBy := "default.target"
		if isSystem {
			wantedBy = "multi-user.target"
		}
		unit := fmt.Sprintf(`[Unit]
Description=MyShell Go Connector Agent
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=%s run
Restart=always
RestartSec=5
NoNewPrivileges=true

[Install]
WantedBy=%s
`, exe, wantedBy)
		if err := os.WriteFile(target, []byte(unit), 0o644); err != nil {
			return "", err
		}
		if isSystem {
			_ = exec.Command("systemctl", "daemon-reload").Run()
			_ = exec.Command("systemctl", "enable", serviceName).Run()
		} else {
			_ = exec.Command("systemctl", "--user", "daemon-reload").Run()
			_ = exec.Command("systemctl", "--user", "enable", serviceName).Run()
		}
		return target, nil
	case "darwin":
		plist := fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.myshell.agent</string>
  <key>ProgramArguments</key><array><string>%s</string><string>run</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>
`, exe)
		if err := os.WriteFile(target, []byte(plist), 0o644); err != nil {
			return "", err
		}
		return target, nil
	default:
		return "", fmt.Errorf("unsupported-service-os:%s", runtime.GOOS)
	}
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
	case "darwin":
		switch action {
		case "start":
			out, err := exec.Command("launchctl", "load", "-w", target).CombinedOutput()
			return strings.TrimSpace(string(out)), err
		case "stop":
			out, err := exec.Command("launchctl", "unload", target).CombinedOutput()
			return strings.TrimSpace(string(out)), err
		case "restart":
			_, _ = Control("stop")
			return Control("start")
		case "status":
			out, err := exec.Command("launchctl", "list", "com.myshell.agent").CombinedOutput()
			if err != nil {
				return "stopped", nil
			}
			return strings.TrimSpace(string(out)), nil
		case "uninstall":
			_, _ = Control("stop")
			_ = os.Remove(target)
			return "uninstalled", nil
		default:
			return "", fmt.Errorf("unknown-service-action:%s", action)
		}
	default:
		return "", fmt.Errorf("unsupported-service-os:%s", runtime.GOOS)
	}
}
