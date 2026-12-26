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

func TestSQLitePoolingIndexesStatsAndConcurrentAccess(t *testing.T) {
	dir := t.TempDir()
	store, err := Open(dir)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	defer store.Close()

	if store.UpsertSchedule(Schedule{ID: "bad id!", Name: "Bad", Kind: "toolchain", IntervalMinutes: 10}) == nil {
		t.Fatal("expected invalid schedule id to be rejected")
	}
	if store.UpsertSchedule(Schedule{ID: "bad-kind", Name: "Bad", Kind: "arbitrary", IntervalMinutes: 10}) == nil {
		t.Fatal("expected unknown schedule kind to be rejected")
	}
	if err := store.UpsertSchedule(Schedule{ID: "agent-health-check", Name: "Agent Health", Kind: "agent_health", IntervalMinutes: 30, Enabled: true}); err != nil {
		t.Fatalf("UpsertSchedule failed: %v", err)
	}

	// Verify schema v3 composite indexes exist.
	for _, idx := range []string{
		"idx_task_runs_status_finished",
		"idx_task_runs_kind_finished",
		"idx_task_runs_schedule_status_finished",
		"idx_audit_logs_component_id",
		"idx_audit_logs_action_decision_id",
		"idx_audit_logs_timestamp",
		"idx_schedules_enabled_next_run",
	} {
		var name string
		if err := store.reader.QueryRow(`SELECT name FROM sqlite_master WHERE type='index' AND name=?`, idx).Scan(&name); err != nil {
			t.Fatalf("expected index %s to exist, got %v", idx, err)
		}
	}

	// Verify query planner uses the composite index for filtered task run logs.
	var explain string
	rows, err := store.reader.Query(`EXPLAIN QUERY PLAN SELECT id FROM task_runs WHERE schedule_id = 'agent-health-check' AND status = 'warn' ORDER BY finished_at DESC LIMIT 10`)
	if err != nil {
		t.Fatalf("EXPLAIN QUERY PLAN failed: %v", err)
	}
	for rows.Next() {
		var id, parent, notused int
		var detail string
		if err := rows.Scan(&id, &parent, &notused, &detail); err == nil {
			explain += detail + " "
		}
	}
	_ = rows.Close()
	if !strings.Contains(explain, "idx_task_runs_schedule_status_finished") {
		t.Fatalf("expected planner to use idx_task_runs_schedule_status_finished, got: %s", explain)
	}

	// Concurrent writes + pooled reads should complete without busy errors.
	done := make(chan error, 8)
	for w := 0; w < 2; w++ {
		go func(worker int) {
			for i := 0; i < 15; i++ {
				status := "ok"
				if i%3 == 0 {
					status = "warn"
				}
				if err := store.RecordTaskRun(TaskRun{
					ID:           strings.ReplaceAll(strings.Repeat("x", 0), "", "") + "run_" + string(rune('a'+worker)) + "_" + string(rune('0'+i)),
					ScheduleID:   "agent-health-check",
					ScheduleName: "Agent Health",
					Kind:         "agent_health",
					Status:       status,
					Summary:      "check ok",
					DurationMs:   12,
					StartedAt:    "2026-12-26T10:00:00Z",
					FinishedAt:   "2026-12-26T10:00:01Z",
				}); err != nil {
					done <- err
					return
				}
			}
			done <- nil
		}(w)
	}
	for r := 0; r < 6; r++ {
		go func() {
			for i := 0; i < 20; i++ {
				_ = store.ListTaskRunsFiltered(TaskRunQuery{ScheduleID: "agent-health-check", Status: "warn", Limit: 10})
				_ = store.Stats()
			}
			done <- nil
		}()
	}
	for i := 0; i < 8; i++ {
		if err := <-done; err != nil {
			t.Fatalf("concurrent sqlite worker failed: %v", err)
		}
	}

	stats := store.Stats()
	if stats.SchemaVersion != CurrentSchemaVersion || stats.JournalMode != "wal" {
		t.Fatalf("unexpected store stats: %+v", stats)
	}
	if stats.TaskRunsTotal != 30 || stats.TaskRunsWarn == 0 || stats.TaskRunsOK == 0 {
		t.Fatalf("unexpected task run counts: %+v", stats)
	}
	if warns := store.ListTaskRunsFiltered(TaskRunQuery{Status: "warn", Limit: 50}); len(warns) != stats.TaskRunsWarn {
		t.Fatalf("filtered warn count = %d, stats.TaskRunsWarn = %d", len(warns), stats.TaskRunsWarn)
	}
}
