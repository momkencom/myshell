import { describe, expect, it } from "vitest";
import path from "node:path";
import os from "node:os";
import type { DevicePluginRuntimePayload } from "@myshell/contracts";
import {
  checkBinaryPrerequisites,
  executeDevicePluginOperation,
  resolveConfinedPluginDir,
} from "./plugins.js";

function basePayload(overrides: Partial<DevicePluginRuntimePayload> = {}): DevicePluginRuntimePayload {
  return {
    pluginId: "plg_test",
    slug: "hexstrike-ai",
    sourceType: "catalog",
    transport: "local-http",
    httpHost: "127.0.0.1",
    httpPort: 8888,
    healthPath: "/health",
    args: [],
    mcpArgs: [],
    installSteps: [],
    authMode: "none",
    resolvedHeaders: {},
    resolvedQueryParams: {},
    resolvedEnv: {},
    ...overrides,
  };
}

describe("agent plugin path confinement", () => {
  it("confines plugin directories under MYSHELL_PLUGINS_DIR or ~/.myshell/plugins", () => {
    const prev = process.env["MYSHELL_PLUGINS_DIR"];
    const base = path.join(os.tmpdir(), "myshell-plugin-test-base");
    process.env["MYSHELL_PLUGINS_DIR"] = base;
    try {
      const resolved = resolveConfinedPluginDir("hexstrike-ai");
      expect(resolved).toBe(path.join(base, "hexstrike-ai"));
      expect(resolveConfinedPluginDir("hexstrike-ai", "sub/dir")).toBe(
        path.join(base, "hexstrike-ai", "sub", "dir"),
      );
      expect(() => resolveConfinedPluginDir("hexstrike-ai", "../../etc")).toThrow(
        "plugin-subdir-escape-blocked",
      );
      expect(() => resolveConfinedPluginDir("///")).toThrow("invalid-plugin-slug");
    } finally {
      if (prev === undefined) delete process.env["MYSHELL_PLUGINS_DIR"];
      else process.env["MYSHELL_PLUGINS_DIR"] = prev;
    }
  });
});

describe("agent plugin runtime security guards", () => {
  it("rejects non-loopback hosts for health checks and invocations", async () => {
    const metadataRes = await executeDevicePluginOperation(
      "plugin.health",
      basePayload({ httpHost: "169.254.169.254", httpPort: 80 }),
    );
    expect(metadataRes.allowed).toBe(false);
    expect(metadataRes.reason).toContain("plugin-http-host-must-be-loopback");

    const externalRes = await executeDevicePluginOperation(
      "plugin.invoke",
      basePayload({
        httpHost: "8.8.8.8",
        httpPort: 443,
        toolName: "http_request",
        toolArguments: { method: "GET", path: "/" },
      }),
    );
    expect(externalRes.allowed).toBe(false);
    expect(externalRes.reason).toContain("plugin-http-host-must-be-loopback");
  });

  it("blocks git option injection via sourceRef and npm option injection via packageSpec", async () => {
    const gitRes = await executeDevicePluginOperation(
      "plugin.install",
      basePayload({
        sourceType: "github",
        sourceUrl: "https://github.com/0x4m4/hexstrike-ai.git",
        sourceRef: "--upload-pack=/tmp/evil",
      }),
    );
    expect(gitRes.allowed).toBe(false);
    expect(gitRes.reason).toContain("invalid-plugin-source-ref");

    const npmRes = await executeDevicePluginOperation(
      "plugin.install",
      basePayload({
        sourceType: "package",
        packageSpec: "--registry=https://evil.example",
      }),
    );
    expect(npmRes.allowed).toBe(false);
    expect(npmRes.reason).toContain("invalid-plugin-package-spec");
  });

  it("rejects unsupported HTTP methods on local-http invocations", async () => {
    const res = await executeDevicePluginOperation(
      "plugin.invoke",
      basePayload({
        toolName: "http_request",
        toolArguments: { method: "TRACE", path: "/" },
      }),
    );
    expect(res.allowed).toBe(false);
    expect(res.reason).toContain("invalid-http-method");
  });

  it("rejects non-HTTPS repository URLs on install", async () => {
    const res = await executeDevicePluginOperation(
      "plugin.install",
      basePayload({
        sourceType: "github",
        sourceUrl: "http://github.com/0x4m4/hexstrike-ai.git",
      }),
    );
    expect(res.allowed).toBe(false);
    expect(res.reason).toContain("plugin-repo-requires-https");
  });

  it("checks prerequisite binaries safely without shell execution", () => {
    const report = checkBinaryPrerequisites([
      "node",
      "definitely_nonexistent_myshell_bin_xyz",
      "../evil",
      "git;rm",
    ]);
    expect(report.allFound).toBe(false);
    expect(report.items.some((i) => i.name === "node" && i.found && Boolean(i.path))).toBe(true);
    expect(
      report.items.some((i) => i.name === "definitely_nonexistent_myshell_bin_xyz" && !i.found),
    ).toBe(true);
    expect(report.items.some((i) => i.name.includes("..") || i.name.includes(";"))).toBe(false);
  });
});
