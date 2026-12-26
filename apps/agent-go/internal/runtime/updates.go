package runtime

import (
	"context"
	"encoding/json"
	"os/exec"
	"strings"
	"time"
)

type updatePackage struct {
	Name             string `json:"name"`
	CurrentVersion   string `json:"currentVersion,omitempty"`
	AvailableVersion string `json:"availableVersion,omitempty"`
	Security         bool   `json:"security,omitempty"`
}

type updateScanResult struct {
	Manager       string          `json:"manager"`
	PendingCount  int             `json:"pendingCount"`
	SecurityCount int             `json:"securityCount"`
	Packages      []updatePackage `json:"packages"`
	Status        string          `json:"status"`
	Error         string          `json:"error,omitempty"`
}

func runUpdateProbe(bin string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, bin, args...)
	var out cappedPluginBuffer
	out.limit = 256 * 1024
	cmd.Stdout = &out
	cmd.Stderr = &out
	err := cmd.Run()
	return out.String(), err
}

func parseAptUpgradable(raw string) []updatePackage {
	pkgs := make([]updatePackage, 0)
	for _, line := range strings.Split(raw, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "Listing") || strings.HasPrefix(line, "WARNING:") {
			continue
		}
		slash := strings.IndexByte(line, '/')
		if slash <= 0 {
			continue
		}
		name := strings.TrimSpace(line[:slash])
		rest := line[slash+1:]
		fields := strings.Fields(rest)
		if len(fields) < 2 {
			continue
		}
		suite := fields[0]
		avail := fields[1]
		cur := ""
		if idx := strings.Index(rest, "upgradable from: "); idx >= 0 {
			cur = strings.TrimSuffix(strings.TrimSpace(rest[idx+len("upgradable from: "):]), "]")
		}
		isSec := strings.Contains(strings.ToLower(suite), "security")
		pkgs = append(pkgs, updatePackage{
			Name:             name,
			CurrentVersion:   cur,
			AvailableVersion: avail,
			Security:         isSec,
		})
		if len(pkgs) >= 100 {
			break
		}
	}
	return pkgs
}

func parseLinePackages(raw string, manager string) []updatePackage {
	pkgs := make([]updatePackage, 0)
	for _, line := range strings.Split(raw, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		switch manager {
		case "dnf", "yum":
			if strings.HasPrefix(line, "Last metadata") || strings.HasPrefix(line, "Obsoleting") || strings.HasPrefix(line, "Loaded plugins") || strings.HasPrefix(line, "Security:") {
				continue
			}
			fields := strings.Fields(line)
			if len(fields) < 2 || !strings.Contains(fields[0], ".") {
				continue
			}
			pkgs = append(pkgs, updatePackage{
				Name:             fields[0],
				AvailableVersion: fields[1],
			})
		case "apk":
			fields := strings.Fields(line)
			if len(fields) == 0 || strings.HasPrefix(fields[0], "fetch") {
				continue
			}
			// apk version -l '<' format: pkg-1.0 < 1.1
			if len(fields) >= 3 && fields[1] == "<" {
				pkgs = append(pkgs, updatePackage{
					Name:             fields[0],
					AvailableVersion: fields[2],
				})
			}
		case "brew":
			fields := strings.Fields(line)
			if len(fields) >= 1 {
				pkgs = append(pkgs, updatePackage{Name: fields[0]})
			}
		}
		if len(pkgs) >= 100 {
			break
		}
	}
	return pkgs
}

func marshalUpdateScan(res updateScanResult) ExecutionOutput {
	if res.Packages == nil {
		res.Packages = []updatePackage{}
	}
	raw, _ := json.Marshal(res)
	return ExecutionOutput{Allowed: true, Reason: "permitted", Output: string(raw)}
}

func checkSystemUpdates() ExecutionOutput {
	candidates := []struct {
		manager string
		bin     string
		args    []string
	}{
		{manager: "apt", bin: "apt", args: []string{"list", "--upgradable"}},
		{manager: "dnf", bin: "dnf", args: []string{"-q", "check-update"}},
		{manager: "yum", bin: "yum", args: []string{"-q", "check-update"}},
		{manager: "apk", bin: "apk", args: []string{"version", "-l", "<"}},
		{manager: "brew", bin: "brew", args: []string{"outdated", "--quiet"}},
	}

	for _, c := range candidates {
		path, err := exec.LookPath(c.bin)
		if err != nil {
			continue
		}
		raw, runErr := runUpdateProbe(path, c.args...)
		// dnf/yum check-update exit code 100 means updates are available (not an error).
		if runErr != nil && (c.manager == "dnf" || c.manager == "yum") {
			if exitErr, ok := runErr.(*exec.ExitError); ok && exitErr.ExitCode() == 100 {
				runErr = nil
			}
		}
		if runErr != nil && strings.TrimSpace(raw) == "" {
			return marshalUpdateScan(updateScanResult{
				Manager: c.manager,
				Status:  "error",
				Error:   c.manager + "-probe-failed",
			})
		}
		var pkgs []updatePackage
		if c.manager == "apt" {
			pkgs = parseAptUpgradable(raw)
		} else {
			pkgs = parseLinePackages(raw, c.manager)
		}
		secCount := 0
		for _, p := range pkgs {
			if p.Security {
				secCount++
			}
		}
		return marshalUpdateScan(updateScanResult{
			Manager:       c.manager,
			PendingCount:  len(pkgs),
			SecurityCount: secCount,
			Packages:      pkgs,
			Status:        "ok",
		})
	}

	return marshalUpdateScan(updateScanResult{
		Manager: "none",
		Status:  "unavailable",
		Error:   "no-supported-package-manager",
	})
}
