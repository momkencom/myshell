package localdb

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSQLiteStorePersistenceAuditLogsAndLegacyMigration(t *testing.T) {
	dir := t.TempDir()
	store, err := Open(dir)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	if err := store.SeedDefaultSchedules([]Schedule{
		{ID: "toolchain-check", Name: "Core toolchain", Kind: "toolchain", IntervalMinutes: 60, Enabled: true},
	}); err != nil {
		t.Fatalf("SeedDefaultSchedules failed: %v", err)
	}
	if got := store.ListSchedules(); len(got) != 1 {
		t.Fatalf("expected 1 schedule, got %d", len(got))
	}
	if err := store.RecordTaskRun(TaskRun{
		ID:           "r1",
		ScheduleID:   "toolchain-check",
		ScheduleName: "Core toolchain",
		Kind:         "toolchain",
		Status:       "ok",
		Summary:      "5/6 found",
		DurationMs:   42,
		Findings:     []Finding{{Label: "go", Status: "ok", Detail: "/usr/local/bin/go"}},
		StartedAt:    "2026-12-25T10:00:00Z",
		FinishedAt:   "2026-12-25T10:00:01Z",
	}); err != nil {
		t.Fatalf("RecordTaskRun failed: %v", err)
	}
	if err := store.SaveDiscovery(DiscoverySnapshot{
		ScannedAt: "2026-12-25T10:00:00Z",
		Assets:    []DiscoveredAsset{{AssetKey: "k1", Kind: "cli", Name: "git", SourcePath: "/usr/bin/git", SourceLabel: "PATH"}},
	}); err != nil {
		t.Fatalf("SaveDiscovery failed: %v", err)
	}
	if err := store.AppendLog("info", "test", "hello world"); err != nil {
		t.Fatalf("AppendLog failed: %v", err)
	}
	if err := store.AppendAudit(LogEntry{
		Level:     "warn",
		Component: "scheduler",
		Actor:     "agent-go",
		Action:    "disk.check",
		Decision:  "warn",
		Message:   "disk high",
	}); err != nil {
		t.Fatalf("AppendAudit failed: %v", err)
	}
	if err := store.Close(); err != nil {
		t.Fatalf("Close failed: %v", err)
	}

	reloaded, err := Open(dir)
	if err != nil {
		t.Fatalf("reopen failed: %v", err)
	}
	defer reloaded.Close()

	if runs := reloaded.ListTaskRuns(10, ""); len(runs) != 1 || runs[0].ID != "r1" || len(runs[0].Findings) != 1 {
		t.Fatalf("unexpected reloaded runs: %+v", runs)
	}
	if disc := reloaded.GetDiscovery(); disc == nil || len(disc.Assets) != 1 {
		t.Fatalf("unexpected reloaded discovery: %+v", disc)
	}
	if warns := reloaded.TailLogs(10, "warn"); len(warns) != 1 || !strings.Contains(warns[0].Message, "disk high") || warns[0].Action != "disk.check" {
		t.Fatalf("unexpected warn audit logs: %+v", warns)
	}

	info, err := os.Stat(filepath.Join(dir, "myshell-agent.db"))
	if err != nil {
		t.Fatalf("stat myshell-agent.db failed: %v", err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("expected myshell-agent.db mode 0600, got %o", info.Mode().Perm())
	}
}
