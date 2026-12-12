import { describe, expect, it } from "vitest";
import { evaluateDevicePolicy, type DevicePolicy } from "./policy.js";
const base: DevicePolicy = { mode: "read-only", shellEnabled: false, allowedPaths: ["/srv/work"], blockedCommands: ["rm", "shutdown"], requireApprovalFor: ["write", "destructive", "privileged"] };
describe("evaluateDevicePolicy", () => {
  it("permits reads by default", () => expect(evaluateDevicePolicy(base, { risk: "read" })).toEqual({ allowed: true, reason: "permitted" }));
  it("denies writes in read-only mode", () => expect(evaluateDevicePolicy(base, { risk: "write" })).toEqual({ allowed: false, reason: "read-only" }));
  it("denies shell when disabled", () => expect(evaluateDevicePolicy({ ...base, mode: "full" }, { risk: "read", command: "whoami" })).toEqual({ allowed: false, reason: "shell-disabled" }));
  it("denies blocked commands", () => expect(evaluateDevicePolicy({ ...base, mode: "full", shellEnabled: true }, { risk: "destructive", command: "rm -rf /", approvalGranted: true })).toEqual({ allowed: false, reason: "blocked-command" }));
  it("enforces path boundaries", () => expect(evaluateDevicePolicy({ ...base, mode: "full" }, { risk: "read", path: "/srv/work-evil/file" })).toEqual({ allowed: false, reason: "path-outside-allowlist" }));
  it("requires approval for sensitive actions", () => expect(evaluateDevicePolicy({ ...base, mode: "full" }, { risk: "write", path: "/srv/work/a.txt" })).toEqual({ allowed: false, reason: "approval-required" }));
  it("permits approved scoped writes", () => expect(evaluateDevicePolicy({ ...base, mode: "restricted" }, { risk: "write", path: "/srv/work/a.txt", approvalGranted: true })).toEqual({ allowed: true, reason: "permitted" }));

  it("blocks a denied executable even when arguments are tab-separated", () => expect(evaluateDevicePolicy({ ...base, mode: "full", shellEnabled: true }, { risk: "destructive", command: "rm\t-rf /", approvalGranted: true })).toEqual({ allowed: false, reason: "blocked-command" }));
  it("rejects compound shell command syntax", () => expect(evaluateDevicePolicy({ ...base, mode: "full", shellEnabled: true }, { risk: "read", command: "echo safe; rm -rf /" })).toEqual({ allowed: false, reason: "blocked-command" }));
  it("does not block executable names that only share a prefix", () => expect(evaluateDevicePolicy({ ...base, mode: "full", shellEnabled: true }, { risk: "read", command: "rmbackup --version" })).toEqual({ allowed: true, reason: "permitted" }));
});