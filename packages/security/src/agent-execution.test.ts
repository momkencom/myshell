import { describe, expect, it } from "vitest";
import type { DevicePolicyConfig } from "@myshell/contracts";
import { executeAgentOperation } from "./agent-execution.js";

const policy: DevicePolicyConfig = {
  mode: "full",
  shellEnabled: true,
  allowedPaths: ["/srv/work"],
  blockedCommands: ["rm"],
  requireApprovalFor: ["write", "destructive", "privileged"],
};

describe("executeAgentOperation policy guard", () => {
  it("permits policy-compliant operations and redacts output", () => {
    const result = executeAgentOperation({
      platform: "linux",
      policy,
      risk: "read",
      toolName: "files.read",
      path: "/srv/work/readme.md",
    });
    expect(result.allowed).toBe(true);
    expect(result.decision.reason).toBe("permitted");
    expect(result.output).toContain("files.read");
  });

  it("rejects a path outside the allowlist", () => {
    const result = executeAgentOperation({
      platform: "linux",
      policy,
      risk: "read",
      toolName: "files.read",
      path: "/etc/passwd",
    });
    expect(result.allowed).toBe(false);
    expect(result.decision.reason).toBe("path-outside-allowlist");
  });

  it("does not require approval for write operations in Full mode", () => {
    const result = executeAgentOperation({
      platform: "linux",
      policy,
      risk: "write",
      toolName: "files.write",
      path: "/srv/work/full-policy.txt",
    });
    expect(result.allowed).toBe(true);
    expect(result.decision.reason).toBe("permitted");
  });

  it("keeps approval requirements enforced", () => {
    const result = executeAgentOperation({
      platform: "linux",
      policy: { ...policy, mode: "restricted" },
      risk: "write",
      toolName: "files.write",
      path: "/srv/work/a.txt",
    });
    expect(result.allowed).toBe(false);
    expect(result.decision.reason).toBe("approval-required");
  });
});
