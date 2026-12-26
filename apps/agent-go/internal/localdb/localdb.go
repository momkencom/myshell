package localdb

import (
	"bufio"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite"

	"myshell/agent-go/internal/config"
)

var logSecretPatterns = []*regexp.Regexp{
	regexp.MustCompile(`(?i)(bearer\s+)[a-z0-9._\-]{16,}`),
	regexp.MustCompile(`ghp_[a-zA-Z0-9]{20,}`),
	regexp.MustCompile(`github_pat_[a-zA-Z0-9_]{22,}`),
	regexp.MustCompile(`msh_(?:dev|tok|setup)_[a-zA-Z0-9_\-]{12,}`),
	regexp.MustCompile(`sk-[a-zA-Z0-9_\-]{20,}`),
	regexp.MustCompile(`AKIA[0-9A-Z]{16}`),
	regexp.MustCompile(`xox[baprs]-[a-zA-Z0-9-]{10,}`),
	regexp.MustCompile(`://[^/\s:@]+:[^/\s@]+@`),
}

var (
	validScheduleKinds = map[string]bool{
		"toolchain":    true,
		"mcp_configs":  true,
		"disk":         true,
		"agent_health": true,
		"discovery":    true,
	}
	validTaskStatuses = map[string]bool{
		"ok":   true,
		"warn": true,
		"fail": true,
	}
	scheduleIDPattern = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$`)
)

func redactLogMessage(raw string) string {
	out := raw
	for _, pat := range logSecretPatterns {
		out = pat.ReplaceAllStringFunc(out, func(match string) string {
			if strings.HasPrefix(strings.ToLower(match), "bearer ") {
				return "Bearer [REDACTED]"
			}
			if strings.HasPrefix(match, "://") && strings.HasSuffix(match, "@") {
				return "://[REDACTED]@"
			}
			return "[REDACTED]"
		})
	}
	return out
}

const (
	CurrentSchemaVersion = 3
	MaxTaskRuns          = 500
	MaxAuditLogs         = 2000
	MaxReaderConns       = 4
	MaxIntervalMinutes   = 10080 // 7 days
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

type TaskRunQuery struct {
	ScheduleID string
	Kind       string
	Status     string
	Limit      int
}

type PoolMetrics struct {
	WriterOpenConns int `json:"writerOpenConns"`
	WriterInUse     int `json:"writerInUse"`
	ReaderOpenConns int `json:"readerOpenConns"`
	ReaderInUse     int `json:"readerInUse"`
	ReaderIdle      int `json:"readerIdle"`
	ReaderWaitCount int64 `json:"readerWaitCount"`
}

type StoreStats struct {
	SchemaVersion int         `json:"schemaVersion"`
	JournalMode   string      `json:"journalMode"`
	DBSizeBytes   int64       `json:"dbSizeBytes"`
	Schedules     int         `json:"schedules"`
	TaskRunsTotal int         `json:"taskRunsTotal"`
	TaskRunsOK    int         `json:"taskRunsOk"`
	TaskRunsWarn  int         `json:"taskRunsWarn"`
	TaskRunsFail  int         `json:"taskRunsFail"`
	AuditLogs     int         `json:"auditLogs"`
	Pool          PoolMetrics `json:"pool"`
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
// using WAL mode with a serialized writer connection and a pooled concurrent
// reader pool for scheduled tasks, execution logs, discovery cache, and audits.
type Store struct {
	rw          sync.RWMutex
	writeMu     sync.Mutex
	dir         string
	dbPath      string
	writer      *sql.DB
	reader      *sql.DB
	journalMode string
	runInserts  int
	logInserts  int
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

func sqliteFileURI(dbPath string, readOnly bool) string {
	slashPath := filepath.ToSlash(dbPath)
	if !strings.HasPrefix(slashPath, "/") {
		slashPath = "/" + slashPath
	}
	u := &url.URL{Scheme: "file", Path: slashPath}
	q := u.Query()
	if readOnly {
		q.Set("mode", "ro")
	} else {
		q.Set("mode", "rwc")
	}
	q.Add("_pragma", "busy_timeout(5000)")
	q.Add("_pragma", "foreign_keys(ON)")
	q.Add("_pragma", "temp_store(MEMORY)")
	q.Add("_pragma", "cache_size(-8000)")
	u.RawQuery = q.Encode()
	return u.String()
}

func Open(dir string) (*Store, error) {
	if strings.TrimSpace(dir) == "" || config.HasControlChars(dir) {
		return nil, errors.New("invalid localdb directory")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	dbPath := filepath.Join(dir, dbFileName)
	writer, err := sql.Open("sqlite", sqliteFileURI(dbPath, false))
	if err != nil {
		return nil, fmt.Errorf("open sqlite writer: %w", err)
	}
	writer.SetMaxOpenConns(1)
	writer.SetMaxIdleConns(1)
	writer.SetConnMaxLifetime(30 * time.Minute)

	for _, pragma := range []string{
		"PRAGMA busy_timeout = 5000;",
		"PRAGMA journal_mode = WAL;",
		"PRAGMA synchronous = NORMAL;",
		"PRAGMA wal_autocheckpoint = 1000;",
		"PRAGMA temp_store = MEMORY;",
		"PRAGMA cache_size = -8000;",
		"PRAGMA foreign_keys = ON;",
	} {
		if _, pErr := writer.Exec(pragma); pErr != nil {
			_ = writer.Close()
			return nil, fmt.Errorf("sqlite pragma %q: %w", pragma, pErr)
		}
	}

	var mode string
	_ = writer.QueryRow("PRAGMA journal_mode;").Scan(&mode)

	s := &Store{dir: dir, dbPath: dbPath, writer: writer, journalMode: strings.ToLower(strings.TrimSpace(mode))}
	if err := s.initSchema(); err != nil {
		_ = writer.Close()
		return nil, err
	}
	_ = os.Chmod(dbPath, 0o600)

	reader, err := sql.Open("sqlite", sqliteFileURI(dbPath, true))
	if err != nil {
		_ = writer.Close()
		return nil, fmt.Errorf("open sqlite reader pool: %w", err)
	}
	reader.SetMaxOpenConns(MaxReaderConns)
	reader.SetMaxIdleConns(MaxReaderConns)
	reader.SetConnMaxLifetime(10 * time.Minute)
	if err := reader.Ping(); err != nil {
		_ = reader.Close()
		_ = writer.Close()
		return nil, fmt.Errorf("ping sqlite reader pool: %w", err)
	}
	s.reader = reader

	s.migrateLegacyFiles()
	return s, nil
}

func (s *Store) initSchema() error {
	var prevVersion int
	_ = s.writer.QueryRow("PRAGMA user_version;").Scan(&prevVersion)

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
		`CREATE INDEX IF NOT EXISTS idx_schedules_enabled_next_run ON schedules (enabled, next_run_at ASC);`,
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
		`CREATE INDEX IF NOT EXISTS idx_task_runs_status_finished ON task_runs (status, finished_at DESC);`,
		`CREATE INDEX IF NOT EXISTS idx_task_runs_kind_finished ON task_runs (kind, finished_at DESC);`,
		`CREATE INDEX IF NOT EXISTS idx_task_runs_schedule_status_finished ON task_runs (schedule_id, status, finished_at DESC);`,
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
		`CREATE INDEX IF NOT EXISTS idx_audit_logs_component_id ON audit_logs (component, id DESC);`,
		`CREATE INDEX IF NOT EXISTS idx_audit_logs_action_decision_id ON audit_logs (action, decision, id DESC);`,
		`CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON audit_logs (timestamp DESC);`,
	}
	for _, stmt := range ddl {
		if _, err := s.writer.Exec(stmt); err != nil {
			return fmt.Errorf("init sqlite schema: %w", err)
		}
	}
	if prevVersion < CurrentSchemaVersion {
		if _, err := s.writer.Exec(fmt.Sprintf("PRAGMA user_version = %d;", CurrentSchemaVersion)); err != nil {
			return fmt.Errorf("set sqlite user_version: %w", err)
		}
		_, _ = s.writer.Exec("ANALYZE;")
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
			_ = os.Rename(statePath, statePath+".migrated")
		}
	}

	logPath := filepath.Join(s.dir, "logs.jsonl")
	if f, err := os.Open(logPath); err == nil {
		sc := bufio.NewScanner(f)
		sc.Buffer(make([]byte, 0, 16*1024), 256*1024)
		for sc.Scan() {
			var e LogEntry
			if json.Unmarshal(sc.Bytes(), &e) == nil {
				_ = s.AppendAudit(e)
			}
		}
		scanErr := sc.Err()
		_ = f.Close()
		if scanErr == nil {
			_ = os.Rename(logPath, logPath+".migrated")
		}
	}
}

func (s *Store) Dir() string {
	return s.dir
}

func (s *Store) DBPath() string {
	return s.dbPath
}

func (s *Store) Close() error {
	s.rw.Lock()
	defer s.rw.Unlock()
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	var firstErr error
	if s.reader != nil {
		if err := s.reader.Close(); err != nil && firstErr == nil {
			firstErr = err
		}
		s.reader = nil
	}
	if s.writer != nil {
		_, _ = s.writer.Exec("PRAGMA optimize;")
		if err := s.writer.Close(); err != nil && firstErr == nil {
			firstErr = err
		}
		s.writer = nil
	}
	return firstErr
}

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

func validateSchedule(sc *Schedule) error {
	sc.ID = strings.TrimSpace(sc.ID)
	sc.Name = strings.TrimSpace(sc.Name)
	sc.Kind = strings.TrimSpace(sc.Kind)
	if !scheduleIDPattern.MatchString(sc.ID) {
		return fmt.Errorf("invalid schedule id: %q", sc.ID)
	}
	if sc.Name == "" || len(sc.Name) > 128 || config.HasControlChars(sc.Name) {
		return fmt.Errorf("invalid schedule name")
	}
	if !validScheduleKinds[sc.Kind] {
		return fmt.Errorf("invalid schedule kind: %q", sc.Kind)
	}
	if sc.IntervalMinutes < 1 {
		sc.IntervalMinutes = 60
	} else if sc.IntervalMinutes > MaxIntervalMinutes {
		sc.IntervalMinutes = MaxIntervalMinutes
	}
	if sc.LastStatus != "" && !validTaskStatuses[sc.LastStatus] {
		return fmt.Errorf("invalid schedule lastStatus: %q", sc.LastStatus)
	}
	if sc.NextRunAt == "" {
		sc.NextRunAt = time.Now().UTC().Format(time.RFC3339)
	}
	return nil
}

func (s *Store) PoolStats() PoolMetrics {
	s.rw.RLock()
	defer s.rw.RUnlock()
	var pm PoolMetrics
	if s.writer != nil {
		ws := s.writer.Stats()
		pm.WriterOpenConns = ws.OpenConnections
		pm.WriterInUse = ws.InUse
	}
	if s.reader != nil {
		rs := s.reader.Stats()
		pm.ReaderOpenConns = rs.OpenConnections
		pm.ReaderInUse = rs.InUse
		pm.ReaderIdle = rs.Idle
		pm.ReaderWaitCount = rs.WaitCount
	}
	return pm
}

func (s *Store) Stats() StoreStats {
	s.rw.RLock()
	defer s.rw.RUnlock()
	stats := StoreStats{
		SchemaVersion: CurrentSchemaVersion,
		JournalMode:   s.journalMode,
	}
	if info, err := os.Stat(s.dbPath); err == nil {
		stats.DBSizeBytes = info.Size()
	}
	if s.writer != nil {
		ws := s.writer.Stats()
		stats.Pool.WriterOpenConns = ws.OpenConnections
		stats.Pool.WriterInUse = ws.InUse
	}
	if s.reader != nil {
		rs := s.reader.Stats()
		stats.Pool.ReaderOpenConns = rs.OpenConnections
		stats.Pool.ReaderInUse = rs.InUse
		stats.Pool.ReaderIdle = rs.Idle
		stats.Pool.ReaderWaitCount = rs.WaitCount

		_ = s.reader.QueryRow(`SELECT COUNT(*) FROM schedules`).Scan(&stats.Schedules)
		_ = s.reader.QueryRow(`SELECT COUNT(*) FROM audit_logs`).Scan(&stats.AuditLogs)
		_ = s.reader.QueryRow(
			`SELECT COUNT(*),
				COALESCE(SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END), 0),
				COALESCE(SUM(CASE WHEN status = 'warn' THEN 1 ELSE 0 END), 0),
				COALESCE(SUM(CASE WHEN status = 'fail' THEN 1 ELSE 0 END), 0)
			 FROM task_runs`,
		).Scan(&stats.TaskRunsTotal, &stats.TaskRunsOK, &stats.TaskRunsWarn, &stats.TaskRunsFail)
	}
	return stats
}

func (s *Store) SeedDefaultSchedules(defaults []Schedule) error {
	s.rw.RLock()
	defer s.rw.RUnlock()
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if s.writer == nil {
		return errors.New("store closed")
	}
	now := time.Now().UTC().Format(time.RFC3339)
	for _, sc := range defaults {
		if sc.IntervalMinutes < 5 {
			sc.IntervalMinutes = 5
		}
		if sc.NextRunAt == "" {
			sc.NextRunAt = now
		}
		if err := validateSchedule(&sc); err != nil {
			return err
		}
		_, err := s.writer.Exec(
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
	s.rw.RLock()
	defer s.rw.RUnlock()
	if s.reader == nil {
		return nil
	}
	rows, err := s.reader.Query(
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
	if err := validateSchedule(&sc); err != nil {
		return err
	}
	s.rw.RLock()
	defer s.rw.RUnlock()
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if s.writer == nil {
		return errors.New("store closed")
	}
	_, err := s.writer.Exec(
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
	if !scheduleIDPattern.MatchString(strings.TrimSpace(id)) {
		return fmt.Errorf("invalid schedule id: %q", id)
	}
	s.rw.RLock()
	defer s.rw.RUnlock()
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if s.writer == nil {
		return errors.New("store closed")
	}
	var res sql.Result
	var err error
	if enabled {
		res, err = s.writer.Exec(
			`UPDATE schedules SET enabled = 1, next_run_at = ? WHERE id = ?`,
			time.Now().UTC().Format(time.RFC3339), id,
		)
	} else {
		res, err = s.writer.Exec(`UPDATE schedules SET enabled = 0 WHERE id = ?`, id)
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
	if !scheduleIDPattern.MatchString(strings.TrimSpace(id)) {
		return fmt.Errorf("invalid schedule id: %q", id)
	}
	s.rw.RLock()
	defer s.rw.RUnlock()
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if s.writer == nil {
		return errors.New("store closed")
	}
	res, err := s.writer.Exec(`DELETE FROM schedules WHERE id = ?`, id)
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
	if run.ID == "" {
		run.ID = fmt.Sprintf("run_%d", time.Now().UnixNano())
	}
	if config.HasControlChars(run.ID) || len(run.ID) > 128 {
		return errors.New("invalid task run id")
	}
	if !validTaskStatuses[run.Status] {
		return fmt.Errorf("invalid task run status: %q", run.Status)
	}
	if len(run.Summary) > 512 {
		run.Summary = run.Summary[:512]
	}
	run.Summary = redactLogMessage(run.Summary)
	if run.DurationMs < 0 {
		run.DurationMs = 0
	}
	findingsRaw, err := json.Marshal(run.Findings)
	if err != nil || run.Findings == nil {
		findingsRaw = []byte("[]")
	}

	s.rw.RLock()
	defer s.rw.RUnlock()
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if s.writer == nil {
		return errors.New("store closed")
	}

	tx, err := s.writer.Begin()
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

	// Prune older runs periodically beyond MaxTaskRuns.
	s.runInserts++
	if s.runInserts%25 == 0 {
		_, _ = tx.Exec(
			`DELETE FROM task_runs WHERE id NOT IN (SELECT id FROM task_runs ORDER BY finished_at DESC LIMIT ?)`,
			MaxTaskRuns,
		)
	}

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
	return s.ListTaskRunsFiltered(TaskRunQuery{
		ScheduleID: scheduleID,
		Limit:      limit,
	})
}

func (s *Store) ListTaskRunsFiltered(q TaskRunQuery) []TaskRun {
	s.rw.RLock()
	defer s.rw.RUnlock()
	if s.reader == nil {
		return nil
	}
	limit := q.Limit
	if limit <= 0 {
		limit = 30
	} else if limit > MaxTaskRuns {
		limit = MaxTaskRuns
	}

	var clauses []string
	var args []any
	if sid := strings.TrimSpace(q.ScheduleID); sid != "" {
		clauses = append(clauses, "schedule_id = ?")
		args = append(args, sid)
	}
	if status := strings.TrimSpace(q.Status); status != "" {
		if !validTaskStatuses[status] {
			return nil
		}
		clauses = append(clauses, "status = ?")
		args = append(args, status)
	}
	if kind := strings.TrimSpace(q.Kind); kind != "" {
		clauses = append(clauses, "kind = ?")
		args = append(args, kind)
	}

	query := `SELECT id, schedule_id, schedule_name, kind, status, summary, duration_ms, findings_json, started_at, finished_at FROM task_runs`
	if len(clauses) > 0 {
		query += " WHERE " + strings.Join(clauses, " AND ")
	}
	query += " ORDER BY finished_at DESC LIMIT ?"
	args = append(args, limit)

	rows, err := s.reader.Query(query, args...)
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
	s.rw.RLock()
	defer s.rw.RUnlock()
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if s.writer == nil {
		return errors.New("store closed")
	}
	_, err = s.writer.Exec(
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
	s.rw.RLock()
	defer s.rw.RUnlock()
	if s.reader == nil {
		return nil
	}
	var scannedAt, assetsJSON, warningsJSON string
	err := s.reader.QueryRow(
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
	s.rw.RLock()
	defer s.rw.RUnlock()
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if s.writer == nil {
		return errors.New("store closed")
	}
	return s.insertLogLocked(entry)
}

func (s *Store) insertLogLocked(entry LogEntry) error {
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
	entry.Message = redactLogMessage(strings.TrimSpace(entry.Message))
	if len(entry.Message) > 2048 {
		entry.Message = entry.Message[:2048]
	}

	_, err := s.writer.Exec(
		`INSERT INTO audit_logs (timestamp, level, component, actor, action, decision, message)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		entry.Timestamp, entry.Level, entry.Component, entry.Actor, entry.Action, entry.Decision, entry.Message,
	)
	if err != nil {
		return err
	}
	s.logInserts++
	if s.logInserts%25 == 0 {
		_, _ = s.writer.Exec(
			`DELETE FROM audit_logs WHERE id <= (SELECT COALESCE(MAX(id), 0) - ? FROM audit_logs)`,
			MaxAuditLogs,
		)
	}
	return nil
}

func (s *Store) TailLogs(limit int, level string) []LogEntry {
	s.rw.RLock()
	defer s.rw.RUnlock()
	if s.reader == nil {
		return nil
	}
	if limit <= 0 {
		limit = 50
	} else if limit > MaxAuditLogs {
		limit = MaxAuditLogs
	}
	var rows *sql.Rows
	var err error
	if level != "" {
		rows, err = s.reader.Query(
			`SELECT id, timestamp, level, component, actor, action, decision, message
			 FROM (SELECT id, timestamp, level, component, actor, action, decision, message
			       FROM audit_logs WHERE level = ? ORDER BY id DESC LIMIT ?)
			 ORDER BY id ASC`,
			level, limit,
		)
	} else {
		rows, err = s.reader.Query(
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
