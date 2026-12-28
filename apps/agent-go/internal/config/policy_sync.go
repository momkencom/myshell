package config

import (
	"encoding/json"
	"errors"
	"os"
	"path"
	"path/filepath"
	"strings"
)

type CloudPolicy struct {
	DeviceID string       `json:"deviceId"`
	Revision string       `json:"revision"`
	Policy   DevicePolicy `json:"policy"`
}

func SaveCloudPolicy(deviceID, revision string, policy DevicePolicy) error {
	if err := ValidateDeviceID(deviceID); err != nil {
		return err
	}
	if len(revision) != 64 {
		return errors.New("invalid-policy-revision")
	}
	for _, ch := range revision {
		if !(ch >= '0' && ch <= '9') && !(ch >= 'a' && ch <= 'f') {
			return errors.New("invalid-policy-revision")
		}
	}
	if !allowedPolicyModes[policy.Mode] {
		return errors.New("invalid-cloud-policy-mode")
	}
	// A full policy that disables the shell is internally contradictory: the
	// full mode is the explicit execution-capable policy tier. Reject it before
	// persistence so invalid cloud state is never acknowledged as applied.
	if policy.Mode == "full" && !policy.ShellEnabled {
		return errors.New("invalid-cloud-policy-shell-state")
	}
	if len(policy.AllowedPaths) > 256 || len(policy.BlockedCommands) > 512 ||
		len(policy.AllowedCommands) > 512 || len(policy.RequireApprovalFor) > 64 {
		return errors.New("cloud-policy-list-limit-exceeded")
	}
	for _, values := range [][]string{policy.AllowedPaths, policy.BlockedCommands, policy.AllowedCommands, policy.RequireApprovalFor} {
		for _, value := range values {
			if strings.TrimSpace(value) == "" || len(value) > 4096 || HasControlChars(value) {
				return errors.New("invalid-cloud-policy-entry")
			}
		}
	}
	dir, err := EnsureConfigDir()
	if err != nil {
		return err
	}
	data, err := json.MarshalIndent(CloudPolicy{DeviceID: deviceID, Revision: revision, Policy: policy}, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(filepath.Join(dir, "cloud-policy.json"), data, 0o600)
}

func LoadCloudPolicy(deviceID string) (CloudPolicy, bool) {
	dir, err := ConfigDir()
	if err != nil {
		return CloudPolicy{}, false
	}
	raw, err := os.ReadFile(filepath.Join(dir, "cloud-policy.json"))
	if err != nil {
		return CloudPolicy{}, false
	}
	var saved CloudPolicy
	if json.Unmarshal(raw, &saved) != nil || saved.DeviceID != deviceID ||
		ValidateDeviceID(saved.DeviceID) != nil || len(saved.Revision) != 64 ||
		!allowedPolicyModes[saved.Policy.Mode] {
		return CloudPolicy{}, false
	}
	return saved, true
}

func LoadEffectivePolicy(deviceID string) DevicePolicy {
	local := LoadPolicy()
	cloud, ok := LoadCloudPolicy(deviceID)
	if !ok {
		return local
	}
	return MergePolicy(local, cloud.Policy)
}

// MergePolicy treats local policy as a hard ceiling: cloud settings can only
// narrow permissions, never expand them.
func MergePolicy(local, cloud DevicePolicy) DevicePolicy {
	rank := map[string]int{"read-only": 0, "workspace": 1, "restricted": 1, "full": 2}
	localMode, lok := rank[local.Mode]
	cloudMode, cok := rank[cloud.Mode]
	if !lok {
		localMode = 0
		local.Mode = "read-only"
	}
	if !cok {
		cloudMode = 0
		cloud.Mode = "read-only"
	}
	mode := local.Mode
	if cloudMode < localMode {
		mode = cloud.Mode
	}

	paths := make([]string, 0)
	seenPaths := map[string]bool{}
	for _, lp := range local.AllowedPaths {
		for _, cp := range cloud.AllowedPaths {
			if narrower, ok := intersectPolicyPath(lp, cp); ok && !seenPaths[narrower] {
				paths = append(paths, narrower)
				seenPaths[narrower] = true
			}
		}
	}
	blocked := uniquePolicyValues(local.BlockedCommands, cloud.BlockedCommands)
	approvals := uniquePolicyValues(local.RequireApprovalFor, cloud.RequireApprovalFor)
	var commands []string
	switch {
	case local.AllowedCommands != nil && cloud.AllowedCommands != nil:
		cloudSet := map[string]bool{}
		for _, command := range cloud.AllowedCommands {
			cloudSet[strings.ToLower(strings.TrimSpace(command))] = true
		}
		for _, command := range local.AllowedCommands {
			value := strings.ToLower(strings.TrimSpace(command))
			if value != "" && cloudSet[value] {
				commands = append(commands, value)
			}
		}
	case local.AllowedCommands != nil:
		commands = append(commands, local.AllowedCommands...)
	case cloud.AllowedCommands != nil:
		commands = append(commands, cloud.AllowedCommands...)
	}
	result := DevicePolicy{
		Mode: mode,
		ShellEnabled: local.ShellEnabled && cloud.ShellEnabled && mode != "read-only",
		AllowedPaths: paths,
		BlockedCommands: blocked,
		RequireApprovalFor: approvals,
	}
	if local.AllowedCommands != nil || cloud.AllowedCommands != nil {
		result.AllowedCommands = commands
	}
	return result
}

func intersectPolicyPath(a, b string) (string, bool) {
	normalize := func(value string) string {
		value = strings.TrimSpace(strings.ReplaceAll(value, "\\", "/"))
		lower := strings.ToLower(value)
		if lower == "*" || lower == "all" || lower == "root" {
			return "/"
		}
		if value == "" || HasControlChars(value) {
			return ""
		}
		for _, segment := range strings.Split(value, "/") {
			if segment == ".." {
				return ""
			}
		}
		isUnixAbsolute := strings.HasPrefix(value, "/")
		isWindowsAbsolute := len(value) >= 3 &&
			((value[0] >= 'a' && value[0] <= 'z') || (value[0] >= 'A' && value[0] <= 'Z')) &&
			value[1] == ':' && value[2] == '/'
		if !isUnixAbsolute && !isWindowsAbsolute {
			return ""
		}
		cleaned := path.Clean(value)
		if cleaned == "." || cleaned == "" {
			return ""
		}
		return cleaned
	}
	a, b = normalize(a), normalize(b)
	if a == "" || b == "" {
		return "", false
	}
	compareA, compareB := a, b
	if strings.Contains(a, ":") || strings.Contains(b, ":") {
		compareA, compareB = strings.ToLower(a), strings.ToLower(b)
	}
	contains := func(parent, child string) bool {
		if parent == "/" {
			return strings.HasPrefix(child, "/")
		}
		return child == parent || strings.HasPrefix(child, strings.TrimSuffix(parent, "/")+"/")
	}
	if contains(compareA, compareB) {
		return b, true
	}
	if contains(compareB, compareA) {
		return a, true
	}
	return "", false
}

func uniquePolicyValues(groups ...[]string) []string {
	seen := map[string]bool{}
	out := make([]string, 0)
	for _, group := range groups {
		for _, value := range group {
			value = strings.TrimSpace(value)
			key := strings.ToLower(value)
			if value != "" && !seen[key] {
				seen[key] = true
				out = append(out, value)
			}
		}
	}
	return out
}
