package relay

import (
	"testing"
	"encoding/json"
	"time"

	"myshell/agent-go/internal/runtime"
	"myshell/agent-go/internal/config"
)

func TestIsValidExecuteEnvelopeEnforcesMinimumRisk(t *testing.T) {
	now := time.Now()
	base := ExecuteEnvelope{
		RequestID: "req_123e4567-e89b-12d3-a456-426614174000",
		DeviceID: "device-1",
		ExpiresAt: now.Add(time.Minute).Format(time.RFC3339),
		Payload: runtime.ExecutionInput{ToolName: "files.delete", ToolGroup: "files", Risk: "read"},
	}
	if IsValidExecuteEnvelope(base, "device-1", now) {
		t.Fatal("files.delete must not be accepted with read risk")
	}
	base.Payload.Risk = "write"
	if IsValidExecuteEnvelope(base, "device-1", now) {
		t.Fatal("files.delete must not be accepted with write risk")
	}
	base.Payload.Risk = "destructive"
	if !IsValidExecuteEnvelope(base, "device-1", now) {
		t.Fatal("files.delete should be accepted with destructive risk")
	}
}

func TestIsValidExecuteEnvelopeAllowsElevatedRisk(t *testing.T) {
	now := time.Now()
	env := ExecuteEnvelope{
		RequestID: "req_123e4567-e89b-12d3-a456-426614174000",
		DeviceID: "device-1",
		ExpiresAt: now.Add(time.Minute).Format(time.RFC3339),
		Payload: runtime.ExecutionInput{ToolName: "files.read", ToolGroup: "files", Risk: "privileged"},
	}
	if !IsValidExecuteEnvelope(env, "device-1", now) {
		t.Fatal("a more restrictive risk classification should remain valid")
	}
}

func TestMinimumRiskForProxyMethods(t *testing.T) {
	cases := []struct {
		method string
		want   string
	}{
		{"GET", "read"},
		{"HEAD", "read"},
		{"OPTIONS", "read"},
		{"POST", "write"},
		{"PUT", "write"},
		{"PATCH", "write"},
		{"DELETE", "destructive"},
		{"TRACE", "privileged"},
	}
	for _, tc := range cases {
		payload, _ := json.Marshal(map[string]string{"method": tc.method})
		got := minimumRiskForTool(runtime.ExecutionInput{ToolName: "proxy.http_request", Content: string(payload)})
		if got != tc.want {
			t.Errorf("minimumRiskForTool(%s) = %s, want %s", tc.method, got, tc.want)
		}
	}
}

func TestMinimumRiskForSystemUpdatesIsRead(t *testing.T) {
	if got := minimumRiskForTool(runtime.ExecutionInput{ToolName: "system.updates"}); got != "read" {
		t.Fatalf("system.updates risk = %s, want read", got)
	}
}

func TestInternalApprovalIsRestrictedToTunnelLifecycle(t *testing.T) {
	client := NewClient(config.Credentials{DeviceID: "device-1"}, func() config.DevicePolicy {
		return config.DefaultPolicy()
	})
	base := ExecuteEnvelope{
		RequestID: "req_123e4567-e89b-12d3-a456-426614174000",
		DeviceID: "device-1",
		ExpiresAt: time.Now().Add(time.Minute).Format(time.RFC3339),
		Payload: runtime.ExecutionInput{ToolName: "tunnel.open", ToolGroup: "tunnels", Risk: "write", Source: "internal", ApprovalGranted: true},
	}
	if !client.approvalGranted(base) {
		t.Fatal("trusted internal tunnel.open should accept gateway approval")
	}
	base.Payload.ToolName = "tunnel.close"
	if !client.approvalGranted(base) {
		t.Fatal("trusted internal tunnel.close should accept gateway approval")
	}
	base.Payload.ToolName = "command.exec"
	if client.approvalGranted(base) {
		t.Fatal("internal approval must not bypass approval for command.exec")
	}
	base.Payload.ToolName = "tunnel.open"
	base.Payload.Source = "mcp"
	if client.approvalGranted(base) {
		t.Fatal("user-originated tunnel.open must not inherit internal approval")
	}
}
