package relay

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"myshell/agent-go/internal/config"
)

type cloudPolicyResponse struct {
	DeviceID string             `json:"deviceId"`
	Revision string             `json:"revision"`
	Policy   config.DevicePolicy `json:"policy"`
}

func syncCloudPolicy(ctx context.Context, creds config.Credentials, acknowledgedRevision string) (string, error) {
	serverURL, err := config.ValidateServerURL(creds.ServerURL)
	if err != nil {
		return "", err
	}
	client := &http.Client{
		Timeout: 10 * time.Second,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	endpoint := strings.TrimRight(serverURL, "/") + "/v1/agents/policy"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+creds.AgentToken)
	req.Header.Set("X-MyShell-Device-Id", creds.DeviceID)
	req.Header.Set("Accept", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("policy-fetch-failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("policy-fetch-http-%d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", err
	}
	var payload cloudPolicyResponse
	if err := json.Unmarshal(raw, &payload); err != nil {
		return "", fmt.Errorf("policy-response-invalid: %w", err)
	}
	if payload.DeviceID != creds.DeviceID {
		return "", fmt.Errorf("policy-device-mismatch")
	}
	saved, alreadyPersisted := config.LoadCloudPolicy(payload.DeviceID)
	if !alreadyPersisted || saved.Revision != payload.Revision {
		if err := config.SaveCloudPolicy(payload.DeviceID, payload.Revision, payload.Policy); err != nil {
			return "", fmt.Errorf("policy-persist-failed: %w", err)
		}
	}
	if acknowledgedRevision == payload.Revision && alreadyPersisted && saved.Revision == payload.Revision {
		return payload.Revision, nil
	}

	ackBody, err := json.Marshal(map[string]string{
		"deviceId": payload.DeviceID,
		"revision": payload.Revision,
	})
	if err != nil {
		return "", err
	}
	ackReq, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		strings.TrimRight(serverURL, "/")+"/v1/agents/policy/applied",
		bytes.NewReader(ackBody),
	)
	if err != nil {
		return "", err
	}
	ackReq.Header.Set("Authorization", "Bearer "+creds.AgentToken)
	ackReq.Header.Set("Content-Type", "application/json")
	ackReq.Header.Set("Accept", "application/json")
	ackResp, err := client.Do(ackReq)
	if err != nil {
		return "", fmt.Errorf("policy-ack-failed: %w", err)
	}
	defer ackResp.Body.Close()
	if ackResp.StatusCode != http.StatusOK && ackResp.StatusCode != http.StatusCreated {
		return "", fmt.Errorf("policy-ack-http-%d", ackResp.StatusCode)
	}
	return payload.Revision, nil
}
