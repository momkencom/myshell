package updater

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"myshell/agent-go/internal/config"
)

func TestSelfUpdateVerifiesChecksumAndReplacesBinary(t *testing.T) {
	artifact := "myshell-agent-" + config.DetectPlatform() + "-" + config.DetectArch()
	payload := []byte("#!/bin/sh\necho upgraded\n")
	sum := sha256.Sum256(payload)
	hexSum := hex.EncodeToString(sum[:])

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/install/releases/SHA256SUMS.txt":
			_, _ = w.Write([]byte(hexSum + "  " + artifact + "\n"))
		case "/install/releases/" + artifact:
			_, _ = w.Write(payload)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	target := filepath.Join(t.TempDir(), "myshell-agent")
	if err := os.WriteFile(target, []byte("old-binary"), 0o755); err != nil {
		t.Fatal(err)
	}

	res, err := SelfUpdate(srv.URL, target, false)
	if err != nil {
		t.Fatalf("SelfUpdate failed: %v", err)
	}
	if res.SHA256 != hexSum {
		t.Fatalf("unexpected sha256: got %s want %s", res.SHA256, hexSum)
	}
	got, err := os.ReadFile(target)
	if err != nil || string(got) != string(payload) {
		t.Fatalf("binary not replaced cleanly: %q err=%v", string(got), err)
	}
}

func TestSelfUpdateRejectsChecksumMismatch(t *testing.T) {
	artifact := "myshell-agent-" + config.DetectPlatform() + "-" + config.DetectArch()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/install/releases/SHA256SUMS.txt":
			_, _ = w.Write([]byte(strings.Repeat("0", 64) + "  " + artifact + "\n"))
		case "/install/releases/" + artifact:
			_, _ = w.Write([]byte("tampered-binary"))
		}
	}))
	defer srv.Close()

	target := filepath.Join(t.TempDir(), "myshell-agent")
	if err := os.WriteFile(target, []byte("original"), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := SelfUpdate(srv.URL, target, false); err == nil || !strings.Contains(err.Error(), "sha256 mismatch") {
		t.Fatalf("expected sha256 mismatch error, got %v", err)
	}
	got, _ := os.ReadFile(target)
	if string(got) != "original" {
		t.Fatalf("original binary must remain untouched on mismatch, got %q", string(got))
	}
}

func TestValidateUpdateURLRejectsSpoofedLocalhost(t *testing.T) {
	if _, err := validateUpdateURL("http://localhost.evil.com"); err == nil {
		t.Fatal("expected spoofed localhost HTTP URL to be rejected")
	}
	if !isSafeVersionTag("v1.2.3-rc.1") || isSafeVersionTag("1.2.3;evil") {
		t.Fatal("unexpected version tag validation result")
	}
}

func TestSelfUpdateFromSourceRequiresChecksumEntry(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/install/releases/SHA256SUMS.txt":
			_, _ = w.Write([]byte(""))
		case "/install/releases/myshell-agent-go-src.tar.gz":
			_, _ = w.Write([]byte("fake-tarball"))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	target := filepath.Join(t.TempDir(), "myshell-agent")
	if _, err := SelfUpdate(srv.URL, target, true); err == nil || !strings.Contains(err.Error(), "missing sha256") {
		t.Fatalf("expected missing sha256 error for source update, got %v", err)
	}
}
