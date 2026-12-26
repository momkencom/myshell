package runtime

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"myshell/agent-go/internal/config"
)

func makeApprovalToken(signingKey string, deviceID string, toolName string, nonce string, expiresAt int64) string {
	payload, _ := json.Marshal(map[string]any{
		"deviceId":  deviceID,
		"toolName":  toolName,
		"nonce":     nonce,
		"expiresAt": expiresAt,
	})
	encodedPayload := base64.RawURLEncoding.EncodeToString(payload)
	mac := hmac.New(sha256.New, []byte(signingKey))
	mac.Write([]byte(encodedPayload))
	encodedSig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return encodedPayload + "." + encodedSig
}

func TestBrowserURLValidationBlocksPrivateAndMetadataTargets(t *testing.T) {
	t.Setenv("MYSHELL_ALLOW_LOCAL_BROWSER", "false")
	for _, raw := range []string{
		"http://127.0.0.1/",
		"http://10.0.0.1/",
		"http://172.16.0.1/",
		"http://192.168.1.1/",
		"http://169.254.169.254/",
		"http://metadata.google.internal/",
		"http://metadata/",
		"http://evil.metadata.google.internal/",
		"http://100.100.100.200/",
		"http://100.64.0.1/",
		"http://192.0.2.1/",
		"http://198.18.0.1/",
		"http://203.0.113.1/",
		"http://[::1]/",
		"http://[fd00:ec2::254]/",
		"http://[2001:db8::1]/",
	} {
		if err := validateBrowserURL(raw); err == nil || err.Error() != "ssrf-blocked-host" {
			t.Fatalf("expected SSRF block for %q, got %v", raw, err)
		}
	}
	if err := validateBrowserURL("https://8.8.8.8/"); err != nil {
		t.Fatalf("expected public IP to pass validation: %v", err)
	}
}

func TestBrowserURLLocalOverrideNeverAllowsMetadataOrLinkLocal(t *testing.T) {
	t.Setenv("MYSHELL_ALLOW_LOCAL_BROWSER", "true")
	if err := validateBrowserURL("http://127.0.0.1/"); err != nil {
		t.Fatalf("local browser override should permit loopback: %v", err)
	}
	if err := validateBrowserURL("http://printer.local/"); err != nil {
		t.Fatalf("local browser override should permit local hostnames: %v", err)
	}
	for _, raw := range []string{
		"http://169.254.169.254/",
		"http://metadata.google.internal/",
		"http://100.100.100.200/",
		"http://100.64.0.1/",
		"http://192.0.2.1/",
		"http://[fd00:ec2::254]/",
	} {
		if err := validateBrowserURL(raw); err == nil || err.Error() != "ssrf-blocked-host" {
			t.Fatalf("metadata and link-local destinations must remain blocked: %q => %v", raw, err)
		}
	}
}

func TestBrowserURLFailsClosedWhenDNSResolutionFails(t *testing.T) {
	t.Setenv("MYSHELL_ALLOW_LOCAL_BROWSER", "false")
	if err := validateBrowserURL("https://myshell-agent-test.invalid/"); err == nil || err.Error() != "browser-host-resolution-failed" {
		t.Fatalf("expected unresolved host to fail closed, got %v", err)
	}
}

func TestBrowserURLRejectsCredentialsAndNonHTTPProtocols(t *testing.T) {
	if err := validateBrowserURL("https://user:pass@example.com/"); err == nil {
		t.Fatal("expected URL credentials to be rejected")
	}
	if err := validateBrowserURL("ftp://example.com/"); err == nil || err.Error() != "unsupported-url-scheme" {
		t.Fatalf("expected unsupported scheme rejection, got %v", err)
	}
}

func TestResolveConfinedPath(t *testing.T) {
	root := t.TempDir()
	allowed := filepath.Join(root, "workspace")
	if err := os.MkdirAll(allowed, 0o755); err != nil {
		t.Fatal(err)
	}
	inside := filepath.Join(allowed, "notes.txt")
	if err := os.WriteFile(inside, []byte("ok"), 0o644); err != nil {
		t.Fatal(err)
	}

	got, err := ResolveConfinedPath(inside, []string{allowed})
	if err != nil {
		t.Fatalf("expected allowed path, got error: %v", err)
	}
	if !strings.HasSuffix(got, "notes.txt") {
		t.Fatalf("unexpected resolved path: %q", got)
	}

	outside := filepath.Join(allowed, "..", "secret.txt")
	if _, err := ResolveConfinedPath(outside, []string{allowed}); err == nil {
		t.Fatal("expected traversal path to be rejected")
	}

	if _, err := ResolveConfinedPath(inside, nil); err == nil {
		t.Fatal("expected empty allowedRoots to reject")
	}
}

func TestRedactSecrets(t *testing.T) {
	sample := "Authorization: Bearer super_secret_token_value_12345 key=msh_dev_abcdefghijkl1234"
	redacted, count := RedactSecrets(sample)
	if count < 2 {
		t.Fatalf("expected at least 2 redactions, got %d (%q)", count, redacted)
	}
	if strings.Contains(redacted, "super_secret_token_value_12345") || strings.Contains(redacted, "msh_dev_abcdefghijkl1234") {
		t.Fatalf("secret leaked in redacted output: %q", redacted)
	}
}

func TestVerifyApprovalTokenAndReplayRejection(t *testing.T) {
	key := HashAgentTokenForApproval("msh_dev_test_key")
	consumed := map[string]bool{}
	token := makeApprovalToken(key, "dev_1", "files.delete", "nonce-1", time.Now().Add(time.Minute).UnixMilli())

	if !VerifyApprovalToken(key, token, "dev_1", "files.delete", consumed) {
		t.Fatal("expected valid approval token to verify")
	}
	if VerifyApprovalToken(key, token, "dev_1", "files.delete", consumed) {
		t.Fatal("expected replayed approval token to be rejected")
	}
	expired := makeApprovalToken(key, "dev_1", "files.delete", "nonce-2", time.Now().Add(-time.Minute).UnixMilli())
	if VerifyApprovalToken(key, expired, "dev_1", "files.delete", consumed) {
		t.Fatal("expected expired approval token to be rejected")
	}
	if VerifyApprovalToken(key, token, "dev_2", "files.delete", map[string]bool{}) {
		t.Fatal("expected mismatched deviceId to be rejected")
	}
}

func TestFilesAndBackupAndSkillsLifecycle(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	workspace := filepath.Join(home, "ws")
	if err := os.MkdirAll(workspace, 0o755); err != nil {
		t.Fatal(err)
	}
	policy := config.DevicePolicy{
		Mode:               "full",
		ShellEnabled:       true,
		AllowedPaths:       []string{workspace},
		BlockedCommands:    []string{"rm"},
		RequireApprovalFor: []string{"destructive"},
	}

	target := filepath.Join(workspace, "hello.txt")
	wRes := Execute(ExecutionInput{ToolName: "files.write", Risk: "write", Policy: policy, Path: target, Content: "hello world"})
	if !wRes.Allowed {
		t.Fatalf("files.write failed: %+v", wRes)
	}
	eRes := Execute(ExecutionInput{ToolName: "files.edit", Risk: "write", Policy: policy, Path: target, OldText: "world", NewText: "myshell"})
	if !eRes.Allowed {
		t.Fatalf("files.edit failed: %+v", eRes)
	}
	rRes := Execute(ExecutionInput{ToolName: "files.read", Risk: "read", Policy: policy, Path: target})
	if !rRes.Allowed || !strings.Contains(rRes.Output, "hello myshell") {
		t.Fatalf("files.read unexpected: %+v", rRes)
	}
	lRes := Execute(ExecutionInput{ToolName: "files.list", Risk: "read", Policy: policy, Path: workspace})
	if !lRes.Allowed || !strings.Contains(lRes.Output, "hello.txt") {
		t.Fatalf("files.list unexpected: %+v", lRes)
	}

	// Destructive operation blocked without approval
	dBlocked := Execute(ExecutionInput{ToolName: "files.delete", Risk: "destructive", Policy: policy, Path: target, ApprovalGranted: false})
	if dBlocked.Allowed || dBlocked.Reason != "approval-required" {
		t.Fatalf("expected approval-required, got %+v", dBlocked)
	}

	// Encrypted backup create/verify/prune uses the same MSHBK1+scrypt+AES-GCM format as TypeScript.
	backupRoot := filepath.Join(home, "backups")
	t.Setenv("MYSHELL_BACKUP_DIR", backupRoot)
	backupKey := "test-backup-encryption-key-2026"
	archiveName := "snap.tar.gz.enc"
	createPayload, _ := json.Marshal(map[string]any{
		"engine": "filesystem",
		"archiveName": archiveName,
		"targetPath": target,
		"encryptionKey": backupKey,
	})
	bCreate := Execute(ExecutionInput{ToolName: "backup.create", Risk: "write", Policy: policy, Path: target, Content: string(createPayload)})
	if !bCreate.Allowed || !strings.Contains(bCreate.Output, `"encrypted":true`) || !strings.Contains(bCreate.Output, "checksumSha256") {
		t.Fatalf("backup.create failed: %+v", bCreate)
	}
	archivePath := filepath.Join(backupRoot, archiveName)
	archiveBytes, err := os.ReadFile(archivePath)
	if err != nil { t.Fatalf("encrypted archive missing: %v", err) }
	if len(archiveBytes) < 50 || string(archiveBytes[:6]) != "MSHBK1" || bytes.Contains(archiveBytes, []byte("hello myshell")) {
		t.Fatal("backup archive is not encrypted in the expected format")
	}
	verifyPayload, _ := json.Marshal(map[string]any{"archiveName": archiveName, "encryptionKey": backupKey})
	bVerify := Execute(ExecutionInput{ToolName: "backup.verify", Risk: "read", Policy: policy, Content: string(verifyPayload)})
	if !bVerify.Allowed || !strings.Contains(bVerify.Output, `"verified":true`) {
		t.Fatalf("backup.verify failed: %+v", bVerify)
	}
	wrongKeyPayload, _ := json.Marshal(map[string]any{"archiveName": archiveName, "encryptionKey": "wrong-backup-key-2026"})
	wrongKey := Execute(ExecutionInput{ToolName: "backup.verify", Risk: "read", Policy: policy, Content: string(wrongKeyPayload)})
	if wrongKey.Allowed || wrongKey.Reason != "archive-auth-tag-or-key-mismatch" {
		t.Fatalf("backup.verify must reject an incorrect key: %+v", wrongKey)
	}
	prunePayload, _ := json.Marshal(map[string]any{"archiveNames": []string{archiveName}})
	bPrune := Execute(ExecutionInput{ToolName: "backup.prune", Risk: "destructive", Policy: policy, Content: string(prunePayload), ApprovalGranted: true})
	if !bPrune.Allowed {
		t.Fatalf("backup.prune failed: %+v", bPrune)
	}
	if _, err := os.Stat(archivePath); !os.IsNotExist(err) {
		t.Fatalf("backup.prune did not remove the archive: %v", err)
	}

	// Skills install/list/load/uninstall
	sInst := Execute(ExecutionInput{ToolName: "skills.install", Risk: "write", Policy: policy, Query: "demo-skill", Content: `{"content":"# Demo Skill"}`})
	if !sInst.Allowed {
		t.Fatalf("skills.install failed: %+v", sInst)
	}
	sList := Execute(ExecutionInput{ToolName: "skills.list", Risk: "read", Policy: policy})
	if !sList.Allowed || !strings.Contains(sList.Output, "demo-skill") {
		t.Fatalf("skills.list failed: %+v", sList)
	}
	sLoad := Execute(ExecutionInput{ToolName: "skills.load", Risk: "read", Policy: policy, Query: "demo-skill"})
	if !sLoad.Allowed || !strings.Contains(sLoad.Output, "# Demo Skill") {
		t.Fatalf("skills.load failed: %+v", sLoad)
	}
	sUn := Execute(ExecutionInput{ToolName: "skills.uninstall", Risk: "write", Policy: policy, Query: "demo-skill"})
	if !sUn.Allowed {
		t.Fatalf("skills.uninstall failed: %+v", sUn)
	}

	// Delete file with approval
	dOk := Execute(ExecutionInput{ToolName: "files.delete", Risk: "destructive", Policy: policy, Path: target, ApprovalGranted: true})
	if !dOk.Allowed {
		t.Fatalf("files.delete failed: %+v", dOk)
	}
}

func TestSQLiteBackupCreatesEncryptedConsistentSnapshot(t *testing.T) {
	home := t.TempDir()
	workspace := filepath.Join(home, "workspace")
	if err := os.MkdirAll(workspace, 0o700); err != nil { t.Fatal(err) }
	source := filepath.Join(workspace, "source.sqlite")
	db, err := sql.Open("sqlite", source)
	if err != nil { t.Fatal(err) }
	if _, err := db.Exec("CREATE TABLE items (id INTEGER PRIMARY KEY, value TEXT); INSERT INTO items(value) VALUES ('snapshot-value')"); err != nil {
		_ = db.Close()
		t.Fatalf("create sqlite fixture: %v", err)
	}
	if err := db.Close(); err != nil { t.Fatal(err) }

	t.Setenv("MYSHELL_BACKUP_DIR", filepath.Join(home, "backup-root"))
	key := "sqlite-backup-encryption-key-2026"
	payload, _ := json.Marshal(map[string]any{
		"engine": "sqlite",
		"archiveName": "sqlite-snapshot.tar.gz.enc",
		"targetPath": source,
		"encryptionKey": key,
	})
	policy := config.DevicePolicy{Mode: "full", AllowedPaths: []string{workspace}}
	created := Execute(ExecutionInput{ToolName: "backup.create", Risk: "write", Policy: policy, Content: string(payload)})
	if !created.Allowed {
		t.Fatalf("SQLite backup creation failed: %+v", created)
	}
	verifyPayload, _ := json.Marshal(map[string]any{"archiveName": "sqlite-snapshot.tar.gz.enc", "encryptionKey": key})
	verified := Execute(ExecutionInput{ToolName: "backup.verify", Risk: "read", Policy: policy, Content: string(verifyPayload)})
	if !verified.Allowed || !strings.Contains(verified.Output, `"verified":true`) {
		t.Fatalf("SQLite backup verification failed: %+v", verified)
	}
}

func TestResolveConfinedPathRejectsSymlinkWithMissingNestedParents(t *testing.T) {
	root := t.TempDir()
	allowed := filepath.Join(root, "workspace")
	outside := filepath.Join(root, "outside")
	if err := os.MkdirAll(allowed, 0o755); err != nil { t.Fatal(err) }
	if err := os.MkdirAll(outside, 0o755); err != nil { t.Fatal(err) }
	link := filepath.Join(allowed, "linked")
	if err := os.Symlink(outside, link); err != nil {
		t.Skipf("symlink unavailable: %v", err)
	}
	requested := filepath.Join(link, "not-created", "nested", "payload.txt")
	if _, err := ResolveConfinedPath(requested, []string{allowed}); err == nil {
		t.Fatal("expected symlink escape through missing nested parents to be rejected")
	}
}

func TestResolveConfinedPathAllowsMissingNestedPathInsideRoot(t *testing.T) {
	root := t.TempDir()
	allowed := filepath.Join(root, "workspace")
	if err := os.MkdirAll(allowed, 0o755); err != nil { t.Fatal(err) }
	requested := filepath.Join(allowed, "new", "nested", "payload.txt")
	got, err := ResolveConfinedPath(requested, []string{allowed})
	if err != nil { t.Fatalf("expected nested path under allowed root, got %v", err) }
	if got != requested { t.Fatalf("resolved path mismatch: got %q want %q", got, requested) }
}

func TestValidateCommandEnforcesBlockedAndAllowedRules(t *testing.T) {
	policy := config.DevicePolicy{
		ShellEnabled: true,
		BlockedCommands: []string{"rm"},
		AllowedCommands: []string{"git status"},
	}
	cases := []struct{ command, want string }{
		{"rm -rf workspace", "command-blocked-by-policy"},
		{"/usr/bin/rm -rf workspace", "command-blocked-by-policy"},
		{"git status --short", ""},
		{"/usr/bin/git status --short", ""},
		{"git commit -m test", "command-not-allowlisted"},
		{"echo safe && rm -rf workspace", "shell-metacharacters-not-allowed"},
		{"", "command-required"},
	}
	for _, tc := range cases {
		if got := validateCommand(policy, tc.command); got != tc.want {
			t.Errorf("validateCommand(%q) = %q, want %q", tc.command, got, tc.want)
		}
	}
}

func TestApprovalRequirementAppliesToHigherRiskLevels(t *testing.T) {
	policy := config.DevicePolicy{RequireApprovalFor: []string{"destructive"}}
	if !requiresApproval(policy, "privileged") {
		t.Fatal("privileged operations must inherit destructive approval requirements")
	}
	if requiresApproval(policy, "write") {
		t.Fatal("write operations must not inherit destructive approval requirements")
	}
	if !requiresApproval(policy, "unknown") {
		t.Fatal("unknown risk must fail closed")
	}
}

func TestProxyRequestHonorsMethodHeadersAndBody(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			t.Errorf("method = %s, want POST", r.Method)
		}
		if r.Header.Get("X-MyShell-Test") != "present" {
			t.Errorf("expected forwarded test header")
		}
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Errorf("read body: %v", err)
		}
		if string(body) != "payload" {
			t.Errorf("body = %q, want payload", string(body))
		}
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte("created"))
	}))
	defer server.Close()

	payload, err := json.Marshal(map[string]any{
		"method": "POST",
		"headers": map[string]string{"X-MyShell-Test": "present"},
		"body": "payload",
	})
	if err != nil { t.Fatal(err) }
	res := proxyRequest(server.URL, string(payload))
	if !res.Allowed || !strings.Contains(res.Output, `"status":201`) || !strings.Contains(res.Output, "created") {
		t.Fatalf("proxy request failed: %+v", res)
	}
}

func TestExecuteEnforcesReadOnlyModeForAllWriteTools(t *testing.T) {
	root := t.TempDir()
	policy := config.DevicePolicy{
		Mode: "read-only",
		ShellEnabled: true,
		AllowedPaths: []string{root},
	}
	write := Execute(ExecutionInput{
		ToolName: "files.write",
		Risk: "write",
		Policy: policy,
		Path: filepath.Join(root, "blocked.txt"),
		Content: "must not be written",
	})
	if write.Allowed || write.Reason != "read-only" {
		t.Fatalf("expected read-only denial, got %+v", write)
	}
	if _, err := os.Stat(filepath.Join(root, "blocked.txt")); !os.IsNotExist(err) {
		t.Fatal("read-only policy must not create files")
	}
}

func TestExecuteTunnelOpenAcceptsGatewayTargetPortPayload(t *testing.T) {
	port, closeServer := startTunnelEcho(t)
	defer closeServer()
	manager := NewTunnelManager()
	payload, _ := json.Marshal(map[string]any{
		"tunnelId": "tun-runtime1",
		"targetHost": "127.0.0.1",
		"targetPort": port,
		"ttlMinutes": 5,
	})
	result := Execute(ExecutionInput{
		ToolName: "tunnel.open",
		ToolGroup: "tunnels",
		Risk: "write",
		Policy: config.DevicePolicy{Mode: "full", ShellEnabled: true},
		Content: string(payload),
		TunnelManager: manager,
	})
	if !result.Allowed { t.Fatalf("gateway-shaped tunnel.open was rejected: %+v", result) }
	if !strings.Contains(result.Output, `"targetPort":`) { t.Fatalf("tunnel.open response missing targetPort: %s", result.Output) }
	manager.CloseAll()
}
