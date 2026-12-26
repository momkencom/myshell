package service

import (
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
