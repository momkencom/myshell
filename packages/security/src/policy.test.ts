import { describe, expect, it } from "vitest";
import { evaluateDevicePolicy, mergeDevicePolicies, type DevicePolicy } from "./policy.js";
const base: DevicePolicy = { mode: "read-only", shellEnabled: false, allowedPaths: ["/srv/work"], blockedCommands: ["rm", "shutdown"], requireApprovalFor: ["write", "destructive", "privileged"] };
describe("evaluateDevicePolicy", () => {
  it("uses the more restrictive mode and requires both policies to enable shell", () => {
    const local = { ...base, mode: "full" as const, shellEnabled: true };
    const cloud = { ...base, mode: "read-only" as const, shellEnabled: false };
    expect(mergeDevicePolicies(local, cloud)).toMatchObject({ mode: "read-only", shellEnabled: false });
  });
  it("intersects allowed paths instead of widening either policy", () => {
    const local = { ...base, allowedPaths: ["/var/log", "/srv/work/private"] };
    const cloud = { ...base, allowedPaths: ["/var/log/app", "/srv/work"] };
    expect(mergeDevicePolicies(local, cloud).allowedPaths).toEqual(["/var/log/app", "/srv/work/private"]);
  });
  it("intersects explicit Allow All aliases with the other policy's scoped paths", () => {
    const unrestricted = { ...base, allowedPaths: ["root"] };
    const scoped = { ...base, allowedPaths: ["/srv/work/private"] };
    expect(mergeDevicePolicies(unrestricted, scoped).allowedPaths).toEqual(["/srv/work/private"]);
    expect(mergeDevicePolicies(scoped, unrestricted).allowedPaths).toEqual(["/srv/work/private"]);
    expect(mergeDevicePolicies(unrestricted, { ...base, allowedPaths: ["*"] }).allowedPaths).toEqual(["*"]);
  });

  it("denies all paths when the allowlists do not overlap", () => {
    const local = { ...base, allowedPaths: ["/var/log"] };
    const cloud = { ...base, allowedPaths: ["/srv/work"] };
    expect(mergeDevicePolicies(local, cloud).allowedPaths).toEqual([]);
  });
  it("unions blocked commands and approval requirements", () => {
    const local = { ...base, blockedCommands: ["rm"], requireApprovalFor: ["write" as const] };
    const cloud = { ...base, blockedCommands: ["shutdown"], requireApprovalFor: ["privileged" as const] };
    const merged = mergeDevicePolicies(local, cloud);
    expect(merged.blockedCommands).toEqual(["rm", "shutdown"]);
    expect(merged.requireApprovalFor).toEqual(["write", "privileged"]);
  });
  it("permits reads by default", () => expect(evaluateDevicePolicy(base, { risk: "read" })).toEqual({ allowed: true, reason: "permitted" }));
  it("denies writes in read-only mode", () => expect(evaluateDevicePolicy(base, { risk: "write" })).toEqual({ allowed: false, reason: "read-only" }));
  it("denies shell when disabled", () => expect(evaluateDevicePolicy({ ...base, mode: "full" }, { risk: "read", command: "whoami" })).toEqual({ allowed: false, reason: "shell-disabled" }));
  it("denies blocked commands", () => expect(evaluateDevicePolicy({ ...base, mode: "full", shellEnabled: true }, { risk: "destructive", command: "rm -rf /", approvalGranted: true })).toEqual({ allowed: false, reason: "blocked-command" }));
  it("enforces path boundaries", () => expect(evaluateDevicePolicy({ ...base, mode: "full" }, { risk: "read", path: "/srv/work-evil/file" })).toEqual({ allowed: false, reason: "path-outside-allowlist" }));
  it("allows descendants of the filesystem root when root is explicitly allowlisted", () => expect(evaluateDevicePolicy({ ...base, allowedPaths: ["/"], mode: "full" }, { risk: "read", path: "/var/log/syslog" })).toEqual({ allowed: true, reason: "permitted" }));
  it("supports explicit Allow All aliases without granting them by default", () => {
    for (const rootAlias of ["/", "*", "all", "root"]) {
      expect(evaluateDevicePolicy({ ...base, allowedPaths: [rootAlias] }, { risk: "read", path: "/etc/passwd" })).toEqual({ allowed: true, reason: "permitted" });
    }
    expect(evaluateDevicePolicy({ ...base, allowedPaths: [] }, { risk: "read", path: "/etc/passwd" })).toEqual({ allowed: false, reason: "path-outside-allowlist" });
  });

  it("rejects traversal outside an allowlisted directory", () => expect(evaluateDevicePolicy({ ...base, mode: "full" }, { risk: "read", path: "/srv/work/../etc/passwd" })).toEqual({ allowed: false, reason: "path-outside-allowlist" }));
  it("requires approval for sensitive actions", () => expect(evaluateDevicePolicy({ ...base, mode: "full" }, { risk: "write", path: "/srv/work/a.txt" })).toEqual({ allowed: false, reason: "approval-required" }));
  it("permits approved scoped writes", () => expect(evaluateDevicePolicy({ ...base, mode: "restricted" }, { risk: "write", path: "/srv/work/a.txt", approvalGranted: true })).toEqual({ allowed: true, reason: "permitted" }));
  it("intersects allowedCommands when both local and cloud policies define allowlists", () => {
    const local = { ...base, mode: "restricted" as const, shellEnabled: true, allowedCommands: ["uptime", "git status", "ls"] };
    const cloud = { ...base, mode: "restricted" as const, shellEnabled: true, allowedCommands: ["git", "whoami"] };
    expect(mergeDevicePolicies(local, cloud).allowedCommands).toEqual(["git status"]);
  });
  it("permits allowlisted commands and rejects commands outside the allowlist", () => {
    const policy = { ...base, mode: "restricted" as const, shellEnabled: true, allowedCommands: ["uptime", "ls -la"], requireApprovalFor: [] };
    expect(evaluateDevicePolicy(policy, { risk: "read", command: "uptime" })).toEqual({ allowed: true, reason: "permitted" });
    expect(evaluateDevicePolicy(policy, { risk: "read", command: "ls -la /tmp" })).toEqual({ allowed: true, reason: "permitted" });
    expect(evaluateDevicePolicy(policy, { risk: "read", command: "cat /etc/shadow" })).toEqual({ allowed: false, reason: "command-not-allowlisted" });
  });
  it("blocks shell metacharacters even on allowlisted prefixes", () => {
    const policy = { ...base, mode: "restricted" as const, shellEnabled: true, allowedCommands: ["echo"], requireApprovalFor: [] };
    expect(evaluateDevicePolicy(policy, { risk: "read", command: "echo hi; rm -rf /" })).toEqual({ allowed: false, reason: "blocked-command" });
    expect(evaluateDevicePolicy(policy, { risk: "read", command: "echo $(whoami)" })).toEqual({ allowed: false, reason: "blocked-command" });
  });
});