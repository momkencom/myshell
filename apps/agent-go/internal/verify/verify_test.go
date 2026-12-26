package verify

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"myshell/agent-go/internal/config"
	"myshell/agent-go/internal/qr"
)

func generateTestIdentity(t *testing.T) config.Identity {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("GenerateKey failed: %v", err)
	}
	return config.Identity{PublicKey: pub, PrivateKey: priv}
}

func randomNonceBase64(t *testing.T) ([]byte, string) {
	t.Helper()
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		t.Fatalf("rand.Read failed: %v", err)
	}
	return raw, base64.StdEncoding.EncodeToString(raw)
}

func TestNormalizePairingCode(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"2hyd3djd3", "2HYD-3DJD3"},
		{"  2HYD-3DJD3 ", "2HYD-3DJD3"},
		{"abcd1234", "ABCD-1234"},
		{"  abcd-1234 ", "ABCD-1234"},
		{"mshabcd1234", "MSH-ABCD-1234"},
		{"MSH-9X2K-4P7M", "MSH-9X2K-4P7M"},
		{"custom", "CUSTOM"},
	}
	for _, tc := range cases {
		if got := config.NormalizePairingCode(tc.in); got != tc.want {
			t.Fatalf("NormalizePairingCode(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestIdentitySignFingerprintAndPersistence(t *testing.T) {
	home := t.TempDir()
	t.Setenv("MYSHELL_AGENT_HOME", home)

	id1, err := config.LoadOrCreateIdentity()
	if err != nil {
		t.Fatalf("LoadOrCreateIdentity create failed: %v", err)
	}
	id2, err := config.LoadOrCreateIdentity()
	if err != nil {
		t.Fatalf("LoadOrCreateIdentity reload failed: %v", err)
	}
	if id1.PublicKeyBase64() != id2.PublicKeyBase64() {
		t.Fatal("expected reloaded identity to match persisted public key")
	}

	info, err := os.Stat(filepath.Join(home, "identity.json"))
	if err != nil {
		t.Fatalf("stat identity.json failed: %v", err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("expected identity.json mode 0600, got %o", info.Mode().Perm())
	}

	fp := config.Fingerprint(id1.PublicKey)
	if !strings.HasPrefix(fp, "SHA256:") || len(strings.Split(fp, ":")) != 5 {
		t.Fatalf("unexpected fingerprint format: %q", fp)
	}
	other := generateTestIdentity(t)
	if config.Fingerprint(other.PublicKey) == fp {
		t.Fatal("expected distinct fingerprints for distinct Ed25519 keys")
	}

	rawNonce, nonceB64 := randomNonceBase64(t)
	sigB64, err := id1.SignBase64(nonceB64)
	if err != nil {
		t.Fatalf("SignBase64 failed: %v", err)
	}
	sig, err := base64.StdEncoding.DecodeString(sigB64)
	if err != nil {
		t.Fatalf("decode signature failed: %v", err)
	}
	if !ed25519.Verify(id1.PublicKey, rawNonce, sig) {
		t.Fatal("ed25519 signature did not verify")
	}
	if ed25519.Verify(other.PublicKey, rawNonce, sig) {
		t.Fatal("ed25519 signature must not verify under a different public key")
	}
	if _, err := id1.SignBase64("!!!not-valid-base64!!!"); err == nil {
		t.Fatal("expected SignBase64 to fail on invalid base64 nonce")
	}
}

func TestQRTerminalRendering(t *testing.T) {
	out := qr.RenderTerminal("https://shell.momken.com/verify-device?code=MSH-ABCD-1234")
	if out == "" {
		t.Fatal("expected non-empty QR terminal output")
	}
	if !strings.Contains(out, "\n") {
		t.Fatal("expected multiline QR output")
	}
	tooLong := strings.Repeat("a", 200)
	if got := qr.RenderTerminal(tooLong); got != "" {
		t.Fatalf("expected empty output for oversized payload, got %d bytes", len(got))
	}
}

func TestPerformEd25519KeyChallenge(t *testing.T) {
	t.Run("valid signature verifies and sends expected payload", func(t *testing.T) {
		id := generateTestIdentity(t)
		rawNonce, nonceB64 := randomNonceBase64(t)
		var sawChallenge, sawVerify bool
		var consumed atomic.Bool

		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			switch r.URL.Path {
			case "/v1/devices/key/challenge":
				var body map[string]string
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					t.Errorf("decode challenge body: %v", err)
				}
				if body["deviceId"] != "dev_42" || body["publicKey"] != id.PublicKeyBase64() {
					t.Errorf("unexpected challenge payload: %+v", body)
				}
				sawChallenge = true
				_ = json.NewEncoder(w).Encode(ChallengeResult{
					ChallengeID:          "chg_42",
					ChallengeNonce:       nonceB64,
					PublicKeyFingerprint: config.Fingerprint(id.PublicKey),
				})
			case "/v1/devices/key/verify":
				if consumed.Swap(true) {
					w.WriteHeader(http.StatusBadRequest)
					_ = json.NewEncoder(w).Encode(map[string]string{"error": "challenge-invalid-or-expired"})
					return
				}
				var body map[string]string
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					t.Errorf("decode verify body: %v", err)
				}
				if body["challengeId"] != "chg_42" {
					t.Errorf("unexpected challengeId: %q", body["challengeId"])
				}
				rawSig, err := base64.StdEncoding.DecodeString(body["signature"])
				if err != nil || !ed25519.Verify(id.PublicKey, rawNonce, rawSig) {
					w.WriteHeader(http.StatusUnauthorized)
					_ = json.NewEncoder(w).Encode(map[string]string{"error": "invalid-ed25519-signature"})
					return
				}
				sawVerify = true
				_ = json.NewEncoder(w).Encode(KeyVerifyResult{
					Verified:             true,
					DeviceID:             "dev_42",
					PublicKeyFingerprint: config.Fingerprint(id.PublicKey),
					VerifiedAt:           "2026-12-25T12:00:00Z",
				})
			default:
				w.WriteHeader(http.StatusNotFound)
			}
		}))
		defer srv.Close()

		client := NewClient(srv.URL)
		res, err := client.PerformEd25519KeyChallenge("dev_42", id)
		if err != nil {
			t.Fatalf("PerformEd25519KeyChallenge failed: %v", err)
		}
		if !sawChallenge || !sawVerify {
			t.Fatalf("expected both challenge and verify calls (challenge=%v verify=%v)", sawChallenge, sawVerify)
		}
		if !res.Verified || res.DeviceID != "dev_42" || res.PublicKeyFingerprint != config.Fingerprint(id.PublicKey) {
			t.Fatalf("unexpected key verify result: %+v", res)
		}

		// Second call against the same consumed challenge must fail.
		if _, err := client.PerformEd25519KeyChallenge("dev_42", id); err == nil || !strings.Contains(err.Error(), "challenge-invalid-or-expired") {
			t.Fatalf("expected replay error, got %v", err)
		}
	})

	t.Run("server rejects mismatched signing key", func(t *testing.T) {
		registered := generateTestIdentity(t)
		attacker := generateTestIdentity(t)
		rawNonce, nonceB64 := randomNonceBase64(t)

		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			switch r.URL.Path {
			case "/v1/devices/key/challenge":
				_ = json.NewEncoder(w).Encode(ChallengeResult{
					ChallengeID:    "chg_mismatch",
					ChallengeNonce: nonceB64,
				})
			case "/v1/devices/key/verify":
				var body map[string]string
				_ = json.NewDecoder(r.Body).Decode(&body)
				rawSig, _ := base64.StdEncoding.DecodeString(body["signature"])
				if !ed25519.Verify(registered.PublicKey, rawNonce, rawSig) {
					w.WriteHeader(http.StatusUnauthorized)
					_ = json.NewEncoder(w).Encode(map[string]string{"error": "invalid-ed25519-signature"})
					return
				}
				_ = json.NewEncoder(w).Encode(KeyVerifyResult{Verified: true})
			}
		}))
		defer srv.Close()

		_, err := NewClient(srv.URL).PerformEd25519KeyChallenge("dev_42", attacker)
		if err == nil || !strings.Contains(err.Error(), "invalid-ed25519-signature") {
			t.Fatalf("expected invalid-ed25519-signature, got %v", err)
		}
	})

	t.Run("challenge endpoint error surfaces cleanly", func(t *testing.T) {
		id := generateTestIdentity(t)
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusBadRequest)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": "device-has-no-bound-public-key"})
		}))
		defer srv.Close()

		_, err := NewClient(srv.URL).PerformEd25519KeyChallenge("dev_nokey", id)
		if err == nil || !strings.Contains(err.Error(), "device-has-no-bound-public-key") {
			t.Fatalf("expected device-has-no-bound-public-key, got %v", err)
		}
	})

	t.Run("malformed challenge nonce fails before verify call", func(t *testing.T) {
		id := generateTestIdentity(t)
		var verifyCalled atomic.Bool
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			if r.URL.Path == "/v1/devices/key/challenge" {
				_ = json.NewEncoder(w).Encode(ChallengeResult{
					ChallengeID:    "chg_bad",
					ChallengeNonce: "***invalid-base64***",
				})
				return
			}
			verifyCalled.Store(true)
			w.WriteHeader(http.StatusInternalServerError)
		}))
		defer srv.Close()

		if _, err := NewClient(srv.URL).PerformEd25519KeyChallenge("dev_bad", id); err == nil {
			t.Fatal("expected decode error for malformed challenge nonce")
		}
		if verifyCalled.Load() {
			t.Fatal("verify endpoint must not be called when challenge nonce is invalid")
		}
	})

	t.Run("rejects fingerprint mismatch and expired challenge before signing", func(t *testing.T) {
		id := generateTestIdentity(t)
		other := generateTestIdentity(t)
		_, nonceB64 := randomNonceBase64(t)
		var verifyCalled atomic.Bool
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			if r.URL.Path == "/v1/devices/key/challenge" {
				_ = json.NewEncoder(w).Encode(ChallengeResult{
					ChallengeID:          "chg_fp_bad",
					ChallengeNonce:       nonceB64,
					PublicKeyFingerprint: config.Fingerprint(other.PublicKey),
				})
				return
			}
			verifyCalled.Store(true)
			w.WriteHeader(http.StatusInternalServerError)
		}))
		defer srv.Close()
		if _, err := NewClient(srv.URL).PerformEd25519KeyChallenge("dev_fp", id); err == nil || !strings.Contains(err.Error(), "fingerprint") {
			t.Fatalf("expected fingerprint mismatch error, got %v", err)
		}
		if verifyCalled.Load() {
			t.Fatal("verify endpoint must not be called on fingerprint mismatch")
		}

		expSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(ChallengeResult{
				ChallengeID:    "chg_exp",
				ChallengeNonce: nonceB64,
				ExpiresAt:      time.Now().UTC().Add(-2 * time.Minute).Format(time.RFC3339),
			})
		}))
		defer expSrv.Close()
		if _, err := NewClient(expSrv.URL).PerformEd25519KeyChallenge("dev_exp", id); err == nil || !strings.Contains(err.Error(), "expired") {
			t.Fatalf("expected expired challenge error, got %v", err)
		}
	})
}

func TestWaitForApprovalPolling(t *testing.T) {
	t.Run("retries pending and transient 500 then signs challenge and approves", func(t *testing.T) {
		id := generateTestIdentity(t)
		rawNonce, nonceB64 := randomNonceBase64(t)
		var attempts atomic.Int32
		var ticks atomic.Int32

		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/v1/devices/verify/poll" {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			if body["deviceCode"] != "devcode_poll_ok" {
				t.Errorf("unexpected deviceCode: %q", body["deviceCode"])
			}

			w.Header().Set("Content-Type", "application/json")
			if sig := body["signature"]; sig != "" {
				rawSig, err := base64.StdEncoding.DecodeString(sig)
				if err != nil || !ed25519.Verify(id.PublicKey, rawNonce, rawSig) {
					w.WriteHeader(http.StatusUnauthorized)
					_ = json.NewEncoder(w).Encode(map[string]string{"error": "invalid-ed25519-signature"})
					return
				}
				_ = json.NewEncoder(w).Encode(PollResult{
					Status:             "approved",
					DeviceID:           "dev_ok",
					AgentToken:         "msh_dev_ok",
					VerificationMethod: "qr_code",
				})
				return
			}

			switch attempts.Add(1) {
			case 1:
				_ = json.NewEncoder(w).Encode(PollResult{Status: "pending"})
			case 2:
				w.WriteHeader(http.StatusInternalServerError)
				_ = json.NewEncoder(w).Encode(map[string]string{"error": "temporary-failure"})
			default:
				_ = json.NewEncoder(w).Encode(PollResult{
					Status:         "challenge_required",
					ChallengeNonce: nonceB64,
				})
			}
		}))
		defer srv.Close()

		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()

		res, err := NewClient(srv.URL).WaitForApproval(ctx, "devcode_poll_ok", 10*time.Millisecond, &id, func() {
			ticks.Add(1)
		})
		if err != nil {
			t.Fatalf("WaitForApproval failed: %v", err)
		}
		if res.Status != "approved" || res.DeviceID != "dev_ok" || res.AgentToken != "msh_dev_ok" {
			t.Fatalf("unexpected approval result: %+v", res)
		}
		if ticks.Load() < 3 {
			t.Fatalf("expected at least 3 poll ticks, got %d", ticks.Load())
		}
	})

	t.Run("approves directly without Ed25519 challenge", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(PollResult{
				Status:             "approved",
				DeviceID:           "dev_direct",
				AgentToken:         "msh_dev_direct",
				VerificationMethod: "web_url",
			})
		}))
		defer srv.Close()

		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()

		res, err := NewClient(srv.URL).WaitForApproval(ctx, "devcode_direct", 10*time.Millisecond, nil, nil)
		if err != nil {
			t.Fatalf("WaitForApproval direct approve failed: %v", err)
		}
		if res.DeviceID != "dev_direct" {
			t.Fatalf("unexpected deviceId: %q", res.DeviceID)
		}
	})

	t.Run("fails when challenge_required arrives without identity", func(t *testing.T) {
		_, nonceB64 := randomNonceBase64(t)
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(PollResult{
				Status:         "challenge_required",
				ChallengeNonce: nonceB64,
			})
		}))
		defer srv.Close()

		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()

		_, err := NewClient(srv.URL).WaitForApproval(ctx, "devcode_noid", 10*time.Millisecond, nil, nil)
		if err == nil || !strings.Contains(err.Error(), "ed25519-identity-required-for-challenge") {
			t.Fatalf("expected missing identity error, got %v", err)
		}
	})

	t.Run("surfaces rejected signature error immediately during challenge poll", func(t *testing.T) {
		id := generateTestIdentity(t)
		_, nonceB64 := randomNonceBase64(t)
		var pollCount atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			pollCount.Add(1)
			if body["signature"] == "" {
				_ = json.NewEncoder(w).Encode(PollResult{
					Status:         "challenge_required",
					ChallengeNonce: nonceB64,
				})
				return
			}
			w.WriteHeader(http.StatusUnauthorized)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": "invalid-ed25519-signature"})
		}))
		defer srv.Close()

		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()

		_, err := NewClient(srv.URL).WaitForApproval(ctx, "devcode_badsig", 10*time.Millisecond, &id, nil)
		if err == nil || !strings.Contains(err.Error(), "invalid-ed25519-signature") {
			t.Fatalf("expected invalid-ed25519-signature, got %v", err)
		}
		if pollCount.Load() != 2 {
			t.Fatalf("expected exactly 2 poll calls before failing, got %d", pollCount.Load())
		}
	})

	for _, tc := range []struct {
		status  string
		wantErr string
	}{
		{"denied", "denied"},
		{"expired", "expired"},
		{"consumed", "already been consumed"},
	} {
		t.Run("handles terminal status "+tc.status, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				_ = json.NewEncoder(w).Encode(PollResult{Status: tc.status})
			}))
			defer srv.Close()

			ctx, cancel := context.WithTimeout(context.Background(), time.Second)
			defer cancel()

			_, err := NewClient(srv.URL).WaitForApproval(ctx, "devcode_term", 10*time.Millisecond, nil, nil)
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("expected error containing %q, got %v", tc.wantErr, err)
			}
		})
	}

	t.Run("returns timeout error when context deadline expires", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(PollResult{Status: "pending"})
		}))
		defer srv.Close()

		ctx, cancel := context.WithTimeout(context.Background(), 40*time.Millisecond)
		defer cancel()

		_, err := NewClient(srv.URL).WaitForApproval(ctx, "devcode_timeout", 15*time.Millisecond, nil, nil)
		if err == nil || !strings.Contains(err.Error(), "timed out") {
			t.Fatalf("expected timeout error, got %v", err)
		}
	})
}

func TestEnrollmentMethods(t *testing.T) {
	id := generateTestIdentity(t)
	var sawAuthHeader string
	var sawNormalizedCode string
	var sawSetupKey string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		var body map[string]string
		_ = json.NewDecoder(r.Body).Decode(&body)
		switch r.URL.Path {
		case "/v1/agents/enroll":
			sawNormalizedCode = body["code"]
			_ = json.NewEncoder(w).Encode(map[string]any{
				"device":     map[string]string{"id": "dev_pair", "name": "node-pair"},
				"agentToken": "msh_dev_pair",
			})
		case "/v1/devices/enroll/setup-key":
			sawSetupKey = body["setupKey"]
			_ = json.NewEncoder(w).Encode(map[string]any{
				"device":     map[string]string{"id": "dev_setup", "name": "node-setup"},
				"agentToken": "msh_dev_setup",
			})
		case "/v1/devices/enroll/token":
			sawAuthHeader = r.Header.Get("Authorization")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"verified": true,
				"device":   map[string]string{"id": "dev_tok", "name": "node-tok"},
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	client := NewClient(srv.URL)
	pairRes, err := client.EnrollWithPairingCode("2hyd3djd3", "node-pair", &id)
	if err != nil || pairRes.Device.ID != "dev_pair" {
		t.Fatalf("EnrollWithPairingCode failed: %+v err=%v", pairRes, err)
	}
	if sawNormalizedCode != "2HYD-3DJD3" {
		t.Fatalf("expected normalized code 2HYD-3DJD3, got %q", sawNormalizedCode)
	}
	if sawAuthHeader != "Bearer msh_dev_pair" {
		t.Fatalf("expected follow-up token binding Bearer header, got %q", sawAuthHeader)
	}

	setupRes, err := client.EnrollWithSetupKey("  msh_setup_secret  ", "node-setup", &id, "1.0.0-go")
	if err != nil || setupRes.Device.ID != "dev_setup" {
		t.Fatalf("EnrollWithSetupKey failed: %+v err=%v", setupRes, err)
	}
	if sawSetupKey != "msh_setup_secret" {
		t.Fatalf("expected trimmed setup key, got %q", sawSetupKey)
	}

	tokRes, err := client.VerifyHeadlessToken("msh_dev_direct", &id)
	if err != nil || !tokRes.Verified || tokRes.AgentToken != "msh_dev_direct" {
		t.Fatalf("VerifyHeadlessToken failed: %+v err=%v", tokRes, err)
	}
}
