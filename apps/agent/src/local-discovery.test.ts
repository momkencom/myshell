import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { discoverLocalServicesAndMcp, parseMcpConfigJson } from "./local-discovery.js";

describe("local MCP & service auto-discovery", () => {
  it("parses Claude-style mcpServers stdio entries and strips secret env values", () => {
    const raw = JSON.stringify({
      mcpServers: {
        filesystem: {
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
          env: {
            GITHUB_TOKEN: "ghp_super_secret_should_never_leak_123456",
            LOG_LEVEL: "info",
          },
        },
        "hexstrike-local": {
          command: "python3",
          args: ["hexstrike_mcp.py", "--server", "http://127.0.0.1:8888"],
        },
      },
    });

    const res = parseMcpConfigJson(raw, "Claude Desktop", "/home/u/.config/Claude/claude_desktop_config.json");
    expect(res.warning).toBeUndefined();
    expect(res.servers).toHaveLength(2);

    const fsSrv = res.servers.find((s) => s.slug === "filesystem");
    expect(fsSrv?.transport).toBe("stdio-mcp");
    expect(fsSrv?.suggestedEnvKeys).toEqual(["GITHUB_TOKEN", "LOG_LEVEL"]);
    expect(JSON.stringify(res)).not.toContain("ghp_super_secret_should_never_leak_123456");

    const hexSrv = res.servers.find((s) => s.slug === "hexstrike-local");
    expect(hexSrv?.matchedRecipeId).toBe("hexstrike-ai");
  });

  it("parses VS Code servers loopback HTTP URLs, detects bearer auth, and blocks external hosts", () => {
    const raw = JSON.stringify({
      servers: {
        "local-rag": {
          url: "http://127.0.0.1:8765/mcp",
          headers: {
            Authorization: "Bearer super-secret-bearer-token-999",
            "X-Tenant-Id": "secret-tenant-xyz",
          },
        },
        "external-remote": {
          url: "https://evil.example.com/mcp",
        },
      },
    });

    const res = parseMcpConfigJson(raw, "VS Code", "/home/u/.config/Code/User/mcp.json");
    expect(res.servers).toHaveLength(1);
    const localRag = res.servers[0]!;
    expect(localRag.transport).toBe("http-mcp");
    expect(localRag.httpHost).toBe("127.0.0.1");
    expect(localRag.httpPort).toBe(8765);
    expect(localRag.mcpEndpointPath).toBe("/mcp");
    expect(localRag.detectedAuthMode).toBe("bearer");
    expect(localRag.headerNames).toEqual(["Authorization", "X-Tenant-Id"]);
    expect(JSON.stringify(res)).not.toContain("super-secret-bearer-token-999");
    expect(JSON.stringify(res)).not.toContain("secret-tenant-xyz");
  });

  it("returns a safe warning on invalid JSON configs", () => {
    const res = parseMcpConfigJson("{not-json", "Cursor", "/home/u/.cursor/mcp.json");
    expect(res.servers).toEqual([]);
    expect(res.warning).toContain("Cursor");
  });

  it("discovers entries from temp config candidates and deduplicates results", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-discover-"));
    try {
      const cfgA = path.join(dir, "claude.json");
      const cfgB = path.join(dir, "cursor.json");
      const entry = JSON.stringify({
        mcpServers: {
          "hexstrike-ai": {
            url: "http://127.0.0.1:8888/mcp",
          },
        },
      });
      fs.writeFileSync(cfgA, entry, "utf8");
      fs.writeFileSync(cfgB, entry, "utf8");

      const report = await discoverLocalServicesAndMcp({
        skipPortProbes: true,
        configCandidates: [
          { label: "Claude", path: cfgA },
          { label: "Cursor", path: cfgB },
          { label: "Missing", path: path.join(dir, "missing.json") },
        ],
      });

      expect(report.discovered).toHaveLength(1);
      expect(report.discovered[0]?.matchedRecipeId).toBe("hexstrike-ai");
      expect(report.configSourcesChecked).toHaveLength(3);
      expect(report.configSourcesChecked[2]?.exists).toBe(false);
      expect(report.runtimes.length).toBeGreaterThan(5);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
