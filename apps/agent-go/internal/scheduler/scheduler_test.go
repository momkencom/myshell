package scheduler

import (
	"testing"

	"myshell/agent-go/internal/localdb"
)

func TestSetupDefaultsAndExecuteChecks(t *testing.T) {
	store, err := localdb.Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	runs, err := SetupDefaults(store, true, nil)
	if err != nil {
		t.Fatalf("SetupDefaults failed: %v", err)
	}
	if len(runs) != len(DefaultSchedules()) {
		t.Fatalf("expected %d initial runs, got %d", len(DefaultSchedules()), len(runs))
	}
	logs := store.TailLogs(50, "")
	if len(logs) < len(DefaultSchedules()) {
		t.Fatalf("expected schedule logs recorded, got %d", len(logs))
	}
	if disc := store.GetDiscovery(); disc == nil {
		t.Fatal("expected discovery snapshot persisted by initial discovery schedule")
	}
}
