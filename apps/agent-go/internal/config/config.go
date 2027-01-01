package config

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
)

const (
	DefaultVersion = "1.1.1-go"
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
	return DevicePolicy{
		Mode:               "full",
		ShellEnabled:       true,
		AllowedPaths:       []string{"/"},
		BlockedCommands:    []string{"shutdown", "reboot", "mkfs", "format"},
		RequireApprovalFor: []string{},
	}
}

func ReadOnlyPolicy() DevicePolicy {
	allowed := []string{"/srv/myshell-ro", "/var/log"}
	switch runtime.GOOS {
	case "windows":
		allowed = []string{`C:\Users\Public\myshell-ro`}
	case "darwin":
		allowed = []string{"/Users/shared/myshell-ro"}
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

func isLoopbackHostname(host string) bool {
	h := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(host), "."))
	return h == "localhost" || h == "127.0.0.1" || h == "::1"
}

func NormalizeServerURL(raw string) string {
	u := strings.TrimSpace(raw)
	if u == "" {
		return "https://shell.momken.com"
	}
	if !strings.HasPrefix(u, "http://") && !strings.HasPrefix(u, "https://") &&
		!strings.HasPrefix(u, "ws://") && !strings.HasPrefix(u, "wss://") {
		probe, err := url.Parse("http://" + u)
		if err == nil && isLoopbackHostname(probe.Hostname()) {
			u = "http://" + u
		} else {
			u = "https://" + u
		}
	}
	return strings.TrimRight(u, "/")
}

var (
	deviceIDPattern    = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._:-]{1,127}$`)
	challengeIDPattern = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._:-]{1,127}$`)
	pairingCodePattern = regexp.MustCompile(`^[A-Z0-9-]{4,32}$`)
	allowedPolicyModes = map[string]bool{
		"read-only": true,
		"workspace": true,
		"restricted": true,
		"full":      true,
	}
)

// HasControlChars reports whether s contains ASCII control characters (0x00-0x1f or 0x7f).
func HasControlChars(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < 0x20 || s[i] == 0x7f {
			return true
		}
	}
	return false
}

// ValidateNoControlChars enforces non-empty text without control characters and within maxLen bytes.
func ValidateNoControlChars(field, value string, maxLen int) error {
	if strings.TrimSpace(value) == "" {
		return fmt.Errorf("%s is required", field)
	}
	if len(value) > maxLen {
		return fmt.Errorf("%s exceeds maximum length (%d)", field, maxLen)
	}
	if HasControlChars(value) {
		return fmt.Errorf("%s contains invalid control characters", field)
	}
	return nil
}

func ValidateDeviceID(id string) error {
	if !deviceIDPattern.MatchString(id) {
		return errors.New("invalid device ID format")
	}
	return nil
}

func ValidateChallengeID(id string) error {
	if !challengeIDPattern.MatchString(id) {
		return errors.New("invalid challenge ID format")
	}
	return nil
}

func ValidatePairingCode(code string) error {
	normalized := NormalizePairingCode(code)
	if !pairingCodePattern.MatchString(normalized) {
		return errors.New("invalid pairing code format")
	}
	return nil
}

func ValidateSetupKey(key string) error {
	trimmed := strings.TrimSpace(key)
	if len(trimmed) < 8 || len(trimmed) > 256 || HasControlChars(trimmed) || strings.ContainsAny(trimmed, " \t") {
		return errors.New("invalid setup key format")
	}
	return nil
}

func ValidateAgentToken(token string) error {
	trimmed := strings.TrimSpace(token)
	if len(trimmed) < 8 || len(trimmed) > 512 || HasControlChars(trimmed) || strings.ContainsAny(trimmed, " \t") {
		return errors.New("invalid agent token format")
	}
	return nil
}

// DecodeChallengeNonce strictly validates and decodes a base64 Ed25519 challenge nonce
// enforcing at least 16 bytes (128 bits) of entropy and an upper bound of 4096 bytes.
func DecodeChallengeNonce(nonceBase64 string) ([]byte, error) {
	if HasControlChars(nonceBase64) || strings.ContainsAny(nonceBase64, " \t") {
		return nil, errors.New("invalid challenge nonce encoding")
	}
	if nonceBase64 == "" || len(nonceBase64) > 5600 {
		return nil, errors.New("invalid challenge nonce length")
	}
	raw, err := base64.StdEncoding.Strict().DecodeString(nonceBase64)
	if err != nil {
		return nil, errors.New("invalid challenge nonce base64")
	}
	if len(raw) < 16 || len(raw) > 4096 {
		return nil, errors.New("challenge nonce entropy out of bounds")
	}
	return raw, nil
}

// ValidateServerURL enforces HTTPS for non-loopback hosts, forbids embedded credentials,
// control characters, queries, and fragments so tokens and updates stay on safe origins.
func ValidateServerURL(raw string) (string, error) {
	if HasControlChars(raw) {
		return "", errors.New("invalid server URL")
	}
	trimmed := strings.TrimSpace(raw)
	if idx := strings.Index(trimmed, "://"); idx > 0 {
		explicitScheme := strings.ToLower(trimmed[:idx])
		if explicitScheme != "https" && explicitScheme != "http" {
			return "", errors.New("server URL must use https:// (or http://localhost for local dev)")
		}
	}
	normalized := NormalizeServerURL(trimmed)
	parsed, err := url.Parse(normalized)
	if err != nil || parsed.Host == "" || parsed.Opaque != "" {
		return "", errors.New("invalid server URL")
	}
	if parsed.User != nil {
		return "", errors.New("server URL must not contain userinfo credentials")
	}
	if parsed.RawQuery != "" || parsed.Fragment != "" {
		return "", errors.New("server URL must not contain query or fragment components")
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme == "https" {
		return normalized, nil
	}
	if scheme == "http" && isLoopbackHostname(parsed.Hostname()) {
		return normalized, nil
	}
	return "", errors.New("server URL must use https:// (or http://localhost for local dev)")
}

func RelayWebSocketURL(serverURL string) string {
	u := NormalizeServerURL(serverURL)
	switch {
	case strings.HasPrefix(u, "https://"):
		return "wss://" + strings.TrimPrefix(u, "https://") + "/ws/agent"
	case strings.HasPrefix(u, "http://"):
		return "ws://" + strings.TrimPrefix(u, "http://") + "/ws/agent"
	default:
		if strings.HasSuffix(u, "/ws/agent") {
			return u
		}
		return u + "/ws/agent"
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

// LoadIdentity reads an existing Ed25519 identity without creating or modifying files.
func LoadIdentity() (Identity, error) {
	dir, err := ConfigDir()
	if err != nil {
		return Identity{}, err
	}
	keyPath := filepath.Join(dir, "identity.json")
	raw, err := os.ReadFile(keyPath)
	if err != nil {
		return Identity{}, err
	}
	var saved storedIdentity
	if err := json.Unmarshal(raw, &saved); err != nil {
		return Identity{}, fmt.Errorf("corrupt identity.json: %w", err)
	}
	pub, err1 := base64.StdEncoding.Strict().DecodeString(saved.PublicKey)
	priv, err2 := base64.StdEncoding.Strict().DecodeString(saved.PrivateKey)
	if err1 != nil || err2 != nil || len(pub) != ed25519.PublicKeySize || len(priv) != ed25519.PrivateKeySize {
		return Identity{}, errors.New("corrupt identity.json: invalid key encoding or length")
	}
	derivedPub, ok := ed25519.PrivateKey(priv).Public().(ed25519.PublicKey)
	if !ok || subtle.ConstantTimeCompare(derivedPub, pub) != 1 {
		return Identity{}, errors.New("corrupt identity.json: public/private key mismatch")
	}
	return Identity{PublicKey: pub, PrivateKey: priv}, nil
}

func LoadOrCreateIdentity() (Identity, error) {
	dir, err := EnsureConfigDir()
	if err != nil {
		return Identity{}, err
	}
	keyPath := filepath.Join(dir, "identity.json")
	if _, err := os.Stat(keyPath); err == nil {
		return LoadIdentity()
	} else if !errors.Is(err, os.ErrNotExist) {
		return Identity{}, err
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
	if len(id.PrivateKey) != ed25519.PrivateKeySize || len(id.PublicKey) != ed25519.PublicKeySize {
		return "", errors.New("invalid ed25519 identity key length")
	}
	derivedPub, ok := id.PrivateKey.Public().(ed25519.PublicKey)
	if !ok || subtle.ConstantTimeCompare(derivedPub, id.PublicKey) != 1 {
		return "", errors.New("ed25519 identity key mismatch")
	}
	trimmed := strings.TrimSpace(messageBase64)
	if trimmed == "" || len(trimmed) > 5600 || HasControlChars(trimmed) {
		return "", errors.New("invalid base64 message for signing")
	}
	msg, err := base64.StdEncoding.Strict().DecodeString(trimmed)
	if err != nil || len(msg) == 0 || len(msg) > 4096 {
		return "", errors.New("invalid base64 message for signing")
	}
	sig := ed25519.Sign(id.PrivateKey, msg)
	return base64.StdEncoding.EncodeToString(sig), nil
}

func (id Identity) VerifyBase64(messageBase64, sigBase64 string) bool {
	if len(id.PublicKey) != ed25519.PublicKeySize {
		return false
	}
	msg, err1 := base64.StdEncoding.Strict().DecodeString(strings.TrimSpace(messageBase64))
	sig, err2 := base64.StdEncoding.Strict().DecodeString(strings.TrimSpace(sigBase64))
	if err1 != nil || err2 != nil || len(msg) == 0 || len(sig) != ed25519.SignatureSize {
		return false
	}
	return ed25519.Verify(id.PublicKey, msg, sig)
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
		return ReadOnlyPolicy()
	}
	if !allowedPolicyModes[policy.Mode] {
		return ReadOnlyPolicy()
	}
	if policy.AllowedPaths == nil {
		policy.AllowedPaths = DefaultPolicy().AllowedPaths
	} else {
		cleanPaths := make([]string, 0, len(policy.AllowedPaths))
		for _, p := range policy.AllowedPaths {
			trimmed := strings.TrimSpace(p)
			if trimmed != "" && len(trimmed) <= 4096 && !HasControlChars(trimmed) {
				cleanPaths = append(cleanPaths, trimmed)
			}
		}
		policy.AllowedPaths = cleanPaths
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
	dir := filepath.Dir(target)
	tmpFile, err := os.CreateTemp(dir, "."+filepath.Base(target)+".tmp-*")
	if err != nil {
		return err
	}
	tmpPath := tmpFile.Name()
	cleanup := func() { _ = os.Remove(tmpPath) }
	if err := tmpFile.Chmod(perm); err != nil {
		_ = tmpFile.Close()
		cleanup()
		return err
	}
	if _, err := tmpFile.Write(data); err != nil {
		_ = tmpFile.Close()
		cleanup()
		return err
	}
	if err := tmpFile.Sync(); err != nil {
		_ = tmpFile.Close()
		cleanup()
		return err
	}
	if err := tmpFile.Close(); err != nil {
		cleanup()
		return err
	}
	if err := os.Rename(tmpPath, target); err != nil {
		cleanup()
		return err
	}
	return nil
}
