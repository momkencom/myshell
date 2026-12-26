package localdb

import (
	"bufio"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite"

	"myshell/agent-go/internal/config"
)

const (
	CurrentSchemaVersion = 2
	MaxTaskRuns          = 500
	MaxAuditLogs         = 2000
	dbFileName           = "myshell-agent.db"
)

type Schedule struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	Kind            string `json:"kind"` // toolchain | mcp_configs | disk | agent_health | discovery
	IntervalMinutes int    `json:"intervalMinutes"`
	Enabled         bool   `json:"enabled"`
	LastRunAt       string `json:"lastRunAt,omitempty"`
	LastStatus      string `json:"lastStatus,omitempty"` // ok | warn | fail
	NextRunAt       string `json:"nextRunAt,omitempty"`
}

type Finding struct {
	Label  string `json:"label"`
	Status string `json:"status"` // ok | warn | fail
	Detail string `json:"detail,omitempty"`
}

type TaskRun struct {
	ID           string    `json:"id"`
	ScheduleID   string    `json:"scheduleId"`
	ScheduleName string    `json:"scheduleName"`
	Kind         string    `json:"kind"`
	Status       string    `json:"status"` // ok | warn | fail
	Summary      string    `json:"summary"`
	DurationMs   int64     `json:"durationMs"`
	Findings     []Finding `json:"findings,omitempty"`
	StartedAt    string    `json:"startedAt"`
	FinishedAt   string    `json:"finishedAt"`
}

type DiscoveredAsset struct {
	AssetKey     string   `json:"assetKey"`
	Kind         string   `json:"kind"` // mcp_http | mcp_stdio | skill | cli
	Name         string   `json:"name"`
	SourcePath   string   `json:"sourcePath"`
	SourceLabel  string   `json:"sourceLabel"`
	Transport    string   `json:"transport,omitempty"`
	EndpointHost string   `json:"endpointHost,omitempty"`
	EndpointURL  string   `json:"endpointUrl,omitempty"`
	Command      string   `json:"command,omitempty"`
	Args         []string `json:"args,omitempty"`
	EnvKeyNames  []string `json:"envKeyNames,omitempty"`
	HeaderNames  []string `json:"headerNames,omitempty"`
	Version      string   `json:"version,omitempty"`
	Summary      string   `json:"summary,omitempty"`
}

type DiscoverySnapshot struct {
	ScannedAt string            `json:"scannedAt"`
	Assets    []DiscoveredAsset `json:"assets"`
	Warnings  []string          `json:"warnings,omitempty"`
}

type LogEntry struct {
	ID        int64  `json:"id,omitempty"`
	Timestamp string `json:"timestamp"`
	Level     string `json:"level"` // info | warn | error
	Component string `json:"component"`
	Actor     string `json:"actor,omitempty"`
	Action    string `json:"action,omitempty"`
	Decision  string `json:"decision,omitempty"`
	Message   string `json:"message"`
}

// Store is a pure-Go embedded SQLite database (modernc.org/sqlite, CGO_ENABLED=0)
// storing scheduled tasks, execution results, discovery cache, and local audit logs.
type Store struct {
	mu     sync.Mutex
	dir    string
	dbPath string
	db     *sql.DB
}

func DefaultDir() (string, error) {
	base, err := config.ConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(base, "store"), nil
}

func OpenDefault() (*Store, error) {
	dir, err := DefaultDir()
	if err != nil {
		return nil, err
	}
	return Open(dir)
}

func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	dbPath := filepath.Join(dir, dbFileName)
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, fmt.Errorf("open sqlite store: %w", err)
	}
	db.SetMaxOpenConns(1)

	for _, pragma := range []string{
		"PRAGMA busy_timeout = 5000;",
		"PRAGMA journal_mode = DELETE;",
		"PRAGMA synchronous = NORMAL;",
		"PRAGMA foreign_keys = ON;",
	} {
		if _, pErr := db.Exec(pragma); pErr != nil {
			_ = db.Close()
			return nil, fmt.Errorf("sqlite pragma %q: %w", pragma, pErr)
		}
	}

	s := &Store{dir: dir, dbPath: dbPath, db: db}
	if err := s.initSchema(); err != nil {
		_ = db.Close()
		return nil, err
	}
	_ = os.Chmod(dbPath, 0o600)
	s.migrateLegacyFiles()
	return s, nil
}

func (s *Store) initSchema() error {
	ddl := []string{
		`CREATE TABLE IF NOT EXISTS schedules (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			kind TEXT NOT NULL,
			interval_minutes INTEGER NOT NULL,
			enabled INTEGER NOT NULL DEFAULT 1,
			last_run_at TEXT NOT NULL DEFAULT '',
			last_status TEXT NOT NULL DEFAULT '',
			next_run_at TEXT NOT NULL DEFAULT ''
		);`,
		`CREATE TABLE IF NOT EXISTS task_runs (
			id TEXT PRIMARY KEY,
			schedule_id TEXT NOT NULL,
			schedule_name TEXT NOT NULL,
			kind TEXT NOT NULL,
			status TEXT NOT NULL,
			summary TEXT NOT NULL,
			duration_ms INTEGER NOT NULL DEFAULT 0,
			findings_json TEXT NOT NULL DEFAULT '[]',
			started_at TEXT NOT NULL,
			finished_at TEXT NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_task_runs_schedule_finished ON task_runs (schedule_id, finished_at DESC);`,
		`CREATE INDEX IF NOT EXISTS idx_task_runs_finished ON task_runs (finished_at DESC);`,
		`CREATE TABLE IF NOT EXISTS discovery_snapshots (
			id INTEGER PRIMARY KEY CHECK (id = 1),
			scanned_at TEXT NOT NULL,
			assets_json TEXT NOT NULL DEFAULT '[]',
			warnings_json TEXT NOT NULL DEFAULT '[]',
			updated_at TEXT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS audit_logs (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp TEXT NOT NULL,
			level TEXT NOT NULL,
			component TEXT NOT NULL,
			actor TEXT NOT NULL DEFAULT '',
			action TEXT NOT NULL DEFAULT '',
			decision TEXT NOT NULL DEFAULT '',
			message TEXT NOT NULL
		);`,
		`CREATE INDEX IF NOT EXISTS idx_audit_logs_level_id ON audit_logs (level, id DESC);`,
	}
	for _, stmt := range ddl {
		if _, err := s.db.Exec(stmt); err != nil {
			return fmt.Errorf("init sqlite schema: %w", err)
		}
	}
	return nil
}

// migrateLegacyFiles performs a one-time import if legacy state.json / logs.jsonl exist.
func (s *Store) migrateLegacyFiles() {
	type legacyState struct {
		Schedules []Schedule         `json:"schedules"`
		TaskRuns  []TaskRun          `json:"taskRuns"`
		Discovery *DiscoverySnapshot `json:"discovery,omitempty"`
	}
	statePath := filepath.Join(s.dir, "state.json")
	if raw, err := os.ReadFile(statePath); err == nil && len(raw) > 0 {
		var loaded legacyState
		if json.Unmarshal(raw, &loaded) == nil {
			for _, sc := range loaded.Schedules {
				_ = s.UpsertSchedule(sc)
			}
			for _, tr := range loaded.TaskRuns {
				_ = s.RecordTaskRun(tr)
			}
			if loaded.Discovery != nil {
				_ = s.SaveDiscovery(*loaded.Discovery)
			}
		}
		_ = os.Rename(statePath, statePath+".migrated")
	}

	logPath := filepath.Join(s.dir, "logs.jsonl")
	if f, err := os.Open(logPath); err == nil {
		sc := bufio.NewScanner(f)
		sc.Buffer(make([]byte, 0, 16*1024), 256*1024)
		for sc.Scan() {
			var e LogEntry
			if json.Unmarshal(sc.Bytes(), &e) == nil {
				_ = s.insertLog(e)
			}
		}
		_ = f.Close()
		_ = os.Rename(logPath, logPath+".migrated")
	}
}

func (s *Store) Dir() string {
	return s.dir
}

func (s *Store) DBPath() string {
	return s.dbPath
}

func (s *Store) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db != nil {
		err := s.db.Close()
		s.db = nil
		return err
	}
	return nil
}

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

func (s *Store) SeedDefaultSchedules(defaults []Schedule) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().UTC().Format(time.RFC3339)
	for _, sc := range defaults {
		if sc.IntervalMinutes < 5 {
			sc.IntervalMinutes = 5
		}
		if sc.NextRunAt == "" {
			sc.NextRunAt = now
		}
		_, err := s.db.Exec(
			`INSERT OR IGNORE INTO schedules (id, name, kind, interval_minutes, enabled, last_run_at, last_status, next_run_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			sc.ID, sc.Name, sc.Kind, sc.IntervalMinutes, boolToInt(sc.Enabled), sc.LastRunAt, sc.LastStatus, sc.NextRunAt,
		)
		if err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) ListSchedules() []Schedule {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(
		`SELECT id, name, kind, interval_minutes, enabled, last_run_at, last_status, next_run_at
		 FROM schedules ORDER BY id ASC`,
	)
	if err != nil {
		return nil
	}
	defer rows.Close()

	var out []Schedule
	for rows.Next() {
		var sc Schedule
		var enabledInt int
		if err := rows.Scan(
			&sc.ID, &sc.Name, &sc.Kind, &sc.IntervalMinutes,
			&enabledInt, &sc.LastRunAt, &sc.LastStatus, &sc.NextRunAt,
		); err == nil {
			sc.Enabled = enabledInt != 0
			out = append(out, sc)
		}
	}
	return out
}

func (s *Store) UpsertSchedule(sc Schedule) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if strings.TrimSpace(sc.ID) == "" {
		return fmt.Errorf("schedule id is required")
	}
	if sc.IntervalMinutes < 1 {
		sc.IntervalMinutes = 60
	}
	if sc.NextRunAt == "" {
		sc.NextRunAt = time.Now().UTC().Format(time.RFC3339)
	}
	_, err := s.db.Exec(
		`INSERT INTO schedules (id, name, kind, interval_minutes, enabled, last_run_at, last_status, next_run_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET
			name = excluded.name,
			kind = excluded.kind,
			interval_minutes = excluded.interval_minutes,
			enabled = excluded.enabled,
			last_run_at = CASE WHEN excluded.last_run_at <> '' THEN excluded.last_run_at ELSE schedules.last_run_at END,
			last_status = CASE WHEN excluded.last_status <> '' THEN excluded.last_status ELSE schedules.last_status END,
			next_run_at = excluded.next_run_at`,
		sc.ID, sc.Name, sc.Kind, sc.IntervalMinutes, boolToInt(sc.Enabled), sc.LastRunAt, sc.LastStatus, sc.NextRunAt,
	)
	return err
}

func (s *Store) SetScheduleEnabled(id string, enabled bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	var res sql.Result
	var err error
	if enabled {
		res, err = s.db.Exec(
			`UPDATE schedules SET enabled = 1, next_run_at = ? WHERE id = ?`,
			time.Now().UTC().Format(time.RFC3339), id,
		)
	} else {
		res, err = s.db.Exec(`UPDATE schedules SET enabled = 0 WHERE id = ?`, id)
	}
	if err != nil {
		return err
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		return fmt.Errorf("schedule not found: %s", id)
	}
	return nil
}

func (s *Store) RemoveSchedule(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(`DELETE FROM schedules WHERE id = ?`, id)
	if err != nil {
		return err
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		return fmt.Errorf("schedule not found: %s", id)
	}
	return nil
}

func (s *Store) RecordTaskRun(run TaskRun) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if run.ID == "" {
		run.ID = fmt.Sprintf("run_%d", time.Now().UnixNano())
	}
	findingsRaw, err := json.Marshal(run.Findings)
	if err != nil || run.Findings == nil {
		findingsRaw = []byte("[]")
	}

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	_, err = tx.Exec(
		`INSERT OR REPLACE INTO task_runs
		 (id, schedule_id, schedule_name, kind, status, summary, duration_ms, findings_json, started_at, finished_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		run.ID, run.ScheduleID, run.ScheduleName, run.Kind, run.Status,
		run.Summary, run.DurationMs, string(findingsRaw), run.StartedAt, run.FinishedAt,
	)
	if err != nil {
		return err
	}

	// Prune older runs beyond MaxTaskRuns.
	_, _ = tx.Exec(
		`DELETE FROM task_runs WHERE id NOT IN (SELECT id FROM task_runs ORDER BY finished_at DESC LIMIT ?)`,
		MaxTaskRuns,
	)

	var intervalMin int
	if err := tx.QueryRow(`SELECT interval_minutes FROM schedules WHERE id = ?`, run.ScheduleID).Scan(&intervalMin); err == nil {
		if intervalMin < 1 {
			intervalMin = 60
		}
		nextAt := time.Now().UTC().Add(time.Duration(intervalMin) * time.Minute).Format(time.RFC3339)
		_, _ = tx.Exec(
			`UPDATE schedules SET last_run_at = ?, last_status = ?, next_run_at = ? WHERE id = ?`,
			run.FinishedAt, run.Status, nextAt, run.ScheduleID,
		)
	}

	return tx.Commit()
}

func (s *Store) ListTaskRuns(limit int, scheduleID string) []TaskRun {
	s.mu.Lock()
	defer s.mu.Unlock()
	if limit <= 0 {
		limit = 30
	}
	var rows *sql.Rows
	var err error
	if scheduleID != "" {
		rows, err = s.db.Query(
			`SELECT id, schedule_id, schedule_name, kind, status, summary, duration_ms, findings_json, started_at, finished_at
			 FROM task_runs WHERE schedule_id = ? ORDER BY finished_at DESC LIMIT ?`,
			scheduleID, limit,
		)
	} else {
		rows, err = s.db.Query(
			`SELECT id, schedule_id, schedule_name, kind, status, summary, duration_ms, findings_json, started_at, finished_at
			 FROM task_runs ORDER BY finished_at DESC LIMIT ?`,
			limit,
		)
	}
	if err != nil {
		return nil
	}
	defer rows.Close()

	var out []TaskRun
	for rows.Next() {
		var run TaskRun
		var findingsJSON string
		if err := rows.Scan(
			&run.ID, &run.ScheduleID, &run.ScheduleName, &run.Kind, &run.Status,
			&run.Summary, &run.DurationMs, &findingsJSON, &run.StartedAt, &run.FinishedAt,
		); err == nil {
			if findingsJSON != "" && findingsJSON != "[]" {
				_ = json.Unmarshal([]byte(findingsJSON), &run.Findings)
			}
			out = append(out, run)
		}
	}
	return out
}

func (s *Store) SaveDiscovery(snap DiscoverySnapshot) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if snap.ScannedAt == "" {
		snap.ScannedAt = time.Now().UTC().Format(time.RFC3339)
	}
	assetsRaw, err := json.Marshal(snap.Assets)
	if err != nil || snap.Assets == nil {
		assetsRaw = []byte("[]")
	}
	warningsRaw, err := json.Marshal(snap.Warnings)
	if err != nil || snap.Warnings == nil {
		warningsRaw = []byte("[]")
	}
	_, err = s.db.Exec(
		`INSERT INTO discovery_snapshots (id, scanned_at, assets_json, warnings_json, updated_at)
		 VALUES (1, ?, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET
			scanned_at = excluded.scanned_at,
			assets_json = excluded.assets_json,
			warnings_json = excluded.warnings_json,
			updated_at = excluded.updated_at`,
		snap.ScannedAt, string(assetsRaw), string(warningsRaw), time.Now().UTC().Format(time.RFC3339),
	)
	return err
}

func (s *Store) GetDiscovery() *DiscoverySnapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	var scannedAt, assetsJSON, warningsJSON string
	err := s.db.QueryRow(
		`SELECT scanned_at, assets_json, warnings_json FROM discovery_snapshots WHERE id = 1`,
	).Scan(&scannedAt, &assetsJSON, &warningsJSON)
	if err != nil {
		return nil
	}
	snap := &DiscoverySnapshot{
		ScannedAt: scannedAt,
		Assets:    []DiscoveredAsset{},
	}
	_ = json.Unmarshal([]byte(assetsJSON), &snap.Assets)
	_ = json.Unmarshal([]byte(warningsJSON), &snap.Warnings)
	return snap
}

func (s *Store) AppendLog(level, component, message string) error {
	return s.AppendAudit(LogEntry{
		Level:     level,
		Component: component,
		Message:   message,
	})
}

func (s *Store) AppendAudit(entry LogEntry) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.insertLog(entry)
}

func (s *Store) insertLog(entry LogEntry) error {
	if entry.Level != "warn" && entry.Level != "error" {
		entry.Level = "info"
	}
	if strings.TrimSpace(entry.Timestamp) == "" {
		entry.Timestamp = time.Now().UTC().Format(time.RFC3339)
	}
	entry.Component = strings.TrimSpace(entry.Component)
	entry.Actor = strings.TrimSpace(entry.Actor)
	entry.Action = strings.TrimSpace(entry.Action)
	entry.Decision = strings.TrimSpace(entry.Decision)
	entry.Message = strings.TrimSpace(entry.Message)

	_, err := s.db.Exec(
		`INSERT INTO audit_logs (timestamp, level, component, actor, action, decision, message)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		entry.Timestamp, entry.Level, entry.Component, entry.Actor, entry.Action, entry.Decision, entry.Message,
	)
	if err != nil {
		return err
	}
	_, _ = s.db.Exec(
		`DELETE FROM audit_logs WHERE id <= (SELECT COALESCE(MAX(id), 0) - ? FROM audit_logs)`,
		MaxAuditLogs,
	)
	return nil
}

func (s *Store) TailLogs(limit int, level string) []LogEntry {
	s.mu.Lock()
	defer s.mu.Unlock()
	if limit <= 0 {
		limit = 50
	}
	var rows *sql.Rows
	var err error
	if level != "" {
		rows, err = s.db.Query(
			`SELECT id, timestamp, level, component, actor, action, decision, message
			 FROM (SELECT id, timestamp, level, component, actor, action, decision, message
			       FROM audit_logs WHERE level = ? ORDER BY id DESC LIMIT ?)
			 ORDER BY id ASC`,
			level, limit,
		)
	} else {
		rows, err = s.db.Query(
			`SELECT id, timestamp, level, component, actor, action, decision, message
			 FROM (SELECT id, timestamp, level, component, actor, action, decision, message
			       FROM audit_logs ORDER BY id DESC LIMIT ?)
			 ORDER BY id ASC`,
			limit,
		)
	}
	if err != nil {
		return nil
	}
	defer rows.Close()

	var out []LogEntry
	for rows.Next() {
		var e LogEntry
		if err := rows.Scan(&e.ID, &e.Timestamp, &e.Level, &e.Component, &e.Actor, &e.Action, &e.Decision, &e.Message); err == nil {
			out = append(out, e)
		}
	}
	return out
}
