package runtime

import (
	"encoding/json"
	"testing"
)

func TestParseAptUpgradable(t *testing.T) {
	raw := `Listing...
openssl/jammy-security 3.0.2-0ubuntu1.18 amd64 [upgradable from: 3.0.2-0ubuntu1.17]
curl/jammy-updates 7.81.0-1ubuntu1.18 amd64 [upgradable from: 7.81.0-1ubuntu1.17]
WARNING: apt does not have a stable CLI interface.
`
	pkgs := parseAptUpgradable(raw)
	if len(pkgs) != 2 {
		t.Fatalf("expected 2 packages, got %d: %+v", len(pkgs), pkgs)
	}
	if pkgs[0].Name != "openssl" || !pkgs[0].Security || pkgs[0].CurrentVersion != "3.0.2-0ubuntu1.17" || pkgs[0].AvailableVersion != "3.0.2-0ubuntu1.18" {
		t.Fatalf("unexpected openssl package: %+v", pkgs[0])
	}
	if pkgs[1].Name != "curl" || pkgs[1].Security {
		t.Fatalf("unexpected curl package: %+v", pkgs[1])
	}
}

func TestParseLinePackages(t *testing.T) {
	dnf := parseLinePackages("Last metadata expiration check\nopenssl.x86_64 3.0.12-1.el9 updates\n", "dnf")
	if len(dnf) != 1 || dnf[0].Name != "openssl.x86_64" || dnf[0].AvailableVersion != "3.0.12-1.el9" {
		t.Fatalf("unexpected dnf result: %+v", dnf)
	}

	apk := parseLinePackages("busybox-1.36.1-r1 < 1.36.1-r2\n", "apk")
	if len(apk) != 1 || apk[0].Name != "busybox-1.36.1-r1" || apk[0].AvailableVersion != "1.36.1-r2" {
		t.Fatalf("unexpected apk result: %+v", apk)
	}

	brew := parseLinePackages("jq\nripgrep\n", "brew")
	if len(brew) != 2 || brew[0].Name != "jq" || brew[1].Name != "ripgrep" {
		t.Fatalf("unexpected brew result: %+v", brew)
	}
}

func TestMarshalUpdateScanContract(t *testing.T) {
	out := marshalUpdateScan(updateScanResult{Manager: "none", Status: "unavailable", Error: "no-supported-package-manager"})
	if !out.Allowed {
		t.Fatalf("expected allowed output")
	}
	var parsed map[string]any
	if err := json.Unmarshal([]byte(out.Output), &parsed); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if parsed["manager"] != "none" || parsed["status"] != "unavailable" {
		t.Fatalf("unexpected json payload: %v", parsed)
	}
	if _, ok := parsed["packages"].([]any); !ok {
		t.Fatalf("expected packages array in payload: %v", parsed)
	}
}
