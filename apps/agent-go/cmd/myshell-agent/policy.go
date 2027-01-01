package main

import (
	"flag"
	"fmt"
	"strings"

	"myshell/agent-go/internal/config"
)

// cmdPolicy exposes explicit, local-owner policy consent. Cloud policy remains
// unable to widen the local ceiling until an administrator confirms it here.
func cmdPolicy(args []string) error {
	if len(args) == 0 {
		return fmt.Errorf("usage: myshell-agent policy <show|accept-cloud|reset-read-only>")
	}
	switch args[0] {
	case "show":
		creds, err := config.LoadCredentials()
		if err != nil {
			return err
		}
		local := config.LoadPolicy()
		effective := config.LoadEffectivePolicy(creds.DeviceID)
		cloud, ok := config.LoadCloudPolicy(creds.DeviceID)
		fmt.Printf("Device ID       : %s\n", creds.DeviceID)
		fmt.Printf("Local ceiling   : %s (shell=%v)\n", local.Mode, local.ShellEnabled)
		if ok {
			fmt.Printf("Cloud policy    : %s (shell=%v, revision=%s)\n", cloud.Policy.Mode, cloud.Policy.ShellEnabled, cloud.Revision)
		} else {
			fmt.Println("Cloud policy    : not synchronized")
		}
		fmt.Printf("Effective policy: %s (shell=%v)\n", effective.Mode, effective.ShellEnabled)
		fmt.Printf("Effective paths : %s\n", strings.Join(effective.AllowedPaths, ", "))
		return nil
	case "accept-cloud":
		fs := flag.NewFlagSet("policy accept-cloud", flag.ContinueOnError)
		confirm := fs.Bool("confirm", false, "Confirm this local device owner authorizes the synchronized cloud policy")
		if err := fs.Parse(args[1:]); err != nil {
			return err
		}
		if !*confirm {
			return fmt.Errorf("explicit local consent required; rerun with --confirm after reviewing policy show")
		}
		creds, err := config.LoadCredentials()
		if err != nil {
			return err
		}
		cloud, ok := config.LoadCloudPolicy(creds.DeviceID)
		if !ok {
			return fmt.Errorf("no valid cloud policy is synchronized for this device; keep the agent connected and retry")
		}
		if cloud.Policy.Mode == "full" && !cloud.Policy.ShellEnabled {
			return fmt.Errorf("invalid full policy: shellEnabled must be true")
		}
		if err := config.SavePolicy(cloud.Policy); err != nil {
			return fmt.Errorf("save-local-policy: %w", err)
		}
		fmt.Printf("Local policy ceiling updated to synchronized cloud revision %s. Effective policy: %s (shell=%v).\n", cloud.Revision, cloud.Policy.Mode, cloud.Policy.ShellEnabled)
		fmt.Println("The running agent reads the local policy on each execution; no restart is required.")
		return nil
	case "reset-read-only":
		fs := flag.NewFlagSet("policy reset-read-only", flag.ContinueOnError)
		confirm := fs.Bool("confirm", false, "Confirm resetting this device to its local read-only baseline")
		if err := fs.Parse(args[1:]); err != nil {
			return err
		}
		if !*confirm {
			return fmt.Errorf("explicit confirmation required; rerun with --confirm")
		}
		if err := config.SavePolicy(config.ReadOnlyPolicy()); err != nil {
			return err
		}
		fmt.Println("Local policy reset to read-only. Cloud policy can no longer elevate it.")
		return nil
	default:
		return fmt.Errorf("unknown policy subcommand: %s", args[0])
	}
}
