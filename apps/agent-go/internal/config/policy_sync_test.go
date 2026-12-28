package config

import (
	"os"
	"path/filepath"
	"testing"
	"strings"
)

func TestMergePolicyNeverExceedsLocalCeiling(t *testing.T) {
	local := DevicePolicy{
		Mode: "read-only",
		ShellEnabled: false,
		AllowedPaths: []string{"/srv/myshell-ro", "/var/log"},
		BlockedCommands: []string{"rm", "shutdown"},
		RequireApprovalFor: []string{"write", "destructive", "privileged"},
	}
	cloud := DevicePolicy{
		Mode: "full",
		ShellEnabled: true,
		AllowedPaths: []string{"/", "/etc"},
		BlockedCommands: []string{"reboot"},
		RequireApprovalFor: []string{"destructive"},
	}
	got := MergePolicy(local, cloud)
	if got.Mode != "read-only" || got.ShellEnabled {
		t.Fatalf("cloud policy exceeded local mode/shell ceiling: %+v", got)
	}
	if len(got.AllowedPaths) != 2 || got.AllowedPaths[0] != "/srv/myshell-ro" || got.AllowedPaths[1] != "/var/log" {
		t.Fatalf("cloud policy expanded local paths: %#v", got.AllowedPaths)
	}
	if len(got.BlockedCommands) != 3 || len(got.RequireApprovalFor) != 3 {
		t.Fatalf("restrictive lists were not unioned: %+v", got)
	}
}

func TestMergePolicyIntersectsNestedPaths(t *testing.T) {
	local := DevicePolicy{Mode: "full", ShellEnabled: true, AllowedPaths: []string{"/srv/data"}}
	cloud := DevicePolicy{Mode: "workspace", ShellEnabled: true, AllowedPaths: []string{"/srv/data/private"}}
	got := MergePolicy(local, cloud)
	if got.Mode != "workspace" || !got.ShellEnabled {
		t.Fatalf("expected cloud's more restrictive mode: %+v", got)
	}
	if len(got.AllowedPaths) != 1 || got.AllowedPaths[0] != "/srv/data/private" {
		t.Fatalf("expected narrower path intersection, got %#v", got.AllowedPaths)
	}
}

func TestMergePolicyDisjointPathsFailClosed(t *testing.T) {
	got := MergePolicy(
		DevicePolicy{Mode: "full", ShellEnabled: true, AllowedPaths: []string{"/srv/allowed"}},
		DevicePolicy{Mode: "full", ShellEnabled: true, AllowedPaths: []string{"/etc"}},
	)
	if len(got.AllowedPaths) != 0 {
		t.Fatalf("disjoint path sets must produce no allowed paths: %#v", got.AllowedPaths)
	}
}

func TestCloudPolicyIsDeviceBoundAndAtomic(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("MYSHELL_AGENT_HOME", dir)
	policy := DevicePolicy{
		Mode: "full", ShellEnabled: true,
		AllowedPaths: []string{"/srv/data"},
		BlockedCommands: []string{"rm"},
		RequireApprovalFor: []string{"destructive"},
	}
	if err := SaveCloudPolicy("device-1", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", policy); err != nil {
		t.Fatal(err)
	}
	if _, ok := LoadCloudPolicy("device-2"); ok {
		t.Fatal("cloud policy for another device must not load")
	}
	saved, ok := LoadCloudPolicy("device-1")
	if !ok || saved.Policy.Mode != "full" {
		t.Fatalf("expected persisted cloud policy, got %+v (ok=%v)", saved, ok)
	}
	if _, err := os.Stat(filepath.Join(dir, "cloud-policy.json")); err != nil {
		t.Fatal(err)
	}
}

func TestSaveCloudPolicyRejectsInvalidRevisionAndMode(t *testing.T) {
	t.Setenv("MYSHELL_AGENT_HOME", t.TempDir())
	policy := DefaultPolicy()
	if err := SaveCloudPolicy("device-1", "not-a-revision", policy); err == nil {
		t.Fatal("expected malformed revision to be rejected")
	}
	policy.Mode = "unrestricted"
	if err := SaveCloudPolicy("device-1", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", policy); err == nil {
		t.Fatal("expected unknown mode to be rejected")
	}
}

func TestMergePolicyRejectsTraversalPaths(t *testing.T) {
	got := MergePolicy(
		DevicePolicy{Mode: "full", ShellEnabled: true, AllowedPaths: []string{"/srv/myshell-ro/../etc"}},
		DevicePolicy{Mode: "full", ShellEnabled: true, AllowedPaths: []string{"/srv/myshell-ro/../etc/passwd"}},
	)
	if len(got.AllowedPaths) != 0 {
		t.Fatalf("path traversal must not survive policy intersection: %#v", got.AllowedPaths)
	}
}

func TestMergePolicyAcceptsRestrictedCloudMode(t *testing.T) {
	got := MergePolicy(
		DevicePolicy{Mode: "full", ShellEnabled: true, AllowedPaths: []string{"/srv/data"}},
		DevicePolicy{Mode: "restricted", ShellEnabled: true, AllowedPaths: []string{"/srv/data"}},
	)
	if got.Mode != "restricted" || !got.ShellEnabled {
		t.Fatalf("expected restricted cloud policy to be applied below full local ceiling: %+v", got)
	}
}

func TestSaveCloudPolicyRejectsFullModeWithShellDisabled(t *testing.T) {
	t.Setenv("MYSHELL_AGENT_HOME", t.TempDir())
	err := SaveCloudPolicy("device-1", strings.Repeat("a", 64), DevicePolicy{
		Mode: "full", ShellEnabled: false,
		AllowedPaths: []string{"/"},
	})
	if err == nil || err.Error() != "invalid-cloud-policy-shell-state" {
		t.Fatalf("expected contradictory full policy to be rejected, got %v", err)
	}
	if _, ok := LoadCloudPolicy("device-1"); ok {
		t.Fatal("invalid full policy must not be persisted")
	}
}
