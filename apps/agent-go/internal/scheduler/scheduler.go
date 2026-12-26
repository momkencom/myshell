package scheduler

import (
	"context"
	"fmt"
	"os/exec"
	"time"

	"myshell/agent-go/internal/config"
	"myshell/agent-go/internal/discovery"
	"myshell/agent-go/internal/localdb"
	"myshell/agent-go/internal/metrics"
)

func DefaultSchedules() []localdb.Schedule {
	return []localdb.Schedule{
		{
			ID:              "toolchain-check",
			Name:            "Core toolchain check",
			Kind:            "toolchain",
			IntervalMinutes: 360,
			Enabled:         true,
		},
		{
			ID:              "mcp-config-check",
			Name:            "Local MCP config validation",
			Kind:            "mcp_configs",
			IntervalMinutes: 120,
			Enabled:         true,
		},
		{
			ID:              "disk-health-check",
			Name:            "Disk headroom check",
			Kind:            "disk",
			IntervalMinutes: 60,
			Enabled:         true,
		},
		{
			ID:              "agent-health-check",
			Name:            "Agent health & key check",
			Kind:            "agent_health",
			IntervalMinutes: 30,
			Enabled:         true,
		},
		{
			ID:              "ecosystem-discovery",
			Name:            "Local MCP, skills & CLI discovery",
			Kind:            "discovery",
			IntervalMinutes: 180,
			Enabled:         true,
		},
	}
}

// SetupDefaults seeds the default post-pairing schedules and optionally runs an initial pass.
func SetupDefaults(store *localdb.Store, runNow bool, syncCreds *config.Credentials) ([]localdb.TaskRun, error) {
	if err := store.SeedDefaultSchedules(DefaultSchedules()); err != nil {
		return nil, err
	}
	_ = store.AppendLog("info", "scheduler", "Default post-pairing health & discovery schedules configured")
	if !runNow {
		return nil, nil
	}
	var runs []localdb.TaskRun
	for _, sc := range DefaultSchedules() {
		run := ExecuteSchedule(sc, store, syncCreds)
		runs = append(runs, run)
	}
	return runs, nil
}

func ExecuteSchedule(sc localdb.Schedule, store *localdb.Store, syncCreds *config.Credentials) localdb.TaskRun {
	started := time.Now().UTC()
	var findings []localdb.Finding
	status := "ok"
	summary := ""

	switch sc.Kind {
	case "toolchain":
		required := []string{"git", "curl", "node", "python3", "go", "docker"}
		foundCount := 0
		for _, bin := range required {
			path, err := exec.LookPath(bin)
			if err == nil {
				foundCount++
				findings = append(findings, localdb.Finding{Label: bin, Status: "ok", Detail: path})
			} else {
				findings = append(findings, localdb.Finding{Label: bin, Status: "warn", Detail: "not installed"})
				if status == "ok" {
					status = "warn"
				}
			}
		}
		summary = fmt.Sprintf("%d/%d core toolchain binaries present", foundCount, len(required))

	case "mcp_configs":
		snap := discovery.Scan("")
		mcpCount := 0
		for _, a := range snap.Assets {
			if a.Kind == "mcp_http" || a.Kind == "mcp_stdio" {
				mcpCount++
				findings = append(findings, localdb.Finding{
					Label:  a.Name,
					Status: "ok",
					Detail: fmt.Sprintf("%s (%s)", a.Transport, a.SourceLabel),
				})
			}
		}
		for _, w := range snap.Warnings {
			status = "warn"
			findings = append(findings, localdb.Finding{Label: "config", Status: "warn", Detail: w})
		}
		summary = fmt.Sprintf("%d local MCP server configs detected (%d warnings)", mcpCount, len(snap.Warnings))

	case "disk":
		snap := metrics.Collect()
		pct := snap.DiskPercent
		st := "ok"
		if pct >= 92 {
			st = "fail"
		} else if pct >= 80 {
			st = "warn"
		}
		status = st
		findings = append(findings, localdb.Finding{
			Label:  "root-disk",
			Status: st,
			Detail: fmt.Sprintf("%.1f%% used (%.1f / %.1f GB)", pct, snap.DiskUsedGB, snap.DiskTotalGB),
		})
		summary = fmt.Sprintf("Disk usage at %.1f%%", pct)

	case "agent_health":
		snap := metrics.Collect()
		findings = append(findings, localdb.Finding{
			Label:  "cpu-ram",
			Status: "ok",
			Detail: fmt.Sprintf("CPU %.1f%% (%d cores), RAM %.0f/%.0f MB", snap.CPUPercent, snap.CPUCores, snap.MemoryUsedMB, snap.MemoryTotalMB),
		})
		st := store.Stats()
		findings = append(findings, localdb.Finding{
			Label:  "local-sqlite",
			Status: "ok",
			Detail: fmt.Sprintf("v%d %s · %d runs (%d ok/%d warn/%d fail) · readers=%d", st.SchemaVersion, st.JournalMode, st.TaskRunsTotal, st.TaskRunsOK, st.TaskRunsWarn, st.TaskRunsFail, st.Pool.ReaderOpenConns),
		})
		if id, err := config.LoadIdentity(); err == nil {
			findings = append(findings, localdb.Finding{
				Label:  "ed25519-identity",
				Status: "ok",
				Detail: config.Fingerprint(id.PublicKey),
			})
		} else {
			status = "fail"
			findings = append(findings, localdb.Finding{Label: "ed25519-identity", Status: "fail", Detail: err.Error()})
		}
		if creds, err := config.LoadCredentials(); err == nil {
			findings = append(findings, localdb.Finding{Label: "credentials", Status: "ok", Detail: creds.DeviceID})
		} else {
			if status == "ok" {
				status = "warn"
			}
			findings = append(findings, localdb.Finding{Label: "credentials", Status: "warn", Detail: "not enrolled"})
		}
		summary = fmt.Sprintf("Agent health check %s", status)

	case "discovery":
		snap := discovery.Scan("")
		_ = store.SaveDiscovery(snap)
		mcpCnt, skillCnt, cliCnt := 0, 0, 0
		for _, a := range snap.Assets {
			switch a.Kind {
			case "mcp_http", "mcp_stdio":
				mcpCnt++
			case "skill":
				skillCnt++
			case "cli":
				cliCnt++
			}
		}
		findings = append(findings,
			localdb.Finding{Label: "mcp-servers", Status: "ok", Detail: fmt.Sprintf("%d found", mcpCnt)},
			localdb.Finding{Label: "skills", Status: "ok", Detail: fmt.Sprintf("%d found", skillCnt)},
			localdb.Finding{Label: "cli-tools", Status: "ok", Detail: fmt.Sprintf("%d found", cliCnt)},
		)
		if syncCreds != nil {
			effectiveCreds := *syncCreds
			if latest, credErr := config.LoadCredentials(); credErr == nil {
				effectiveCreds = latest
			}
			if err := discovery.SyncToGateway(effectiveCreds, snap, store.ListTaskRuns(15, "")); err != nil {
				status = "warn"
				findings = append(findings, localdb.Finding{Label: "gateway-sync", Status: "warn", Detail: err.Error()})
			} else {
				findings = append(findings, localdb.Finding{Label: "gateway-sync", Status: "ok", Detail: "synced"})
			}
		}
		summary = fmt.Sprintf("Discovered %d MCP, %d skills, %d CLIs", mcpCnt, skillCnt, cliCnt)

	default:
		status = "warn"
		summary = "Unknown check kind: " + sc.Kind
	}

	finished := time.Now().UTC()
	run := localdb.TaskRun{
		ID:           fmt.Sprintf("run_%d", finished.UnixNano()),
		ScheduleID:   sc.ID,
		ScheduleName: sc.Name,
		Kind:         sc.Kind,
		Status:       status,
		Summary:      summary,
		DurationMs:   finished.Sub(started).Milliseconds(),
		Findings:     findings,
		StartedAt:    started.Format(time.RFC3339),
		FinishedAt:   finished.Format(time.RFC3339),
	}
	_ = store.RecordTaskRun(run)
	level := "info"
	if status == "warn" {
		level = "warn"
	} else if status == "fail" {
		level = "error"
	}
	_ = store.AppendAudit(localdb.LogEntry{
		Level:     level,
		Component: "schedule:" + sc.ID,
		Actor:     "scheduler",
		Action:    sc.Kind,
		Decision:  status,
		Message:   summary,
	})
	return run
}

func RunDue(store *localdb.Store, syncCreds *config.Credentials) []localdb.TaskRun {
	now := time.Now().UTC()
	var runs []localdb.TaskRun
	for _, sc := range store.ListSchedules() {
		if !sc.Enabled {
			continue
		}
		nextAt, err := time.Parse(time.RFC3339, sc.NextRunAt)
		if err != nil || !nextAt.After(now) {
			runs = append(runs, ExecuteSchedule(sc, store, syncCreds))
		}
	}
	return runs
}

func StartLoop(ctx context.Context, store *localdb.Store, creds config.Credentials) {
	go func() {
		_ = store.SeedDefaultSchedules(DefaultSchedules())
		RunDue(store, &creds)
		ticker := time.NewTicker(60 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				RunDue(store, &creds)
			}
		}
	}()
}
