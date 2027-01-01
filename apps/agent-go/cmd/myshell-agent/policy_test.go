package main

import (
	"testing"

	"myshell/agent-go/internal/config"
)

func TestPolicyAcceptCloudRequiresExplicitLocalConsent(t *testing.T) {
	t.Setenv("MYSHELL_AGENT_HOME", t.TempDir())
	if err := config.SaveCredentials(config.Credentials{DeviceID: "device-1", ServerURL: "https://shell.momken.com", AgentToken: "test-agent-token"}); err != nil {
		t.Fatal(err)
	}
	if err := config.SavePolicy(config.ReadOnlyPolicy()); err != nil {
		t.Fatal(err)
	}
	cloud := config.DevicePolicy{
		Mode: "full", ShellEnabled: true,
		AllowedPaths: []string{"/srv/myshell-ro", "/var/log"},
		BlockedCommands: []string{"shutdown", "reboot", "mkfs", "format"},
		RequireApprovalFor: []string{"destructive"},
	}
	if err := config.SaveCloudPolicy("device-1", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", cloud); err != nil {
		t.Fatal(err)
	}
	if err := cmdPolicy([]string{"accept-cloud"}); err == nil {
		t.Fatal("expected explicit local confirmation to be required")
	}
	local := config.LoadPolicy()
	if local.Mode != "read-only" || local.ShellEnabled {
		t.Fatalf("policy changed without consent: %+v", local)
	}
}

func TestPolicyAcceptCloudCopiesOnlyMatchingDevicePolicy(t *testing.T) {
	t.Setenv("MYSHELL_AGENT_HOME", t.TempDir())
	if err := config.SaveCredentials(config.Credentials{DeviceID: "device-1", ServerURL: "https://shell.momken.com", AgentToken: "test-agent-token"}); err != nil {
		t.Fatal(err)
	}
	cloud := config.DevicePolicy{
		Mode: "full", ShellEnabled: true,
		AllowedPaths: []string{"/srv/myshell-ro", "/var/log"},
		BlockedCommands: []string{"shutdown", "reboot", "mkfs", "format"},
		RequireApprovalFor: []string{"destructive"},
	}
	if err := config.SaveCloudPolicy("device-1", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", cloud); err != nil {
		t.Fatal(err)
	}
	if err := cmdPolicy([]string{"accept-cloud", "--confirm"}); err != nil {
		t.Fatal(err)
	}
	local := config.LoadPolicy()
	if local.Mode != cloud.Mode || local.ShellEnabled != cloud.ShellEnabled {
		t.Fatalf("local policy did not match owner-approved cloud policy: got %+v want %+v", local, cloud)
	}
	if len(local.AllowedPaths) != len(cloud.AllowedPaths) || local.AllowedPaths[0] != cloud.AllowedPaths[0] {
		t.Fatalf("local paths do not match approved cloud policy: got %#v want %#v", local.AllowedPaths, cloud.AllowedPaths)
	}
}

func TestPolicyAcceptCloudRejectsPolicyForAnotherDevice(t *testing.T) {
	t.Setenv("MYSHELL_AGENT_HOME", t.TempDir())
	if err := config.SaveCredentials(config.Credentials{DeviceID: "device-1", ServerURL: "https://shell.momken.com", AgentToken: "test-agent-token"}); err != nil {
		t.Fatal(err)
	}
	if err := config.SaveCloudPolicy("device-2", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", config.FullAccessPolicy(nil)); err != nil {
		t.Fatal(err)
	}
	if err := cmdPolicy([]string{"accept-cloud", "--confirm"}); err == nil {
		t.Fatal("expected policy for another device to be rejected")
	}
}
