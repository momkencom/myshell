import { describe, expect, it } from "vitest";
import { getDevicePresets, resolveConsoleToolSpec } from "./device-console-tools.js";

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
});
