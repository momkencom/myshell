package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestRelayWebSocketURLMatchesServerRoute(t *testing.T) {
	tests := []struct {
		name      string
		serverURL string
		want      string
	}{
		{name: "https", serverURL: "https://shell.momken.com", want: "wss://shell.momken.com/ws/agent"},
		{name: "http loopback", serverURL: "http://127.0.0.1:3000", want: "ws://127.0.0.1:3000/ws/agent"},
		{name: "explicit websocket base", serverURL: "wss://shell.momken.com", want: "wss://shell.momken.com/ws/agent"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := RelayWebSocketURL(tt.serverURL); got != tt.want {
				t.Fatalf("RelayWebSocketURL(%q) = %q, want %q", tt.serverURL, got, tt.want)
			}
		})
	}
}

func TestValidateServerURLBlocksSpoofedLocalhostAndCleartext(t *testing.T) {
	for _, bad := range []string{
		"http://localhost.evil.com",
		"http://127.0.0.1.nip.io",
		"http://shell.momken.com",
		"https://user:pass@shell.momken.com",
		"ftp://shell.momken.com",
	} {
		if _, err := ValidateServerURL(bad); err == nil {
			t.Fatalf("expected ValidateServerURL(%q) to fail", bad)
		}
	}
	for _, ok := range []string{
		"https://shell.momken.com",
		"http://127.0.0.1:3000",
		"http://localhost:3000",
		"http://[::1]:3000",
	} {
		if _, err := ValidateServerURL(ok); err != nil {
			t.Fatalf("expected ValidateServerURL(%q) to succeed, got %v", ok, err)
		}
	}
}

func TestIdentityLoadReadOnlyAndCorruptFailsClosed(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("MYSHELL_AGENT_HOME", dir)
	if _, err := LoadIdentity(); err == nil {
		t.Fatal("expected LoadIdentity to fail when identity.json does not exist")
	}
	corruptPath := filepath.Join(dir, "identity.json")
	if err := os.WriteFile(corruptPath, []byte("{corrupt"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadOrCreateIdentity(); err == nil {
		t.Fatal("expected LoadOrCreateIdentity to fail closed on corrupt identity.json")
	}
	raw, _ := os.ReadFile(corruptPath)
	if string(raw) != "{corrupt" {
		t.Fatalf("corrupt identity.json must not be silently overwritten, got %q", string(raw))
	}
}

func TestLoadPolicyUsesReadOnlyFallbackForCorruptOrUnknownPolicy(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("MYSHELL_AGENT_HOME", dir)
	policyPath := filepath.Join(dir, "policy.json")
	for _, invalid := range []string{"{corrupt", `{"mode":"unrestricted","shellEnabled":true}`} {
		if err := os.WriteFile(policyPath, []byte(invalid), 0o600); err != nil {
			t.Fatal(err)
		}
		got := LoadPolicy()
		if got.Mode != "read-only" || got.ShellEnabled {
			t.Fatalf("invalid policy must fall back to read-only, got %+v", got)
		}
	}
}

func TestStrictInputValidatorsAndEd25519Checks(t *testing.T) {
	if _, err := DecodeChallengeNonce("c2hvcnQ="); err == nil {
		t.Fatal("expected short challenge nonce (<16 bytes) to be rejected")
	}
	if _, err := DecodeChallengeNonce("AAAA\nBBBBBBBBBBBBBBBBBBBBBBBB"); err == nil {
		t.Fatal("expected challenge nonce with control char to be rejected")
	}
	if err := ValidateDeviceID("dev_123.ok"); err != nil {
		t.Fatalf("expected valid device ID, got %v", err)
	}
	if err := ValidateDeviceID("dev bad\x00"); err == nil {
		t.Fatal("expected invalid device ID with null/space to fail")
	}
	if err := ValidateSetupKey("bad"); err == nil {
		t.Fatal("expected too-short setup key to fail")
	}
	if _, err := ValidateServerURL("https://shell.momken.com?redirect=evil"); err == nil {
		t.Fatal("expected server URL with query string to fail")
	}
	dir := t.TempDir()
	t.Setenv("MYSHELL_AGENT_HOME", dir)
	id, err := LoadOrCreateIdentity()
	if err != nil {
		t.Fatal(err)
	}
	msgB64 := "MDEyMzQ1Njc4OWFiY2RlZg==" // 16 bytes
	sigB64, err := id.SignBase64(msgB64)
	if err != nil {
		t.Fatalf("SignBase64 failed: %v", err)
	}
	if !id.VerifyBase64(msgB64, sigB64) {
		t.Fatal("expected VerifyBase64 to succeed on valid signature")
	}
	if id.VerifyBase64(msgB64, "AAAA") {
		t.Fatal("expected VerifyBase64 to fail on bogus signature")
	}
	// Mismatched public/private key pair must fail signing.
	otherDir := t.TempDir()
	t.Setenv("MYSHELL_AGENT_HOME", otherDir)
	other, err := LoadOrCreateIdentity()
	if err != nil {
		t.Fatal(err)
	}
	mismatched := Identity{PublicKey: other.PublicKey, PrivateKey: id.PrivateKey}
	if _, err := mismatched.SignBase64(msgB64); err == nil {
		t.Fatal("expected SignBase64 to reject mismatched keypair")
	}
}
