import { describe, expect, it } from "vitest";
import { executeLocalOsOperation } from "./runtime.js";

const readOnlyPolicy = {
  mode: "read-only" as const,
  shellEnabled: false,
  allowedPaths: [],
  blockedCommands: [],
  requireApprovalFor: [],
};

describe("Agent runtime capability boundary", () => {
  it("rejects legacy host administration tools", async () => {
    for (const toolName of [
      "files.list",
      "files.read",
      "files.search",
      "files.write_patch",
      "processes.list",
      "process.start",
      "process.terminate",
      "terminal.exec",
      "docker.ps",
      "docker.action",
      "nginx.status",
      "nginx.reload",
      "systemctl.status",
      "systemctl.action",
      "env.sync_pull",
      "env.sync_push",
      "proxy.http_request",
    ]) {
      const result = await executeLocalOsOperation({
        toolName,
        toolGroup: "legacy",
        risk: "read",
        policy: readOnlyPolicy,
      });
      expect(result.allowed, toolName).toBe(false);
      expect(result.reason, toolName).toBe("unsupported-agent-tool");
    }
  });

  it("retains read-only host metrics for device overview", async () => {
    const result = await executeLocalOsOperation({
      toolName: "metrics.snapshot",
      toolGroup: "metrics",
      risk: "read",
      policy: readOnlyPolicy,
    });
    expect(result.allowed).toBe(true);
    expect(result.reason).toBe("permitted");
    expect(() => JSON.parse(result.output ?? "")).not.toThrow();
  });

  it("retains browser automation while rejecting unsafe URL schemes", async () => {
    const result = await executeLocalOsOperation({
      toolName: "browser.navigate",
      toolGroup: "browser",
      risk: "read",
      url: "file:///etc/passwd",
      policy: readOnlyPolicy,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("disallowed-url-scheme");
  });
});
