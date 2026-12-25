package localdb

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"myshell/agent-go/internal/config"
)

const (
	CurrentSchemaVersion = 1
	MaxTaskRuns          = 200
	MaxLogBytes          = 1024 * 1024 // 1 MiB before rotation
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
	Timestamp string `json:"timestamp"`
	Level     string `json:"level"` // info | warn | error
	Component string `json:"component"`
	Message   string `json:"message"`
}

type stateFile struct {
	SchemaVersion int                `json:"schemaVersion"`
	Schedules     []Schedule         `json:"schedules"`
	TaskRuns      []TaskRun          `json:"taskRuns"`
	Discovery     *DiscoverySnapshot `json:"discovery,omitempty"`
	UpdatedAt     string             `json:"updatedAt"`
}

// Store is a crash-safe, pure-Go embedded local database locked to 0700/0600 permissions.
type Store struct {
	mu    sync.Mutex
	dir   string
	state stateFile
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
	s := &Store{
		dir: dir,
		state: stateFile{
			SchemaVersion: CurrentSchemaVersion,
			Schedules:     []Schedule{},
			TaskRuns:      []TaskRun{},
			UpdatedAt:     time.Now().UTC().Format(time.RFC3339),
		},
	}
	path := filepath.Join(dir, "state.json")
	if raw, err := os.ReadFile(path); err == nil && len(raw) > 0 {
		var loaded stateFile
		if jErr := json.Unmarshal(raw, &loaded); jErr == nil {
			if loaded.Schedules == nil {
				loaded.Schedules = []Schedule{}
			}
			if loaded.TaskRuns == nil {
				loaded.TaskRuns = []TaskRun{}
			}
			loaded.SchemaVersion = CurrentSchemaVersion
			s.state = loaded
		}
	}
	return s, nil
}

func (s *Store) Dir() string {
	return s.dir
}

func (s *Store) saveLocked() error {
	s.state.SchemaVersion = CurrentSchemaVersion
	s.state.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	data, err := json.MarshalIndent(s.state, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(s.dir, ".state-*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	target := filepath.Join(s.dir, "state.json")
	if err := os.Rename(tmpPath, target); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}
	return nil
}

func (s *Store) SeedDefaultSchedules(defaults []Schedule) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	existing := map[string]bool{}
	for _, sc := range s.state.Schedules {
		existing[sc.ID] = true
	}
	changed := false
	now := time.Now().UTC()
	for _, sc := range defaults {
		if existing[sc.ID] {
			continue
		}
		if sc.IntervalMinutes < 5 {
			sc.IntervalMinutes = 5
		}
		if sc.NextRunAt == "" {
			sc.NextRunAt = now.Format(time.RFC3339)
		}
		s.state.Schedules = append(s.state.Schedules, sc)
		changed = true
	}
	if changed {
		return s.saveLocked()
	}
	return nil
}

func (s *Store) ListSchedules() []Schedule {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Schedule, len(s.state.Schedules))
	copy(out, s.state.Schedules)
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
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
	for i := range s.state.Schedules {
		if s.state.Schedules[i].ID == sc.ID {
			s.state.Schedules[i] = sc
			return s.saveLocked()
		}
	}
	s.state.Schedules = append(s.state.Schedules, sc)
	return s.saveLocked()
}

func (s *Store) SetScheduleEnabled(id string, enabled bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.state.Schedules {
		if s.state.Schedules[i].ID == id {
			s.state.Schedules[i].Enabled = enabled
			if enabled {
				s.state.Schedules[i].NextRunAt = time.Now().UTC().Format(time.RFC3339)
			}
			return s.saveLocked()
		}
	}
	return fmt.Errorf("schedule not found: %s", id)
}

func (s *Store) RemoveSchedule(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := make([]Schedule, 0, len(s.state.Schedules))
	found := false
	for _, sc := range s.state.Schedules {
		if sc.ID == id {
			found = true
			continue
		}
		next = append(next, sc)
	}
	if !found {
		return fmt.Errorf("schedule not found: %s", id)
	}
	s.state.Schedules = next
	return s.saveLocked()
}

func (s *Store) RecordTaskRun(run TaskRun) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if run.ID == "" {
		run.ID = fmt.Sprintf("run_%d", time.Now().UnixNano())
	}
	// Prepend newest run and prune ring buffer.
	s.state.TaskRuns = append([]TaskRun{run}, s.state.TaskRuns...)
	if len(s.state.TaskRuns) > MaxTaskRuns {
		s.state.TaskRuns = s.state.TaskRuns[:MaxTaskRuns]
	}
	for i := range s.state.Schedules {
		if s.state.Schedules[i].ID == run.ScheduleID {
			s.state.Schedules[i].LastRunAt = run.FinishedAt
			s.state.Schedules[i].LastStatus = run.Status
			interval := time.Duration(s.state.Schedules[i].IntervalMinutes) * time.Minute
			if interval < time.Minute {
				interval = time.Hour
			}
			s.state.Schedules[i].NextRunAt = time.Now().UTC().Add(interval).Format(time.RFC3339)
			break
		}
	}
	return s.saveLocked()
}

func (s *Store) ListTaskRuns(limit int, scheduleID string) []TaskRun {
	s.mu.Lock()
	defer s.mu.Unlock()
	if limit <= 0 {
		limit = 30
	}
	out := make([]TaskRun, 0, limit)
	for _, r := range s.state.TaskRuns {
		if scheduleID != "" && r.ScheduleID != scheduleID {
			continue
		}
		out = append(out, r)
		if len(out) >= limit {
			break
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
	copied := snap
	s.state.Discovery = &copied
	return s.saveLocked()
}

func (s *Store) GetDiscovery() *DiscoverySnapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state.Discovery == nil {
		return nil
	}
	copied := *s.state.Discovery
	return &copied
}

func (s *Store) AppendLog(level, component, message string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if level != "warn" && level != "error" {
		level = "info"
	}
	entry := LogEntry{
		Timestamp: time.Now().UTC().Format(time.RFC3339),
		Level:     level,
		Component: strings.TrimSpace(component),
		Message:   strings.TrimSpace(message),
	}
	line, err := json.Marshal(entry)
	if err != nil {
		return err
	}
	line = append(line, '\n')
	logPath := filepath.Join(s.dir, "logs.jsonl")
	if info, err := os.Stat(logPath); err == nil && info.Size()+int64(len(line)) > MaxLogBytes {
		_ = os.Rename(logPath, filepath.Join(s.dir, "logs.jsonl.1"))
	}
	f, err := os.OpenFile(logPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = f.Write(line)
	return err
}

func (s *Store) TailLogs(limit int, level string) []LogEntry {
	s.mu.Lock()
	defer s.mu.Unlock()
	if limit <= 0 {
		limit = 50
	}
	var all []LogEntry
	for _, name := range []string{"logs.jsonl.1", "logs.jsonl"} {
		f, err := os.Open(filepath.Join(s.dir, name))
		if err != nil {
			continue
		}
		sc := bufio.NewScanner(f)
		sc.Buffer(make([]byte, 0, 16*1024), 256*1024)
		for sc.Scan() {
			var e LogEntry
			if json.Unmarshal(sc.Bytes(), &e) == nil {
				if level != "" && e.Level != level {
					continue
				}
				all = append(all, e)
			}
		}
		_ = f.Close()
	}
	if len(all) > limit {
		all = all[len(all)-limit:]
	}
	return all
}
