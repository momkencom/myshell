package service

import "testing"

func TestXMLEscapeProtectsLaunchAgentProgramArguments(t *testing.T) {
	got := xmlEscape(`/Users/example/MyShell & Tools/myshell-agent`)
	if got != `/Users/example/MyShell &amp; Tools/myshell-agent` {
		t.Fatalf("xmlEscape = %q", got)
	}
}
