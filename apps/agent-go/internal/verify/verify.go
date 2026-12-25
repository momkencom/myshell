package verify

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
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

func (c *Client) postJSON(path string, bearer string, body any, out any) error {
	payload, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequest(http.MethodPost, c.ServerURL+path, bytes.NewReader(payload))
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
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 256*1024))
	if err != nil {
		return err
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
		return errors.New(msg)
	}
	if out != nil {
		return json.Unmarshal(raw, out)
	}
	return nil
}

func (c *Client) StartWebVerification(name string, method string, identity *config.Identity) (StartResult, error) {
	hostname := defaultHostname()
	if name == "" {
		name = hostname
	}
	if method == "" {
		method = "web_url"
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
	err := c.postJSON("/v1/devices/verify/start", "", body, &out)
	return out, err
}

func (c *Client) PollWebVerification(deviceCode string, signature string) (PollResult, error) {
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
	hostname := defaultHostname()
	if name == "" {
		name = hostname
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
	if identity != nil && out.AgentToken != "" {
		_, _ = c.VerifyHeadlessToken(out.AgentToken, identity)
	}
	return out, nil
}

func (c *Client) EnrollWithSetupKey(setupKey string, name string, identity *config.Identity, agentVersion string) (EnrollResult, error) {
	hostname := defaultHostname()
	if name == "" {
		name = hostname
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
	err := c.postJSON("/v1/devices/enroll/setup-key", "", body, &out)
	return out, err
}

func (c *Client) VerifyHeadlessToken(agentToken string, identity *config.Identity) (EnrollResult, error) {
	body := map[string]any{}
	if identity != nil {
		body["publicKey"] = identity.PublicKeyBase64()
	}
	var out EnrollResult
	err := c.postJSON("/v1/devices/enroll/token", strings.TrimSpace(agentToken), body, &out)
	if out.AgentToken == "" {
		out.AgentToken = strings.TrimSpace(agentToken)
	}
	return out, err
}

func (c *Client) PerformEd25519KeyChallenge(deviceID string, identity config.Identity) (KeyVerifyResult, error) {
	var ch ChallengeResult
	if err := c.postJSON("/v1/devices/key/challenge", "", map[string]any{
		"deviceId":  deviceID,
		"publicKey": identity.PublicKeyBase64(),
	}, &ch); err != nil {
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
	return res, err
}
