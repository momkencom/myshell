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
	u := config.NormalizeServerURL(serverURL)
	if strings.HasPrefix(u, "https://") ||
		strings.HasPrefix(u, "http://localhost") ||
		strings.HasPrefix(u, "http://127.0.0.1") {
		return u, nil
	}
	return "", errors.New("server URL must use https:// (or http://localhost for local dev)")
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
	f, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		return "", err
	}
	h := sha256.New()
	_, copyErr := io.Copy(io.MultiWriter(f, h), io.LimitReader(resp.Body, maxBinarySize))
	closeErr := f.Close()
	if copyErr != nil {
		return "", copyErr
	}
	if closeErr != nil {
		return "", closeErr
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

	if !fromSource {
		sumsResp, err := client.Get(safeURL + "/install/releases/SHA256SUMS.txt")
		if err == nil && sumsResp.StatusCode == http.StatusOK {
			rawSums, _ := io.ReadAll(io.LimitReader(sumsResp.Body, 64*1024))
			_ = sumsResp.Body.Close()
			if expected := parseChecksumForArtifact(string(rawSums), artifact); expected != "" {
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
		} else if sumsResp != nil {
			_ = sumsResp.Body.Close()
		}
	}

	if _, err := exec.LookPath("go"); err != nil {
		return Result{}, fmt.Errorf("no prebuilt binary available for %s and 'go' is not installed", artifact)
	}
	workDir, err := os.MkdirTemp("", "myshell-src-update-*")
	if err != nil {
		return Result{}, err
	}
	defer os.RemoveAll(workDir)
	tarPath := filepath.Join(workDir, "src.tar.gz")
	if _, err := downloadFile(client, safeURL+"/install/releases/myshell-agent-go-src.tar.gz", tarPath); err != nil {
		return Result{}, err
	}
	srcDir := filepath.Join(workDir, "src")
	if err := os.MkdirAll(srcDir, 0o755); err != nil {
		return Result{}, err
	}
	if out, err := exec.Command("tar", "-xzf", tarPath, "-C", srcDir).CombinedOutput(); err != nil {
		return Result{}, fmt.Errorf("extract source failed: %s: %w", strings.TrimSpace(string(out)), err)
	}
	buildCmd := exec.Command("go", "build", "-trimpath", "-ldflags=-s -w", "-o", tmpPath, "./cmd/myshell-agent")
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
		Source:     "source (go build)",
		SHA256:     hex.EncodeToString(digest[:]),
	}, nil
}
