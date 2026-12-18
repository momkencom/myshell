import { describe, expect, it } from "vitest";
import type { DeviceRecord } from "@myshell/contracts";
import {
  buildSandboxPreviewOutput,
  getDevicePresets,
  resolveConsoleToolSpec,
} from "./device-console-tools.js";

const sampleDevice: DeviceRecord = {
  id: "dev-linux-01",
  name: "edge-linux",
  hostname: "edge.local",
  platform: "linux",
  status: "online",
  agentVersion: "0.4.2",
  region: "me-central-1",
  lastHeartbeatAt: new Date().toISOString(),
  enrolledAt: new Date().toISOString(),
  activeSessionsCount: 0,
  policy: {
    mode: "read-only",
    shellEnabled: false,
    allowedPaths: ["/var/log"],
    blockedCommands: ["rm"],
    requireApprovalFor: ["write", "destructive", "privileged"],
  },
};

describe("device-console-tools", () => {
  it("resolveConsoleToolSpec maps risk authoritatively and rejects unknown tools", () => {
    expect(resolveConsoleToolSpec("files.read")).toEqual({
      toolName: "files.read",
      toolGroup: "files",
      risk: "read",
      createJob: false,
    });
    expect(resolveConsoleToolSpec("terminal.exec")?.risk).toBe("privileged");
    expect(resolveConsoleToolSpec("process.terminate")?.risk).toBe("destructive");
    expect(resolveConsoleToolSpec("files.write_patch")?.risk).toBe("write");
    expect(resolveConsoleToolSpec("unknown.evil_tool")).toBeNull();
  });

  it("getDevicePresets returns OS-appropriate presets", () => {
    const linuxPresets = getDevicePresets("linux");
    expect(linuxPresets.some((p) => p.toolName === "processes.snapshot")).toBe(true);
    expect(linuxPresets.some((p) => p.command === "uname -a")).toBe(true);

    const winPresets = getDevicePresets("windows");
    expect(winPresets.some((p) => p.path === "C:/Users/Public/myshell-ro")).toBe(true);
    expect(winPresets.some((p) => p.command === "whoami")).toBe(true);
  });

  it("buildSandboxPreviewOutput builds bounded read previews without empty output", () => {
    const listOut = buildSandboxPreviewOutput("files.list", { path: "/var/log" }, sampleDevice);
    expect(listOut).toMatch(/\[file\] access\.log/);

    const procOut = buildSandboxPreviewOutput("processes.snapshot", {}, sampleDevice);
    expect(procOut).toMatch(/edge-linux/);
  });
});
