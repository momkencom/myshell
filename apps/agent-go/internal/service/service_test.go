package service

import (
	"errors"
	"os"
	"strings"
	"testing"
)

func TestXMLEscapeProtectsLaunchAgentProgramArguments(t *testing.T) {
	got := xmlEscape(`/Users/example/MyShell & Tools/myshell-agent`)
	if got != `/Users/example/MyShell &amp; Tools/myshell-agent` {
		t.Fatalf("xmlEscape = %q", got)
	}
}

func TestBuildWindowsAgentScriptQuotesConfigAndExecutablePaths(t *testing.T) {
	script := buildWindowsAgentScript(`C:\Users\O'Brien\AppData\Roaming\myshell-agent`, `C:\Program Files\MyShell\myshell-agent.exe`)
	if !strings.Contains(script, `$env:MYSHELL_AGENT_HOME = 'C:\Users\O''Brien\AppData\Roaming\myshell-agent'`) {
		t.Fatalf("config path was not safely quoted: %q", script)
	}
	if !strings.Contains(script, `& 'C:\Program Files\MyShell\myshell-agent.exe' run`) {
		t.Fatalf("executable path was not safely quoted: %q", script)
	}
}

func TestBuildWindowsTaskCreateArgsUsesLogonTask(t *testing.T) {
	args := buildWindowsTaskCreateArgs(`C:\Users\example\AppData\Roaming\myshell-agent\service.ps1`)
	want := []string{"/Create", "/F", "/SC", "ONLOGON", "/TN", windowsTaskName}
	if len(args) != len(want)+2 {
		t.Fatalf("task args length = %d, want %d: %#v", len(args), len(want)+2, args)
	}
	for i := range want {
		if args[i] != want[i] {
			t.Fatalf("task args[%d] = %q, want %q", i, args[i], want[i])
		}
	}
	if args[len(args)-2] != "/TR" || !strings.Contains(args[len(args)-1], `-File "C:\Users\example\AppData\Roaming\myshell-agent\service.ps1"`) {
		t.Fatalf("task action does not point at the wrapper: %#v", args)
	}
}

func TestRestartIfInstalledSkipsMissingService(t *testing.T) {
	restarted := false
	installed, err := restartIfInstalled("/missing/service", func(string) error {
		return os.ErrNotExist
	}, func() error {
		restarted = true
		return nil
	})
	if err != nil || installed || restarted {
		t.Fatalf("missing service result: installed=%v restarted=%v err=%v", installed, restarted, err)
	}
}

func TestRestartIfInstalledRestartsExistingService(t *testing.T) {
	restarted := false
	installed, err := restartIfInstalled("/etc/systemd/system/myshell-agent.service", func(string) error {
		return nil
	}, func() error {
		restarted = true
		return nil
	})
	if err != nil || !installed || !restarted {
		t.Fatalf("existing service result: installed=%v restarted=%v err=%v", installed, restarted, err)
	}
}

func TestRestartIfInstalledPropagatesErrors(t *testing.T) {
	wantErr := errors.New("restart failed")
	installed, err := restartIfInstalled("/etc/systemd/system/myshell-agent.service", func(string) error {
		return nil
	}, func() error { return wantErr })
	if !installed || !errors.Is(err, wantErr) {
		t.Fatalf("restart failure result: installed=%v err=%v", installed, err)
	}
}
