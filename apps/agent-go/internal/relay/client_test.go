package relay

import (
	"testing"
	"time"

	"myshell/agent-go/internal/runtime"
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
