import { describe, expect, it } from "vitest";
import { getDevicePresets, resolveConsoleToolSpec } from "./device-console-tools.js";

describe("device-console-tools", () => {
  it("allows browser automation only and rejects host administration tools", () => {
    expect(resolveConsoleToolSpec("browser.navigate")?.toolGroup).toBe("browser");
    expect(resolveConsoleToolSpec("browser.click")?.risk).toBe("write");
    for (const tool of [
      "files.read", "files.write_patch", "processes.list", "process.terminate",
      "terminal.exec", "docker.ps", "docker.action", "nginx.status",
      "nginx.reload", "systemctl.status", "systemctl.action",
      "env.sync_pull", "env.sync_push", "proxy.http_request",
    ]) {
      expect(resolveConsoleToolSpec(tool), tool).toBeNull();
    }
    expect(resolveConsoleToolSpec("unknown.evil_tool")).toBeNull();
  });

  it("returns only a browser connectivity preset", () => {
    const presets = getDevicePresets("linux");
    expect(presets).toHaveLength(1);
    expect(presets[0]?.toolName).toBe("browser.navigate");
    expect(presets[0]?.category).toBe("browser");
  });
});
