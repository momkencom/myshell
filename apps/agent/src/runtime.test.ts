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

    const unconfiguredFiles = await executeLocalOsOperation({
      toolName: "files.list",
      toolGroup: "files",
      risk: "read",
      policy: readOnlyPolicy,
    });
    expect(unconfiguredFiles.allowed).toBe(false);
    expect(unconfiguredFiles.reason).toBe("path-outside-allowlist");
  });

  it("supports proxy.probe and blocks metadata destinations", async () => {
    const blocked = await executeLocalOsOperation({
      toolName: "proxy.probe",
      toolGroup: "proxy",
      risk: "read",
      url: "http://169.254.169.254/latest/meta-data",
      policy: readOnlyPolicy,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe("metadata-host-blocked");

    const validLoopback = await executeLocalOsOperation({
      toolName: "proxy.probe",
      toolGroup: "proxy",
      risk: "read",
      url: "http://127.0.0.1:59999/health",
      policy: readOnlyPolicy,
    });
    expect(validLoopback.allowed).toBe(true);
    expect(validLoopback.reason).toBe("permitted");
    const parsed = JSON.parse(validLoopback.output ?? "{}");
    expect(parsed.reachable).toBe(false);
    expect(parsed.error).toBe("service-offline-on-device");
  });

  it("supports proxy.http_request and blocks metadata destinations", async () => {
    const blocked = await executeLocalOsOperation({
      toolName: "proxy.http_request",
      toolGroup: "proxy",
      risk: "read",
      url: "http://metadata.google.internal/computeMetadata/v1",
      policy: readOnlyPolicy,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe("metadata-host-blocked");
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
