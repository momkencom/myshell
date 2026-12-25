package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"myshell/agent-go/internal/config"
	"myshell/agent-go/internal/metrics"
	"myshell/agent-go/internal/qr"
	"myshell/agent-go/internal/relay"
	"myshell/agent-go/internal/runtime"
	"myshell/agent-go/internal/service"
	"myshell/agent-go/internal/updater"
	"myshell/agent-go/internal/verify"
)

var agentVersion = config.DefaultVersion

func main() {
	if len(os.Args) < 2 {
		printUsage()
		os.Exit(1)
	}

	cmd := os.Args[1]
	args := os.Args[2:]
	var err error

	switch cmd {
	case "version", "--version", "-v":
		fmt.Printf("myshell-agent %s (%s/%s)\n", agentVersion, config.DetectPlatform(), config.DetectArch())
	case "pair":
		err = cmdEnroll(args)
	case "repair":
		err = cmdRepair(args)
	case "update", "upgrade":
		err = cmdUpdate(args)
	case "verify-device":
		err = cmdVerifyDevice(args)
	case "enroll":
		err = cmdEnroll(args)
	case "key-verify":
		err = cmdKeyVerify(args)
	case "run":
		err = cmdRun()
	case "status":
		err = cmdStatus()
	case "doctor":
		err = cmdDoctor()
	case "service":
		err = cmdService(args)
	case "token":
		err = cmdToken(args)
	case "skills":
		err = cmdSkills(args)
	case "help", "--help", "-h":
		printUsage()
	default:
		fmt.Fprintf(os.Stderr, "Unknown command: %s\n", cmd)
		printUsage()
		os.Exit(1)
	}

	if err != nil {
		fmt.Fprintf(os.Stderr, "Error: %v\n", err)
		os.Exit(1)
	}
}

func printUsage() {
	fmt.Println(`MyShell CLI (myshell / myshell-agent)

Commands:
  pair            Pair this device via --code (2HYD-3DJD3), --web, --qr, --setup-key, or --token
  repair          Re-pair an existing device and rotate its credential using --code (2HYD-3DJD3)
  update          Download, verify (SHA-256), and install the latest agent binary
  upgrade         Alias for update
  verify-device   Verify this device via code, web URL, optional QR code, and Ed25519 key
  enroll          Alias for pair
  key-verify      Run an Ed25519 public-key challenge verification against the server
  run             Connect outbound WSS relay and execute policy-gated MCP tools
  status          Display stored device credentials, key fingerprint, and policy mode
  doctor          Verify local config, identity key, metrics, and server connectivity
  service         Manage background service (install|start|stop|restart|status|uninstall)
  token           Update stored agent credential (set)
  skills          Manage local SKILL.md modules (list|load|install|uninstall)
  version         Print agent version and platform`)
}

func saveSelectedPolicy(fullAccess bool, readOnly bool, allowedPaths string) error {
	var policy config.DevicePolicy
	if fullAccess && !readOnly {
		var extra []string
		for _, p := range strings.Split(allowedPaths, ",") {
			if t := strings.TrimSpace(p); t != "" {
				extra = append(extra, t)
			}
		}
		policy = config.FullAccessPolicy(extra)
	} else {
		policy = config.DefaultPolicy()
		if strings.TrimSpace(allowedPaths) != "" {
			var list []string
			for _, p := range strings.Split(allowedPaths, ",") {
				if t := strings.TrimSpace(p); t != "" {
					list = append(list, t)
				}
			}
			if len(list) > 0 {
				policy.AllowedPaths = list
			}
		}
	}
	return config.SavePolicy(policy)
}

func cmdVerifyDevice(args []string) error {
	fs := flag.NewFlagSet("verify-device", flag.ExitOnError)
	serverURL := fs.String("server", "https://shell.momken.com", "MyShell server URL")
	name := fs.String("name", "", "Device display name")
	showQR := fs.Bool("qr", true, "Render QR code in terminal")
	useKey := fs.Bool("key-challenge", true, "Bind and verify device Ed25519 key")
	fullAccess := fs.Bool("full-access", false, "Enable full access local policy")
	readOnly := fs.Bool("readonly", false, "Force read-only local policy")
	allowedPaths := fs.String("allowed-paths", "", "Comma-separated allowed root directories")
	_ = fs.Parse(args)

	identity, err := config.LoadOrCreateIdentity()
	if err != nil {
		return err
	}
	var idPtr *config.Identity
	method := "web_url"
	if *useKey {
		idPtr = &identity
	}
	if *showQR {
		method = "qr_code"
	}

	client := verify.NewClient(*serverURL)
	started, err := client.StartWebVerification(*name, method, idPtr)
	if err != nil {
		return err
	}

	fmt.Println()
	fmt.Printf("  Verification code : %s\n", started.UserCode)
	fmt.Printf("  Verification URL  : %s\n", started.VerificationURL)
	if started.PublicKeyFingerprint != "" {
		fmt.Printf("  Ed25519 key       : %s\n", started.PublicKeyFingerprint)
	}
	fmt.Printf("  Expires at        : %s\n", started.ExpiresAt)
	fmt.Println()

	if *showQR {
		if rendered := qr.RenderTerminal(started.QRPayload); rendered != "" {
			fmt.Print(rendered)
			fmt.Println("  Scan the QR code above or open the verification URL to approve this device.")
			fmt.Println()
		}
	}

	interval := time.Duration(started.IntervalSeconds) * time.Second
	if interval < 2*time.Second {
		interval = 3 * time.Second
	}
	deadline, _ := time.Parse(time.RFC3339, started.ExpiresAt)
	if deadline.IsZero() {
		deadline = time.Now().Add(10 * time.Minute)
	}

	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	ctx, cancelDeadline := context.WithDeadline(ctx, deadline)
	defer cancelDeadline()

	fmt.Print("Waiting for approval")
	poll, err := client.WaitForApproval(ctx, started.DeviceCode, interval, &identity, func() {
		fmt.Print(".")
	})
	fmt.Println()
	if err != nil {
		return err
	}

	fmt.Println("Device approved and verified!")
	creds := config.Credentials{
		ServerURL:            config.NormalizeServerURL(*serverURL),
		DeviceID:             poll.DeviceID,
		AgentToken:           poll.AgentToken,
		PublicKeyBase64:      identity.PublicKeyBase64(),
		PublicKeyFingerprint: config.Fingerprint(identity.PublicKey),
		VerificationMethod:   poll.VerificationMethod,
	}
	if err := config.SaveCredentials(creds); err != nil {
		return err
	}
	if err := saveSelectedPolicy(*fullAccess, *readOnly, *allowedPaths); err != nil {
		return err
	}
	fmt.Printf("Device ID : %s\n", creds.DeviceID)
	fmt.Printf("Method    : %s\n", creds.VerificationMethod)
	fmt.Println("Run 'myshell-agent run' or 'myshell-agent service install && myshell-agent service start'.")
	return nil
}

func cmdEnroll(args []string) error {
	fs := flag.NewFlagSet("enroll", flag.ExitOnError)
	serverURL := fs.String("server", "https://shell.momken.com", "MyShell server URL")
	code := fs.String("code", "", "Pairing code (e.g. 2HYD-3DJD3)")
	setupKey := fs.String("setup-key", "", "Workspace setup key (msh_setup_...)")
	token := fs.String("token", "", "Existing headless agent token (msh_dev_...)")
	name := fs.String("name", "", "Device display name")
	useWebVerify := fs.Bool("verify-device", false, "Use interactive web URL verification")
	useWebAlias := fs.Bool("web", false, "Alias for --verify-device")
	useQR := fs.Bool("qr", false, "Show QR code during web verification")
	useKey := fs.Bool("key-challenge", true, "Bind and verify device Ed25519 key")
	fullAccess := fs.Bool("full-access", false, "Enable full access local policy")
	readOnly := fs.Bool("readonly", false, "Force read-only local policy")
	allowedPaths := fs.String("allowed-paths", "", "Comma-separated allowed root directories")
	_ = fs.Parse(args)

	if *useWebVerify || *useWebAlias || (*code == "" && *setupKey == "" && *token == "") {
		forward := []string{"--server", *serverURL}
		if *name != "" {
			forward = append(forward, "--name", *name)
		}
		if *useQR {
			forward = append(forward, "--qr")
		}
		if *useKey {
			forward = append(forward, "--key-challenge")
		}
		if *fullAccess {
			forward = append(forward, "--full-access")
		}
		if *readOnly {
			forward = append(forward, "--readonly")
		}
		if *allowedPaths != "" {
			forward = append(forward, "--allowed-paths", *allowedPaths)
		}
		return cmdVerifyDevice(forward)
	}

	identity, err := config.LoadOrCreateIdentity()
	if err != nil {
		return err
	}
	client := verify.NewClient(*serverURL)
	var idPtr *config.Identity
	if *useKey {
		idPtr = &identity
	}

	var res verify.EnrollResult
	method := "pairing_code"
	switch {
	case *code != "":
		res, err = client.EnrollWithPairingCode(*code, *name, idPtr)
		method = "pairing_code"
	case *setupKey != "":
		res, err = client.EnrollWithSetupKey(*setupKey, *name, idPtr, agentVersion)
		method = "setup_key"
	case *token != "":
		res, err = client.VerifyHeadlessToken(*token, idPtr)
		method = "token"
	}
	if err != nil {
		return err
	}

	creds := config.Credentials{
		ServerURL:            config.NormalizeServerURL(*serverURL),
		DeviceID:             res.Device.ID,
		AgentToken:           res.AgentToken,
		PublicKeyBase64:      identity.PublicKeyBase64(),
		PublicKeyFingerprint: config.Fingerprint(identity.PublicKey),
		VerificationMethod:   method,
	}
	if err := config.SaveCredentials(creds); err != nil {
		return err
	}
	if err := saveSelectedPolicy(*fullAccess, *readOnly, *allowedPaths); err != nil {
		return err
	}
	if res.Repaired {
		fmt.Printf("Re-paired device %s (%s) via %s\n", creds.DeviceID, res.Device.Name, method)
	} else {
		fmt.Printf("Enrolled device %s (%s) via %s\n", creds.DeviceID, res.Device.Name, method)
	}
	fmt.Printf("Ed25519 fingerprint: %s\n", creds.PublicKeyFingerprint)
	return nil
}

func defaultServerURL() string {
	if creds, err := config.LoadCredentials(); err == nil && strings.TrimSpace(creds.ServerURL) != "" {
		return creds.ServerURL
	}
	return "https://shell.momken.com"
}

func cmdRepair(args []string) error {
	fs := flag.NewFlagSet("repair", flag.ExitOnError)
	serverURL := fs.String("server", defaultServerURL(), "MyShell server URL")
	code := fs.String("code", "", "One-time re-pair code (e.g. 2HYD-3DJD3)")
	name := fs.String("name", "", "Optional device display name")
	useKey := fs.Bool("key-challenge", true, "Bind and verify device Ed25519 key")
	_ = fs.Parse(args)

	if strings.TrimSpace(*code) == "" {
		return fmt.Errorf("usage: myshell repair --code <2HYD-3DJD3> [--server URL]")
	}

	identity, err := config.LoadOrCreateIdentity()
	if err != nil {
		return err
	}
	var idPtr *config.Identity
	if *useKey {
		idPtr = &identity
	}
	client := verify.NewClient(*serverURL)
	res, err := client.EnrollWithPairingCode(*code, *name, idPtr)
	if err != nil {
		return err
	}

	creds := config.Credentials{
		ServerURL:            config.NormalizeServerURL(*serverURL),
		DeviceID:             res.Device.ID,
		AgentToken:           res.AgentToken,
		PublicKeyBase64:      identity.PublicKeyBase64(),
		PublicKeyFingerprint: config.Fingerprint(identity.PublicKey),
		VerificationMethod:   "pairing_code",
	}
	if err := config.SaveCredentials(creds); err != nil {
		return err
	}
	fmt.Printf("Re-paired device %s (%s)\n", creds.DeviceID, res.Device.Name)
	fmt.Printf("Ed25519 fingerprint: %s\n", creds.PublicKeyFingerprint)
	fmt.Println("Run 'myshell service restart' to reconnect with the rotated credential.")
	return nil
}

func cmdUpdate(args []string) error {
	fs := flag.NewFlagSet("update", flag.ExitOnError)
	serverURL := fs.String("server", defaultServerURL(), "MyShell server URL")
	fromSource := fs.Bool("from-source", false, "Build from hosted Go source tarball instead of prebuilt binary")
	_ = fs.Parse(args)

	res, err := updater.SelfUpdate(*serverURL, "", *fromSource)
	if err != nil {
		return err
	}
	fmt.Printf("Updated %s\n", res.TargetPath)
	fmt.Printf("Artifact : %s\n", res.Artifact)
	fmt.Printf("Source   : %s\n", res.Source)
	fmt.Printf("SHA-256  : %s\n", res.SHA256)
	return nil
}

func cmdKeyVerify(args []string) error {
	fs := flag.NewFlagSet("key-verify", flag.ExitOnError)
	serverURL := fs.String("server", "", "Override MyShell server URL")
	_ = fs.Parse(args)

	creds, err := config.LoadCredentials()
	if err != nil {
		return err
	}
	identity, err := config.LoadOrCreateIdentity()
	if err != nil {
		return err
	}
	srv := creds.ServerURL
	if *serverURL != "" {
		srv = *serverURL
	}
	client := verify.NewClient(srv)
	res, err := client.PerformEd25519KeyChallenge(creds.DeviceID, identity)
	if err != nil {
		return err
	}
	fmt.Printf("Ed25519 challenge verified for %s (%s) at %s\n", res.DeviceID, res.PublicKeyFingerprint, res.VerifiedAt)
	return nil
}

func cmdRun() error {
	creds, err := config.LoadCredentials()
	if err != nil {
		return fmt.Errorf("agent not enrolled yet: %w", err)
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()

	client := relay.NewClient(creds, config.LoadPolicy)
	client.OnState = func(state string) {
		fmt.Printf("[%s] relay=%s device=%s\n", time.Now().UTC().Format(time.RFC3339), state, creds.DeviceID)
	}
	return client.Run(ctx)
}

func cmdStatus() error {
	creds, err := config.LoadCredentials()
	if err != nil {
		fmt.Println("Status: not enrolled")
		return nil
	}
	policy := config.LoadPolicy()
	fmt.Printf("Device ID           : %s\n", creds.DeviceID)
	fmt.Printf("Server URL          : %s\n", creds.ServerURL)
	fmt.Printf("Verification Method : %s\n", creds.VerificationMethod)
	fmt.Printf("Ed25519 Fingerprint : %s\n", creds.PublicKeyFingerprint)
	fmt.Printf("Policy Mode         : %s (shell=%v)\n", policy.Mode, policy.ShellEnabled)
	fmt.Printf("Allowed Paths       : %s\n", strings.Join(policy.AllowedPaths, ", "))
	return nil
}

func cmdDoctor() error {
	dir, err := config.ConfigDir()
	if err != nil {
		return err
	}
	snap := metrics.Collect()
	fmt.Printf("Version     : %s (%s/%s)\n", agentVersion, config.DetectPlatform(), config.DetectArch())
	fmt.Printf("Config Dir  : %s\n", dir)
	fmt.Printf("CPU / RAM   : %.1f%% (%d cores) / %.0f MB of %.0f MB\n", snap.CPUPercent, snap.CPUCores, snap.MemoryUsedMB, snap.MemoryTotalMB)
	if id, err := config.LoadOrCreateIdentity(); err == nil {
		fmt.Printf("Ed25519 Key : %s\n", config.Fingerprint(id.PublicKey))
	}
	if creds, err := config.LoadCredentials(); err == nil {
		fmt.Printf("Enrolled    : yes (%s)\n", creds.DeviceID)
	} else {
		fmt.Println("Enrolled    : no")
	}
	return nil
}

func cmdService(args []string) error {
	if len(args) == 0 {
		return fmt.Errorf("usage: myshell-agent service <install|start|stop|restart|status|uninstall>")
	}
	switch args[0] {
	case "install":
		target, err := service.Install()
		if err != nil {
			return err
		}
		fmt.Printf("Installed service unit: %s\n", target)
		return nil
	default:
		out, err := service.Control(args[0])
		if out != "" {
			fmt.Println(out)
		}
		return err
	}
}

func cmdToken(args []string) error {
	if len(args) < 2 || args[0] != "set" {
		return fmt.Errorf("usage: myshell-agent token set <msh_dev_...>")
	}
	creds, err := config.LoadCredentials()
	if err != nil {
		return err
	}
	creds.AgentToken = strings.TrimSpace(args[1])
	if err := config.SaveCredentials(creds); err != nil {
		return err
	}
	fmt.Println("Agent token updated.")
	return nil
}

func cmdSkills(args []string) error {
	if len(args) == 0 {
		args = []string{"list"}
	}
	switch args[0] {
	case "list":
		res := runtime.Execute(runtime.ExecutionInput{ToolName: "skills.list", ToolGroup: "files", Risk: "read"})
		fmt.Println(res.Output)
	case "load":
		if len(args) < 2 {
			return fmt.Errorf("usage: myshell-agent skills load <name>")
		}
		res := runtime.Execute(runtime.ExecutionInput{ToolName: "skills.load", ToolGroup: "files", Risk: "read", Query: args[1]})
		fmt.Println(res.Output)
	case "uninstall":
		if len(args) < 2 {
			return fmt.Errorf("usage: myshell-agent skills uninstall <name>")
		}
		res := runtime.Execute(runtime.ExecutionInput{ToolName: "skills.uninstall", ToolGroup: "files", Risk: "destructive", Query: args[1], ApprovalGranted: true})
		fmt.Println(res.Output)
	default:
		return fmt.Errorf("unknown skills subcommand: %s", args[0])
	}
	return nil
}
