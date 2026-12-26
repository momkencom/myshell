package updater

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"myshell/agent-go/internal/config"
)

const maxBinarySize = 128 * 1024 * 1024

type Result struct {
	TargetPath string
	Artifact   string
	Source     string
	SHA256     string
}

type LatestReleaseInfo struct {
	LatestVersion          string `json:"latestVersion"`
	Tag                    string `json:"tag"`
	ReleasedAt             string `json:"releasedAt"`
	SourceTarballAvailable bool   `json:"sourceTarballAvailable"`
}

func validateUpdateURL(serverURL string) (string, error) {
	return config.ValidateServerURL(serverURL)
}

func isSafeVersionTag(v string) bool {
	if v == "" || len(v) > 64 {
		return false
	}
	for _, r := range v {
		if !((r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '.' || r == '-' || r == '_' || r == '+') {
			return false
		}
	}
	return true
}

func FetchLatestRelease(serverURL string) (LatestReleaseInfo, error) {
	safeURL, err := validateUpdateURL(serverURL)
	if err != nil {
		return LatestReleaseInfo{}, err
	}
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Get(safeURL + "/install/releases/latest.json")
	if err != nil {
		return LatestReleaseInfo{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return LatestReleaseInfo{}, fmt.Errorf("release check failed: http %d", resp.StatusCode)
	}
	var info LatestReleaseInfo
	if err := json.NewDecoder(io.LimitReader(resp.Body, 256*1024)).Decode(&info); err != nil {
		return LatestReleaseInfo{}, err
	}
	return info, nil
}

func parseChecksumForArtifact(manifest string, artifact string) string {
	for _, line := range strings.Split(manifest, "\n") {
		fields := strings.Fields(strings.TrimSpace(line))
		if len(fields) < 2 {
			continue
		}
		sum := strings.ToLower(fields[0])
		name := strings.TrimPrefix(fields[1], "*")
		if name == artifact && len(sum) == 64 {
			return sum
		}
	}
	return ""
}

func downloadFile(client *http.Client, url string, dst string) (string, error) {
	resp, err := client.Get(url)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("download failed: http %d", resp.StatusCode)
	}
	f, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return "", err
	}
	h := sha256.New()
	written, copyErr := io.Copy(io.MultiWriter(f, h), io.LimitReader(resp.Body, maxBinarySize+1))
	closeErr := f.Close()
	if copyErr != nil {
		return "", copyErr
	}
	if closeErr != nil {
		return "", closeErr
	}
	if written > maxBinarySize {
		return "", errors.New("download exceeds maximum allowed size")
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// SelfUpdate downloads the latest Go agent binary for this platform/arch,
// verifies its SHA-256 against /install/releases/SHA256SUMS.txt, and atomically
// replaces targetPath. Falls back to building from the hosted Go source tarball
// when fromSource is true or no prebuilt artifact is published.
func SelfUpdate(serverURL string, targetPath string, fromSource bool) (Result, error) {
	safeURL, err := validateUpdateURL(serverURL)
	if err != nil {
		return Result{}, err
	}
	if targetPath == "" {
		exe, err := os.Executable()
		if err != nil {
			return Result{}, err
		}
		resolved, err := filepath.EvalSymlinks(exe)
		if err == nil {
			exe = resolved
		}
		targetPath = exe
	}
	if config.HasControlChars(targetPath) {
		return Result{}, errors.New("invalid update target path")
	}

	artifact := fmt.Sprintf("myshell-agent-%s-%s", config.DetectPlatform(), config.DetectArch())
	client := &http.Client{Timeout: 60 * time.Second}
	dir := filepath.Dir(targetPath)
	tmpBin, err := os.CreateTemp(dir, ".myshell-update-*")
	if err != nil {
		return Result{}, err
	}
	tmpPath := tmpBin.Name()
	_ = tmpBin.Close()
	defer os.Remove(tmpPath)

	var sumsManifest string
	if sumsResp, err := client.Get(safeURL + "/install/releases/SHA256SUMS.txt"); err == nil && sumsResp.StatusCode == http.StatusOK {
		rawSums, _ := io.ReadAll(io.LimitReader(sumsResp.Body, 64*1024))
		_ = sumsResp.Body.Close()
		sumsManifest = string(rawSums)
	} else if sumsResp != nil {
		_ = sumsResp.Body.Close()
	}

	if !fromSource && sumsManifest != "" {
		if expected := parseChecksumForArtifact(sumsManifest, artifact); expected != "" {
			actual, dlErr := downloadFile(client, safeURL+"/install/releases/"+artifact, tmpPath)
			if dlErr == nil {
				if actual != expected {
					return Result{}, fmt.Errorf("sha256 mismatch for %s: expected %s got %s", artifact, expected, actual)
				}
				if err := os.Chmod(tmpPath, 0o755); err != nil {
					return Result{}, err
				}
				if err := os.Rename(tmpPath, targetPath); err != nil {
					return Result{}, err
				}
				return Result{
					TargetPath: targetPath,
					Artifact:   artifact,
					Source:     "prebuilt (SHA-256 verified)",
					SHA256:     actual,
				}, nil
			}
		}
	}

	if _, err := exec.LookPath("go"); err != nil {
		return Result{}, fmt.Errorf("no prebuilt binary available for %s and 'go' is not installed", artifact)
	}
	const srcArchive = "myshell-agent-go-src.tar.gz"
	expectedSrcSum := parseChecksumForArtifact(sumsManifest, srcArchive)
	if expectedSrcSum == "" {
		return Result{}, errors.New("missing sha256 checksum for source tarball")
	}
	workDir, err := os.MkdirTemp("", "myshell-src-update-*")
	if err != nil {
		return Result{}, err
	}
	defer os.RemoveAll(workDir)
	tarPath := filepath.Join(workDir, "src.tar.gz")
	actualSrcSum, err := downloadFile(client, safeURL+"/install/releases/"+srcArchive, tarPath)
	if err != nil {
		return Result{}, err
	}
	if actualSrcSum != expectedSrcSum {
		return Result{}, fmt.Errorf("sha256 mismatch for %s: expected %s got %s", srcArchive, expectedSrcSum, actualSrcSum)
	}
	srcDir := filepath.Join(workDir, "src")
	if err := os.MkdirAll(srcDir, 0o755); err != nil {
		return Result{}, err
	}
	if out, err := exec.Command("tar", "-xzf", tarPath, "-C", srcDir).CombinedOutput(); err != nil {
		return Result{}, fmt.Errorf("extract source failed: %s: %w", strings.TrimSpace(string(out)), err)
	}
	ldflags := "-s -w"
	if rel, relErr := FetchLatestRelease(safeURL); relErr == nil && isSafeVersionTag(strings.TrimSpace(rel.LatestVersion)) {
		ldflags = "-s -w -X main.agentVersion=" + strings.TrimSpace(rel.LatestVersion)
	}
	buildCmd := exec.Command("go", "build", "-trimpath", "-ldflags="+ldflags, "-o", tmpPath, "./cmd/myshell-agent")
	buildCmd.Dir = srcDir
	buildCmd.Env = append(os.Environ(), "CGO_ENABLED=0")
	if out, err := buildCmd.CombinedOutput(); err != nil {
		return Result{}, fmt.Errorf("go build failed: %s: %w", strings.TrimSpace(string(out)), err)
	}
	if err := os.Chmod(tmpPath, 0o755); err != nil {
		return Result{}, err
	}
	sumBytes, _ := os.ReadFile(tmpPath)
	digest := sha256.Sum256(sumBytes)
	if err := os.Rename(tmpPath, targetPath); err != nil {
		return Result{}, err
	}
	return Result{
		TargetPath: targetPath,
		Artifact:   artifact,
		Source:     "source (SHA-256 verified, go build)",
		SHA256:     hex.EncodeToString(digest[:]),
	}, nil
}
