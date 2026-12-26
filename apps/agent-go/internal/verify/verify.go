package verify

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"myshell/agent-go/internal/config"
)

type Client struct {
	ServerURL string
	HTTP      *http.Client
}

func NewClient(serverURL string) *Client {
	return &Client{
		ServerURL: config.NormalizeServerURL(serverURL),
		HTTP:      &http.Client{Timeout: 20 * time.Second},
	}
}

type StartResult struct {
	VerificationID       string `json:"verificationId"`
	DeviceCode           string `json:"deviceCode"`
	UserCode             string `json:"userCode"`
	VerificationURL      string `json:"verificationUrl"`
	QRPayload            string `json:"qrPayload"`
	PublicKeyFingerprint string `json:"publicKeyFingerprint"`
	ChallengeNonce       string `json:"challengeNonce"`
	ExpiresAt            string `json:"expiresAt"`
	IntervalSeconds      int    `json:"intervalSeconds"`
}

type PollResult struct {
	Status               string `json:"status"`
	DeviceID             string `json:"deviceId"`
	AgentToken           string `json:"agentToken"`
	ChallengeNonce       string `json:"challengeNonce"`
	PublicKeyFingerprint string `json:"publicKeyFingerprint"`
	VerificationMethod   string `json:"verificationMethod"`
	ServerURL            string `json:"serverUrl"`
	ExpiresAt            string `json:"expiresAt"`
}

type EnrollResult struct {
	Device struct {
		ID                   string `json:"id"`
		Name                 string `json:"name"`
		Hostname             string `json:"hostname"`
		PublicKeyFingerprint string `json:"publicKeyFingerprint"`
		VerificationMethod   string `json:"verificationMethod"`
	} `json:"device"`
	AgentToken string `json:"agentToken"`
	ServerURL  string `json:"serverUrl"`
	Verified   bool   `json:"verified"`
	Repaired   bool   `json:"repaired"`
}

type ChallengeResult struct {
	ChallengeID          string `json:"challengeId"`
	ChallengeNonce       string `json:"challengeNonce"`
	ExpiresAt            string `json:"expiresAt"`
	PublicKeyFingerprint string `json:"publicKeyFingerprint"`
}

type KeyVerifyResult struct {
	Verified             bool   `json:"verified"`
	DeviceID             string `json:"deviceId"`
	PublicKeyFingerprint string `json:"publicKeyFingerprint"`
	VerifiedAt           string `json:"verifiedAt"`
}

func defaultHostname() string {
	h, err := os.Hostname()
	if err != nil || strings.TrimSpace(h) == "" {
		return "remote-node.local"
	}
	return h
}

type httpStatusError struct {
	status int
	msg    string
}

func (e *httpStatusError) Error() string { return e.msg }

func (c *Client) postJSON(path string, bearer string, body any, out any) error {
	baseURL, err := config.ValidateServerURL(c.ServerURL)
	if err != nil {
		return err
	}
	payload, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequest(http.MethodPost, baseURL+path, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	const maxRespBytes = 256 * 1024
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxRespBytes+1))
	if err != nil {
		return err
	}
	if len(raw) > maxRespBytes {
		return errors.New("server response exceeds maximum allowed size")
	}
	if resp.StatusCode >= 400 {
		var errPayload struct {
			Error   string `json:"error"`
			Message string `json:"message"`
		}
		_ = json.Unmarshal(raw, &errPayload)
		msg := errPayload.Error
		if msg == "" {
			msg = errPayload.Message
		}
		if msg == "" {
			msg = fmt.Sprintf("http-%d", resp.StatusCode)
		}
		return &httpStatusError{status: resp.StatusCode, msg: msg}
	}
	if out != nil {
		return json.Unmarshal(raw, out)
	}
	return nil
}

var allowedVerifyMethods = map[string]bool{
	"web_url":      true,
	"qr_code":      true,
	"pairing_code": true,
}

func validateFingerprintMatch(serverFP string, identity *config.Identity) error {
	if identity == nil || strings.TrimSpace(serverFP) == "" {
		return nil
	}
	expected := config.Fingerprint(identity.PublicKey)
	got := strings.TrimSpace(serverFP)
	if len(got) != len(expected) || subtle.ConstantTimeCompare([]byte(got), []byte(expected)) != 1 {
		return errors.New("server public key fingerprint does not match local Ed25519 identity")
	}
	return nil
}

func validateChallengeExpiry(expiresAt string, now time.Time) error {
	if strings.TrimSpace(expiresAt) == "" {
		return nil
	}
	exp, err := time.Parse(time.RFC3339, strings.TrimSpace(expiresAt))
	if err != nil {
		return errors.New("invalid challenge expiry timestamp")
	}
	if exp.Before(now.Add(-5 * time.Second)) {
		return errors.New("challenge already expired")
	}
	if exp.After(now.Add(15 * time.Minute)) {
		return errors.New("challenge expiry window exceeds safety limit")
	}
	return nil
}

func (c *Client) StartWebVerification(name string, method string, identity *config.Identity) (StartResult, error) {
	hostname := defaultHostname()
	if name == "" {
		name = hostname
	}
	if err := config.ValidateNoControlChars("device name", name, 128); err != nil {
		return StartResult{}, err
	}
	if method == "" {
		method = "web_url"
	}
	if !allowedVerifyMethods[method] {
		return StartResult{}, errors.New("unsupported verification method")
	}
	body := map[string]any{
		"name":               name,
		"hostname":           hostname,
		"platform":           config.DetectPlatform(),
		"arch":               config.DetectArch(),
		"verificationMethod": method,
	}
	if identity != nil {
		body["publicKey"] = identity.PublicKeyBase64()
	}
	var out StartResult
	if err := c.postJSON("/v1/devices/verify/start", "", body, &out); err != nil {
		return StartResult{}, err
	}
	if err := validateFingerprintMatch(out.PublicKeyFingerprint, identity); err != nil {
		return StartResult{}, err
	}
	if out.VerificationURL != "" {
		if u, err := url.Parse(out.VerificationURL); err != nil || (u.Scheme != "https" && u.Scheme != "http") || config.HasControlChars(out.VerificationURL) {
			return StartResult{}, errors.New("server returned unsafe verification URL")
		}
	}
	return out, nil
}

func (c *Client) PollWebVerification(deviceCode string, signature string) (PollResult, error) {
	if err := config.ValidateNoControlChars("deviceCode", deviceCode, 128); err != nil {
		return PollResult{}, err
	}
	if signature != "" {
		if err := config.ValidateNoControlChars("signature", signature, 256); err != nil {
			return PollResult{}, err
		}
	}
	body := map[string]any{
		"deviceCode": deviceCode,
	}
	if signature != "" {
		body["signature"] = signature
	}
	var out PollResult
	err := c.postJSON("/v1/devices/verify/poll", "", body, &out)
	return out, err
}

func (c *Client) EnrollWithPairingCode(code string, name string, identity *config.Identity) (EnrollResult, error) {
	if err := config.ValidatePairingCode(code); err != nil {
		return EnrollResult{}, err
	}
	hostname := defaultHostname()
	if name == "" {
		name = hostname
	}
	if err := config.ValidateNoControlChars("device name", name, 128); err != nil {
		return EnrollResult{}, err
	}
	body := map[string]any{
		"code":     config.NormalizePairingCode(code),
		"name":     name,
		"hostname": hostname,
		"platform": config.DetectPlatform(),
	}
	var out EnrollResult
	if err := c.postJSON("/v1/agents/enroll", "", body, &out); err != nil {
		return out, err
	}
	if err := validateFingerprintMatch(out.Device.PublicKeyFingerprint, identity); err != nil {
		return out, err
	}
	if identity != nil && out.AgentToken != "" {
		if _, verifyErr := c.VerifyHeadlessToken(out.AgentToken, identity); verifyErr != nil {
			return out, fmt.Errorf("device enrolled but Ed25519 key verification failed: %w", verifyErr)
		}
	}
	return out, nil
}

func (c *Client) EnrollWithSetupKey(setupKey string, name string, identity *config.Identity, agentVersion string) (EnrollResult, error) {
	if err := config.ValidateSetupKey(setupKey); err != nil {
		return EnrollResult{}, err
	}
	hostname := defaultHostname()
	if name == "" {
		name = hostname
	}
	if err := config.ValidateNoControlChars("device name", name, 128); err != nil {
		return EnrollResult{}, err
	}
	if agentVersion != "" {
		if err := config.ValidateNoControlChars("agentVersion", agentVersion, 64); err != nil {
			return EnrollResult{}, err
		}
	}
	body := map[string]any{
		"setupKey":     strings.TrimSpace(setupKey),
		"name":         name,
		"hostname":     hostname,
		"platform":     config.DetectPlatform(),
		"agentVersion": agentVersion,
	}
	if identity != nil {
		body["publicKey"] = identity.PublicKeyBase64()
	}
	var out EnrollResult
	if err := c.postJSON("/v1/devices/enroll/setup-key", "", body, &out); err != nil {
		return out, err
	}
	if err := validateFingerprintMatch(out.Device.PublicKeyFingerprint, identity); err != nil {
		return out, err
	}
	return out, nil
}

func (c *Client) VerifyHeadlessToken(agentToken string, identity *config.Identity) (EnrollResult, error) {
	trimmed := strings.TrimSpace(agentToken)
	if err := config.ValidateAgentToken(trimmed); err != nil {
		return EnrollResult{}, err
	}
	body := map[string]any{}
	if identity != nil {
		body["publicKey"] = identity.PublicKeyBase64()
	}
	var out EnrollResult
	err := c.postJSON("/v1/devices/enroll/token", trimmed, body, &out)
	if err != nil {
		return out, err
	}
	if err := validateFingerprintMatch(out.Device.PublicKeyFingerprint, identity); err != nil {
		return out, err
	}
	if out.AgentToken == "" {
		out.AgentToken = trimmed
	}
	return out, nil
}

func (c *Client) PerformEd25519KeyChallenge(deviceID string, identity config.Identity) (KeyVerifyResult, error) {
	if err := config.ValidateDeviceID(deviceID); err != nil {
		return KeyVerifyResult{}, err
	}
	var ch ChallengeResult
	if err := c.postJSON("/v1/devices/key/challenge", "", map[string]any{
		"deviceId":  deviceID,
		"publicKey": identity.PublicKeyBase64(),
	}, &ch); err != nil {
		return KeyVerifyResult{}, err
	}
	if err := config.ValidateChallengeID(ch.ChallengeID); err != nil {
		return KeyVerifyResult{}, err
	}
	if _, err := config.DecodeChallengeNonce(ch.ChallengeNonce); err != nil {
		return KeyVerifyResult{}, err
	}
	if err := validateChallengeExpiry(ch.ExpiresAt, time.Now().UTC()); err != nil {
		return KeyVerifyResult{}, err
	}
	if err := validateFingerprintMatch(ch.PublicKeyFingerprint, &identity); err != nil {
		return KeyVerifyResult{}, err
	}
	sig, err := identity.SignBase64(ch.ChallengeNonce)
	if err != nil {
		return KeyVerifyResult{}, err
	}
	var res KeyVerifyResult
	err = c.postJSON("/v1/devices/key/verify", "", map[string]any{
		"challengeId": ch.ChallengeID,
		"signature":   sig,
	}, &res)
	if err != nil {
		return KeyVerifyResult{}, err
	}
	if err := validateFingerprintMatch(res.PublicKeyFingerprint, &identity); err != nil {
		return KeyVerifyResult{}, err
	}
	if res.DeviceID != "" && res.DeviceID != deviceID {
		return KeyVerifyResult{}, errors.New("server key verification response deviceId mismatch")
	}
	return res, nil
}

// WaitForApproval polls /v1/devices/verify/poll until the server approves, denies,
// expires, or consumes the verification request, or until ctx is done. When the
// server returns challenge_required, it validates and signs the challenge nonce with
// identity and immediately completes the proof-of-possession poll.
func (c *Client) WaitForApproval(
	ctx context.Context,
	deviceCode string,
	interval time.Duration,
	identity *config.Identity,
	onTick func(),
) (PollResult, error) {
	if err := config.ValidateNoControlChars("deviceCode", deviceCode, 128); err != nil {
		return PollResult{}, err
	}
	if interval <= 0 {
		interval = 3 * time.Second
	}
	timer := time.NewTimer(interval)
	defer timer.Stop()
	consecutiveErrors := 0

	for {
		select {
		case <-ctx.Done():
			if errors.Is(ctx.Err(), context.DeadlineExceeded) {
				return PollResult{}, errors.New("timed out waiting for device approval")
			}
			return PollResult{}, ctx.Err()
		case <-timer.C:
			if onTick != nil {
				onTick()
			}
			poll, err := c.PollWebVerification(deviceCode, "")
			if err != nil {
				var statusErr *httpStatusError
				if errors.As(err, &statusErr) && statusErr.status >= 400 && statusErr.status < 500 &&
					statusErr.status != http.StatusTooManyRequests && statusErr.status != http.StatusRequestTimeout {
					return PollResult{}, statusErr
				}
				consecutiveErrors++
				backoff := interval
				for i := 0; i < consecutiveErrors && backoff < 15*time.Second; i++ {
					backoff *= 2
				}
				if backoff > 15*time.Second {
					backoff = 15 * time.Second
				}
				timer.Reset(backoff)
				continue
			}
			consecutiveErrors = 0
			if poll.Status == "challenge_required" && poll.ChallengeNonce != "" {
				if identity == nil {
					return PollResult{}, errors.New("ed25519-identity-required-for-challenge")
				}
				if _, err := config.DecodeChallengeNonce(poll.ChallengeNonce); err != nil {
					return PollResult{}, err
				}
				if err := validateChallengeExpiry(poll.ExpiresAt, time.Now().UTC()); err != nil {
					return PollResult{}, err
				}
				if err := validateFingerprintMatch(poll.PublicKeyFingerprint, identity); err != nil {
					return PollResult{}, err
				}
				sig, err := identity.SignBase64(poll.ChallengeNonce)
				if err != nil {
					return PollResult{}, err
				}
				poll, err = c.PollWebVerification(deviceCode, sig)
				if err != nil {
					return PollResult{}, err
				}
			}
			switch poll.Status {
			case "approved":
				if err := validateFingerprintMatch(poll.PublicKeyFingerprint, identity); err != nil {
					return PollResult{}, err
				}
				if strings.TrimSpace(poll.ServerURL) != "" {
					if _, err := config.ValidateServerURL(poll.ServerURL); err != nil {
						return PollResult{}, err
					}
				}
				return poll, nil
			case "denied":
				return PollResult{}, errors.New("device verification was denied in the dashboard")
			case "expired":
				return PollResult{}, errors.New("device verification code expired; run 'myshell-agent verify-device' again")
			case "consumed":
				return PollResult{}, errors.New("device verification code has already been consumed")
			}
			timer.Reset(interval)
		}
	}
}
