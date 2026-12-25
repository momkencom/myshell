package config

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

const (
	DefaultVersion = "1.0.0-go"
)

type DevicePolicy struct {
	Mode               string   `json:"mode"`
	ShellEnabled       bool     `json:"shellEnabled"`
	AllowedPaths       []string `json:"allowedPaths"`
	BlockedCommands    []string `json:"blockedCommands"`
	AllowedCommands    []string `json:"allowedCommands,omitempty"`
	RequireApprovalFor []string `json:"requireApprovalFor"`
}

type Credentials struct {
	ServerURL            string `json:"serverUrl"`
	DeviceID             string `json:"deviceId"`
	AgentToken           string `json:"agentToken"`
	PublicKeyBase64      string `json:"publicKey,omitempty"`
	PublicKeyFingerprint string `json:"publicKeyFingerprint,omitempty"`
	VerificationMethod   string `json:"verificationMethod,omitempty"`
}

type Identity struct {
	PublicKey  ed25519.PublicKey
	PrivateKey ed25519.PrivateKey
}

type storedIdentity struct {
	PublicKey  string `json:"publicKey"`
	PrivateKey string `json:"privateKey"`
}

func ConfigDir() (string, error) {
	if custom := strings.TrimSpace(os.Getenv("MYSHELL_AGENT_HOME")); custom != "" {
		return custom, nil
	}
	if runtime.GOOS == "windows" {
		if appData := os.Getenv("APPDATA"); appData != "" {
			return filepath.Join(appData, "myshell-agent"), nil
		}
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".config", "myshell-agent"), nil
}

func EnsureConfigDir() (string, error) {
	dir, err := ConfigDir()
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	return dir, nil
}

func DefaultPolicy() DevicePolicy {
	var allowed []string
	switch runtime.GOOS {
	case "windows":
		allowed = []string{`C:\Users\Public\myshell-ro`}
	case "darwin":
		allowed = []string{"/Users/shared/myshell-ro"}
	default:
		allowed = []string{"/srv/myshell-ro", "/var/log"}
	}
	return DevicePolicy{
		Mode:               "read-only",
		ShellEnabled:       false,
		AllowedPaths:       allowed,
		BlockedCommands:    []string{"rm", "shutdown", "reboot", "sudo", "format", "dd", "mkfs"},
		RequireApprovalFor: []string{"write", "destructive", "privileged"},
	}
}

func FullAccessPolicy(extraPaths []string) DevicePolicy {
	paths := make([]string, 0, len(extraPaths)+2)
	if cwd, err := os.Getwd(); err == nil && cwd != "" {
		paths = append(paths, cwd)
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		paths = append(paths, home)
	}
	if len(extraPaths) > 0 {
		paths = append(paths, extraPaths...)
	}
	seen := map[string]bool{}
	unique := make([]string, 0, len(paths))
	for _, p := range paths {
		cleaned := strings.TrimSpace(p)
		if cleaned == "" || seen[cleaned] {
			continue
		}
		seen[cleaned] = true
		unique = append(unique, cleaned)
	}
	if len(unique) == 0 {
		unique = []string{"/"}
	}
	return DevicePolicy{
		Mode:               "full",
		ShellEnabled:       true,
		AllowedPaths:       unique,
		BlockedCommands:    []string{"shutdown", "reboot", "mkfs", "format"},
		RequireApprovalFor: []string{"destructive"},
	}
}

func NormalizeServerURL(raw string) string {
	url := strings.TrimSpace(raw)
	if url == "" {
		return "https://shell.momken.com"
	}
	if !strings.HasPrefix(url, "http://") && !strings.HasPrefix(url, "https://") &&
		!strings.HasPrefix(url, "ws://") && !strings.HasPrefix(url, "wss://") {
		if strings.HasPrefix(url, "localhost") || strings.HasPrefix(url, "127.0.0.1") {
			url = "http://" + url
		} else {
			url = "https://" + url
		}
	}
	return strings.TrimRight(url, "/")
}

func RelayWebSocketURL(serverURL string) string {
	u := NormalizeServerURL(serverURL)
	switch {
	case strings.HasPrefix(u, "https://"):
		return "wss://" + strings.TrimPrefix(u, "https://") + "/agent-relay"
	case strings.HasPrefix(u, "http://"):
		return "ws://" + strings.TrimPrefix(u, "http://") + "/agent-relay"
	default:
		if strings.HasSuffix(u, "/agent-relay") {
			return u
		}
		return u + "/agent-relay"
	}
}

func NormalizePairingCode(code string) string {
	trimmed := strings.ToUpper(strings.TrimSpace(code))
	var buf strings.Builder
	for _, r := range trimmed {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			buf.WriteRune(r)
		}
	}
	alnum := buf.String()
	if strings.HasPrefix(alnum, "MSH") && len(alnum) >= 11 {
		core := alnum[3:]
		if len(core) == 8 || len(core) == 9 {
			return fmt.Sprintf("MSH-%s-%s", core[:4], core[4:])
		}
	}
	if len(alnum) == 8 || len(alnum) == 9 {
		return fmt.Sprintf("%s-%s", alnum[:4], alnum[4:])
	}
	return trimmed
}

func DetectPlatform() string {
	switch runtime.GOOS {
	case "windows":
		return "windows"
	case "darwin":
		return "darwin"
	default:
		return "linux"
	}
}

func DetectArch() string {
	switch runtime.GOARCH {
	case "arm64":
		return "arm64"
	case "amd64":
		return "amd64"
	default:
		return runtime.GOARCH
	}
}

func Fingerprint(pub ed25519.PublicKey) string {
	sum := sha256.Sum256(pub)
	h := hex.EncodeToString(sum[:8])
	return fmt.Sprintf("SHA256:%s:%s:%s:%s", h[0:4], h[4:8], h[8:12], h[12:16])
}

func LoadOrCreateIdentity() (Identity, error) {
	dir, err := EnsureConfigDir()
	if err != nil {
		return Identity{}, err
	}
	keyPath := filepath.Join(dir, "identity.json")
	if raw, err := os.ReadFile(keyPath); err == nil {
		var saved storedIdentity
		if err := json.Unmarshal(raw, &saved); err == nil {
			pub, err1 := base64.StdEncoding.DecodeString(saved.PublicKey)
			priv, err2 := base64.StdEncoding.DecodeString(saved.PrivateKey)
			if err1 == nil && err2 == nil && len(pub) == ed25519.PublicKeySize && len(priv) == ed25519.PrivateKeySize {
				return Identity{PublicKey: pub, PrivateKey: priv}, nil
			}
		}
	}
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return Identity{}, err
	}
	data, err := json.MarshalIndent(storedIdentity{
		PublicKey:  base64.StdEncoding.EncodeToString(pub),
		PrivateKey: base64.StdEncoding.EncodeToString(priv),
	}, "", "  ")
	if err != nil {
		return Identity{}, err
	}
	if err := writeFileAtomic(keyPath, data, 0o600); err != nil {
		return Identity{}, err
	}
	return Identity{PublicKey: pub, PrivateKey: priv}, nil
}

func (id Identity) PublicKeyBase64() string {
	return base64.StdEncoding.EncodeToString(id.PublicKey)
}

func (id Identity) SignBase64(messageBase64 string) (string, error) {
	msg, err := base64.StdEncoding.DecodeString(strings.TrimSpace(messageBase64))
	if err != nil {
		return "", err
	}
	sig := ed25519.Sign(id.PrivateKey, msg)
	return base64.StdEncoding.EncodeToString(sig), nil
}

func SaveCredentials(creds Credentials) error {
	dir, err := EnsureConfigDir()
	if err != nil {
		return err
	}
	data, err := json.MarshalIndent(creds, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(filepath.Join(dir, "credentials.json"), data, 0o600)
}

func LoadCredentials() (Credentials, error) {
	dir, err := ConfigDir()
	if err != nil {
		return Credentials{}, err
	}
	raw, err := os.ReadFile(filepath.Join(dir, "credentials.json"))
	if err != nil {
		return Credentials{}, err
	}
	var creds Credentials
	if err := json.Unmarshal(raw, &creds); err != nil {
		return Credentials{}, err
	}
	if creds.ServerURL == "" || creds.DeviceID == "" || creds.AgentToken == "" {
		return Credentials{}, errors.New("incomplete-agent-credentials")
	}
	return creds, nil
}

func SavePolicy(policy DevicePolicy) error {
	dir, err := EnsureConfigDir()
	if err != nil {
		return err
	}
	data, err := json.MarshalIndent(policy, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(filepath.Join(dir, "policy.json"), data, 0o600)
}

func LoadPolicy() DevicePolicy {
	dir, err := ConfigDir()
	if err != nil {
		return DefaultPolicy()
	}
	raw, err := os.ReadFile(filepath.Join(dir, "policy.json"))
	if err != nil {
		return DefaultPolicy()
	}
	var policy DevicePolicy
	if err := json.Unmarshal(raw, &policy); err != nil {
		return DefaultPolicy()
	}
	if policy.Mode == "" {
		policy.Mode = "read-only"
	}
	if policy.AllowedPaths == nil {
		policy.AllowedPaths = DefaultPolicy().AllowedPaths
	}
	if policy.BlockedCommands == nil {
		policy.BlockedCommands = DefaultPolicy().BlockedCommands
	}
	if policy.RequireApprovalFor == nil {
		policy.RequireApprovalFor = DefaultPolicy().RequireApprovalFor
	}
	return policy
}

func writeFileAtomic(target string, data []byte, perm os.FileMode) error {
	tmp := target + ".tmp"
	if err := os.WriteFile(tmp, data, perm); err != nil {
		return err
	}
	return os.Rename(tmp, target)
}
