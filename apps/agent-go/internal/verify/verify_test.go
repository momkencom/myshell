package verify

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"myshell/agent-go/internal/config"
	"myshell/agent-go/internal/qr"
)

func TestNormalizePairingCode(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"mshabcd1234", "MSH-ABCD-1234"},
		{"  abcd-1234 ", "MSH-ABCD-1234"},
		{"MSH-9X2K-4P7M", "MSH-9X2K-4P7M"},
		{"custom", "CUSTOM"},
	}
	for _, tc := range cases {
		if got := config.NormalizePairingCode(tc.in); got != tc.want {
			t.Fatalf("NormalizePairingCode(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestIdentitySignAndFingerprint(t *testing.T) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("GenerateKey failed: %v", err)
	}
	id := config.Identity{PublicKey: pub, PrivateKey: priv}
	fp := config.Fingerprint(pub)
	if !strings.HasPrefix(fp, "SHA256:") || len(strings.Split(fp, ":")) != 5 {
		t.Fatalf("unexpected fingerprint format: %q", fp)
	}
	nonce := make([]byte, 32)
	_, _ = rand.Read(nonce)
	nonceB64 := base64.StdEncoding.EncodeToString(nonce)
	sigB64, err := id.SignBase64(nonceB64)
	if err != nil {
		t.Fatalf("SignBase64 failed: %v", err)
	}
	sig, err := base64.StdEncoding.DecodeString(sigB64)
	if err != nil {
		t.Fatalf("decode signature failed: %v", err)
	}
	if !ed25519.Verify(pub, nonce, sig) {
		t.Fatal("ed25519 signature did not verify")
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

func TestWebVerificationAndChallengeFlow(t *testing.T) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("GenerateKey failed: %v", err)
	}
	id := config.Identity{PublicKey: pub, PrivateKey: priv}
	nonce := base64.StdEncoding.EncodeToString([]byte("test-challenge-nonce-0123456789!"))

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1/devices/verify/start":
			_ = json.NewEncoder(w).Encode(StartResult{
				VerificationID:       "ver_1",
				DeviceCode:           "devcode_1234567890abcdef",
				UserCode:             "MSH-TEST-1234",
				VerificationURL:      "https://shell.momken.com/verify-device?code=MSH-TEST-1234",
				QRPayload:            "https://shell.momken.com/verify-device?code=MSH-TEST-1234",
				PublicKeyFingerprint: config.Fingerprint(pub),
				ExpiresAt:            "2099-01-01T00:00:00Z",
				IntervalSeconds:      3,
			})
		case "/v1/devices/verify/poll":
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			if body["signature"] == "" {
				_ = json.NewEncoder(w).Encode(PollResult{
					Status:         "challenge_required",
					ChallengeNonce: nonce,
				})
				return
			}
			_ = json.NewEncoder(w).Encode(PollResult{
				Status:             "approved",
				DeviceID:           "dev_1",
				AgentToken:         "msh_dev_test_token",
				VerificationMethod: "web_url",
			})
		case "/v1/devices/key/challenge":
			_ = json.NewEncoder(w).Encode(ChallengeResult{
				ChallengeID:    "chg_1",
				ChallengeNonce: nonce,
			})
		case "/v1/devices/key/verify":
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			rawNonce, _ := base64.StdEncoding.DecodeString(nonce)
			rawSig, _ := base64.StdEncoding.DecodeString(body["signature"])
			if !ed25519.Verify(pub, rawNonce, rawSig) {
				w.WriteHeader(http.StatusUnauthorized)
				_ = json.NewEncoder(w).Encode(map[string]string{"error": "invalid-ed25519-signature"})
				return
			}
			_ = json.NewEncoder(w).Encode(KeyVerifyResult{
				Verified:             true,
				DeviceID:             "dev_1",
				PublicKeyFingerprint: config.Fingerprint(pub),
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	client := NewClient(srv.URL)
	start, err := client.StartWebVerification("node-1", "web_url", &id)
	if err != nil {
		t.Fatalf("StartWebVerification failed: %v", err)
	}
	if start.UserCode != "MSH-TEST-1234" {
		t.Fatalf("unexpected userCode: %q", start.UserCode)
	}

	poll1, err := client.PollWebVerification(start.DeviceCode, "")
	if err != nil || poll1.Status != "challenge_required" {
		t.Fatalf("expected challenge_required, got %+v err=%v", poll1, err)
	}
	sig, err := id.SignBase64(poll1.ChallengeNonce)
	if err != nil {
		t.Fatalf("SignBase64 failed: %v", err)
	}
	poll2, err := client.PollWebVerification(start.DeviceCode, sig)
	if err != nil || poll2.Status != "approved" || poll2.DeviceID != "dev_1" {
		t.Fatalf("expected approved poll, got %+v err=%v", poll2, err)
	}

	keyRes, err := client.PerformEd25519KeyChallenge("dev_1", id)
	if err != nil || !keyRes.Verified {
		t.Fatalf("PerformEd25519KeyChallenge failed: %+v err=%v", keyRes, err)
	}
}
