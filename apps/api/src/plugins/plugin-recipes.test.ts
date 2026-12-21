import { describe, expect, it } from "vitest";
import {
  buildPluginToolNamespace,
  getDevicePluginRecipe,
  isAllowedLoopbackHost,
  isValidEnvKey,
  isValidPluginAuthMode,
  isValidPluginSource,
  isValidPluginTransport,
  listDevicePluginRecipes,
  normalizePluginSlug,
  validateGitRepoUrl,
  validateHeaderName,
  validateHttpPort,
  validateInstallSteps,
  validatePluginRecipeInput,
  validateRelativeSubpath,
  validateStructuredArgs,
  validateStructuredCommand,
} from "./plugin-recipes.js";

describe("device plugin recipes", () => {
  it("exposes HexStrike-AI recipe with dual-http-mcp transport on port 8888 and preset tools", () => {
    const recipes = listDevicePluginRecipes();
    expect(recipes.length).toBeGreaterThanOrEqual(4);

    const hexstrike = getDevicePluginRecipe("hexstrike-ai");
    expect(hexstrike).toBeDefined();
    expect(hexstrike?.repoUrl).toBe("https://github.com/0x4m4/hexstrike-ai.git");
    expect(hexstrike?.transport).toBe("dual-http-mcp");
    expect(hexstrike?.httpHost).toBe("127.0.0.1");
    expect(hexstrike?.httpPort).toBe(8888);
    expect(hexstrike?.defaultRisk).toBe("privileged");
    expect(hexstrike?.installSteps.length).toBe(2);
    expect(hexstrike?.installSteps[0]?.command).toBe("python3");
    expect(hexstrike?.mcpArgs).toContain("http://127.0.0.1:8888");
    expect(hexstrike?.presetTools?.length).toBe(8);

    const health = hexstrike?.presetTools?.find((t) => t.toolName === "server_health");
    const nmap = hexstrike?.presetTools?.find((t) => t.toolName === "nmap_scan");
    expect(health?.risk).toBe("read");
    expect(nmap?.risk).toBe("privileged");
    expect(nmap?.inputSchema).toBeDefined();
  });

  it("returns defensive copies from listDevicePluginRecipes", () => {
    const first = listDevicePluginRecipes();
    first[0]?.prerequisites.push("mutated");
    const second = listDevicePluginRecipes();
    expect(second[0]?.prerequisites).not.toContain("mutated");
  });
});

describe("device plugin validation helpers", () => {
  it("normalizes slugs and builds collision-safe MCP tool namespaces", () => {
    expect(normalizePluginSlug(" HexStrike AI v2! ")).toBe("hexstrike-ai-v2");
    expect(normalizePluginSlug("   ")).toBe("plugin");
    expect(buildPluginToolNamespace("kali-lab", "hexstrike-ai", "nmap-scan")).toBe(
      "plugin_kali_lab_hexstrike_ai__nmap_scan",
    );
  });

  it("accepts only loopback hosts", () => {
    expect(isAllowedLoopbackHost("127.0.0.1")).toBe(true);
    expect(isAllowedLoopbackHost("localhost")).toBe(true);
    expect(isAllowedLoopbackHost("::1")).toBe(true);
    expect(isAllowedLoopbackHost("0.0.0.0")).toBe(false);
    expect(isAllowedLoopbackHost("169.254.169.254")).toBe(false);
    expect(isAllowedLoopbackHost("8.8.8.8")).toBe(false);
    expect(isAllowedLoopbackHost("example.com")).toBe(false);
  });

  it("validates enum guards", () => {
    expect(isValidPluginSource("recipe")).toBe(true);
    expect(isValidPluginSource("ssh")).toBe(false);
    expect(isValidPluginTransport("dual-http-mcp")).toBe(true);
    expect(isValidPluginTransport("telnet")).toBe(false);
    expect(isValidPluginAuthMode("custom-headers")).toBe(true);
    expect(isValidPluginAuthMode("kerberos")).toBe(false);
  });

  it("validates HTTP ports", () => {
    expect(validateHttpPort(undefined)).toBeUndefined();
    expect(validateHttpPort(8888)).toBe(8888);
    expect(() => validateHttpPort(0)).toThrow("invalid-plugin-port");
    expect(() => validateHttpPort(70000)).toThrow("invalid-plugin-port");
    expect(() => validateHttpPort(80.5)).toThrow("invalid-plugin-port");
  });

  it("requires HTTPS git URLs without embedded credentials", () => {
    expect(validateGitRepoUrl("https://github.com/0x4m4/hexstrike-ai.git")).toBe(
      "https://github.com/0x4m4/hexstrike-ai.git",
    );
    expect(() => validateGitRepoUrl("http://github.com/0x4m4/hexstrike-ai.git")).toThrow(
      "plugin-repo-requires-https",
    );
    expect(() => validateGitRepoUrl("file:///etc/passwd")).toThrow("plugin-repo-requires-https");
    expect(() => validateGitRepoUrl("https://user:pass@github.com/org/repo.git")).toThrow(
      "invalid-plugin-repo-url",
    );
  });

  it("blocks shell metacharacters in structured commands and control chars in args", () => {
    expect(validateStructuredCommand("python3")).toBe("python3");
    expect(validateStructuredCommand("./hexstrike-env/bin/python")).toBe(
      "./hexstrike-env/bin/python",
    );
    expect(() => validateStructuredCommand("python3; rm -rf /")).toThrow("invalid-plugin-command");
    expect(() => validateStructuredCommand("echo $(whoami)")).toThrow("invalid-plugin-command");
    expect(() => validateStructuredCommand("cmd | cat")).toThrow("invalid-plugin-command");

    expect(validateStructuredArgs(["--port", "8888"])).toEqual(["--port", "8888"]);
    expect(() => validateStructuredArgs(["ok", "bad\narg"])).toThrow("invalid-plugin-arg");
  });

  it("validates install steps, header names, relative subpaths, and env keys", () => {
    expect(
      validateInstallSteps([{ label: "Venv", command: "python3", args: ["-m", "venv", "env"] }]),
    ).toEqual([{ label: "Venv", command: "python3", args: ["-m", "venv", "env"] }]);
    expect(() => validateInstallSteps([{ label: "Bad", command: "sh && whoami" }])).toThrow(
      "invalid-plugin-command",
    );

    expect(validateHeaderName("X-Api-Key")).toBe("X-Api-Key");
    expect(() => validateHeaderName("Host")).toThrow("forbidden-header-name");
    expect(() => validateHeaderName("Transfer-Encoding")).toThrow("forbidden-header-name");

    expect(validateRelativeSubpath("/health")).toBe("/health");
    expect(() => validateRelativeSubpath("../secret")).toThrow("invalid-plugin-path");
    expect(() => validateRelativeSubpath("health")).toThrow("invalid-plugin-path");

    expect(isValidEnvKey("HEXSTRIKE_API_KEY")).toBe(true);
    expect(isValidEnvKey("1INVALID")).toBe(false);
    expect(isValidEnvKey("BAD-KEY")).toBe(false);
  });

  it("validates admin-managed plugin recipe inputs strictly", () => {
    const valid = validatePluginRecipeInput({
      id: "My Security Tool!",
      name: "My Security Tool",
      descriptionEn: "Runs a local MCP server.",
      repoUrl: "https://github.com/example/tool.git",
      transport: "dual-http-mcp",
      httpHost: "127.0.0.1",
      httpPort: 9001,
      prerequisites: ["git", "python3", "../bad"],
      suggestedEnvKeys: ["API_KEY", "bad-key"],
      docsUrl: "https://github.com/example/tool",
    });
    expect(valid.id).toBe("my-security-tool");
    expect(valid.prerequisites).toEqual(["git", "python3"]);
    expect(valid.suggestedEnvKeys).toEqual(["API_KEY"]);

    expect(() =>
      validatePluginRecipeInput({
        id: "bad-host",
        name: "Bad",
        descriptionEn: "Bad host",
        httpHost: "169.254.169.254",
      }),
    ).toThrow("plugin-http-host-must-be-loopback");

    expect(() =>
      validatePluginRecipeInput({
        id: "bad-repo",
        name: "Bad",
        descriptionEn: "Bad repo",
        repoUrl: "http://github.com/org/repo.git",
      }),
    ).toThrow("plugin-repo-requires-https");

    expect(() =>
      validatePluginRecipeInput({
        id: "bad-docs",
        name: "Bad",
        descriptionEn: "Bad docs",
        docsUrl: "javascript:alert(1)",
      }),
    ).toThrow("invalid-recipe-docs-url");
  });
});
