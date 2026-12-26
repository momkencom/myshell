package relay

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"myshell/agent-go/internal/config"
)

func TestSyncCloudPolicyPersistsBeforeAcknowledging(t *testing.T) {
	t.Setenv("MYSHELL_AGENT_HOME", t.TempDir())
	const revision = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
	policy := config.DevicePolicy{
		Mode: "full", ShellEnabled: true,
		AllowedPaths: []string{"/srv/data"},
		BlockedCommands: []string{"rm"},
		RequireApprovalFor: []string{"destructive"},
	}
	acknowledged := false
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer msh_dev_test-token" {
			t.Errorf("unexpected authorization header")
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /v1/agents/policy":
			if r.Header.Get("X-MyShell-Device-Id") != "device-1" {
				t.Errorf("missing device identity header")
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"deviceId": "device-1", "revision": revision, "policy": policy})
		case "POST /v1/agents/policy/applied":
			var body map[string]string
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil { t.Error(err) }
			if body["deviceId"] != "device-1" || body["revision"] != revision { t.Errorf("unexpected acknowledgment: %#v", body) }
			acknowledged = true
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true})
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	revisionGot, err := syncCloudPolicy(context.Background(), config.Credentials{
		ServerURL: server.URL, DeviceID: "device-1", AgentToken: "msh_dev_test-token",
	}, "")
	if err != nil { t.Fatal(err) }
	if revisionGot != revision { t.Fatalf("revision = %q, want %q", revisionGot, revision) }
	if !acknowledged { t.Fatal("expected applied acknowledgment after policy persistence") }
	saved, ok := config.LoadCloudPolicy("device-1")
	if !ok || saved.Revision != revision || saved.Policy.Mode != "full" {
		t.Fatalf("cloud policy was not persisted: %+v (ok=%v)", saved, ok)
	}
}

func TestSyncCloudPolicySkipsDuplicateAcknowledgment(t *testing.T) {
	t.Setenv("MYSHELL_AGENT_HOME", t.TempDir())
	const revision = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
	policy := config.DefaultPolicy()
	if err := config.SaveCloudPolicy("device-1", revision, policy); err != nil { t.Fatal(err) }
	acknowledgments := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			_ = json.NewEncoder(w).Encode(map[string]any{"deviceId": "device-1", "revision": revision, "policy": policy})
			return
		}
		acknowledgments++
		_ = json.NewEncoder(w).Encode(map[string]any{"ok": true})
	}))
	defer server.Close()
	got, err := syncCloudPolicy(context.Background(), config.Credentials{ServerURL: server.URL, DeviceID: "device-1", AgentToken: "msh_dev_test-token"}, revision)
	if err != nil { t.Fatal(err) }
	if got != revision { t.Fatalf("revision = %q, want %q", got, revision) }
	if acknowledgments != 0 { t.Fatalf("duplicate acknowledgment count = %d, want 0", acknowledgments) }
}

func TestSyncCloudPolicyRejectsDifferentDevice(t *testing.T) {
	t.Setenv("MYSHELL_AGENT_HOME", t.TempDir())
	acknowledged := false
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"deviceId": "device-other",
				"revision": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
				"policy": config.DefaultPolicy(),
			})
			return
		}
		acknowledged = true
	}))
	defer server.Close()
	_, err := syncCloudPolicy(context.Background(), config.Credentials{
		ServerURL: server.URL, DeviceID: "device-1", AgentToken: "msh_dev_test-token",
	}, "")
	if err == nil { t.Fatal("expected mismatched device policy to be rejected") }
	if acknowledged { t.Fatal("must not acknowledge a policy for another device") }
	if _, ok := config.LoadCloudPolicy("device-1"); ok { t.Fatal("must not persist a policy for another device") }
}

func TestSyncCloudPolicyDoesNotAcknowledgePersistenceFailure(t *testing.T) {
	root := t.TempDir()
	blockedHome := root + "/not-a-directory"
	if err := os.WriteFile(blockedHome, []byte("block"), 0o600); err != nil { t.Fatal(err) }
	t.Setenv("MYSHELL_AGENT_HOME", blockedHome)
	acknowledged := false
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"deviceId": "device-1",
				"revision": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
				"policy": config.DefaultPolicy(),
			})
			return
		}
		acknowledged = true
	}))
	defer server.Close()
	_, err := syncCloudPolicy(context.Background(), config.Credentials{
		ServerURL: server.URL, DeviceID: "device-1", AgentToken: "msh_dev_test-token",
	}, "")
	if err == nil { t.Fatal("expected policy persistence failure") }
	if acknowledged { t.Fatal("must not acknowledge when policy persistence fails") }
}
