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
        skipLocalInstallScan: true,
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

  it("extracts localPath, mcpCommand, mcpArgs, and loopback port from HexStrike-AI stdio JSON", () => {
    const raw = JSON.stringify({
      mcpServers: {
        "hexstrike-ai": {
          command: "/opt/HexStrike-AI/hexstrike-env/bin/python",
          args: [
            "/opt/HexStrike-AI/hexstrike_mcp.py",
            "--server",
            "http://127.0.0.1:8888",
          ],
        },
      },
    });

    const res = parseMcpConfigJson(raw, "Imported JSON", "pasted-mcp-config.json");
    expect(res.warning).toBeUndefined();
    expect(res.servers).toHaveLength(1);

    const hex = res.servers[0]!;
    expect(hex.slug).toBe("hexstrike-ai");
    expect(hex.matchedRecipeId).toBe("hexstrike-ai");
    expect(hex.transport).toBe("dual-http-mcp");
    expect(hex.localPath).toBe("/opt/HexStrike-AI");
    expect(hex.command).toBe("/opt/HexStrike-AI/hexstrike-env/bin/python");
    expect(hex.args).toEqual([
      "/opt/HexStrike-AI/hexstrike_mcp.py",
      "--server",
      "http://127.0.0.1:8888",
    ]);
    expect(hex.mcpCommand).toBe("/opt/HexStrike-AI/hexstrike-env/bin/python");
    expect(hex.mcpArgs).toEqual([
      "/opt/HexStrike-AI/hexstrike_mcp.py",
      "--server",
      "http://127.0.0.1:8888",
    ]);
    expect(hex.httpHost).toBe("127.0.0.1");
    expect(hex.httpPort).toBe(8888);
    expect(hex.healthPath).toBe("/health");
  });

  it("parses --server= equals syntax and ignores external non-loopback hosts", () => {
    const raw = JSON.stringify({
      mcpServers: {
        "local-bridge": {
          command: "/opt/my-tool/venv/bin/python",
          args: ["/opt/my-tool/bridge.py", "--server=http://localhost:9090/mcp"],
        },
        "remote-bridge": {
          command: "python3",
          args: ["bridge.py", "--server=https://evil.example.com:8888"],
        },
      },
    });

    const res = parseMcpConfigJson(raw, "Local", "/tmp/mcp.json");
    const local = res.servers.find((s) => s.slug === "local-bridge");
    expect(local?.transport).toBe("dual-http-mcp");
    expect(local?.localPath).toBe("/opt/my-tool");
    expect(local?.httpHost).toBe("localhost");
    expect(local?.httpPort).toBe(9090);
    expect(local?.mcpEndpointPath).toBe("/mcp");

    const remote = res.servers.find((s) => s.slug === "remote-bridge");
    expect(remote?.transport).toBe("stdio-mcp");
    expect(remote?.httpPort).toBeUndefined();
  });

  it("scans known local install directories and refines HexStrike server + mcp commands", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-hexstrike-"));
    try {
      const installDir = path.join(dir, "HexStrike-AI");
      const venvBin = path.join(installDir, "hexstrike-env", "bin");
      fs.mkdirSync(venvBin, { recursive: true });
      const pythonBin = path.join(venvBin, "python");
      const serverPy = path.join(installDir, "hexstrike_server.py");
      const mcpPy = path.join(installDir, "hexstrike_mcp.py");
      fs.writeFileSync(pythonBin, "#!/bin/sh\n", { mode: 0o755 });
      fs.writeFileSync(serverPy, "print('server')\n", "utf8");
      fs.writeFileSync(mcpPy, "print('mcp')\n", "utf8");

      const cfgPath = path.join(dir, "mcp.json");
      fs.writeFileSync(
        cfgPath,
        JSON.stringify({
          mcpServers: {
            "hexstrike-ai": {
              command: pythonBin,
              args: [mcpPy, "--server", "http://127.0.0.1:8888"],
            },
          },
        }),
        "utf8",
      );

      const report = await discoverLocalServicesAndMcp({
        skipPortProbes: true,
        configCandidates: [{ label: "Local MCP", path: cfgPath }],
        localInstallDirs: [installDir],
      });

      expect(report.discovered).toHaveLength(1);
      const item = report.discovered[0]!;
      expect(item.localPath).toBe(installDir);
      expect(item.transport).toBe("dual-http-mcp");
      expect(item.command).toBe(pythonBin);
      expect(item.args).toEqual([serverPy, "--port", "8888"]);
      expect(item.mcpCommand).toBe(pythonBin);
      expect(item.mcpArgs).toEqual([mcpPy, "--server", "http://127.0.0.1:8888"]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("merges running loopback probe status with local mcpServers config details", async () => {
    const http = await import("node:http");
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", service: "hexstrike-ai" }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-merge-"));

    try {
      const cfgPath = path.join(dir, "mcp.json");
      fs.writeFileSync(
        cfgPath,
        JSON.stringify({
          mcpServers: {
            "hexstrike-ai": {
              command: "/opt/HexStrike-AI/hexstrike-env/bin/python",
              args: [
                "/opt/HexStrike-AI/hexstrike_mcp.py",
                "--server",
                `http://127.0.0.1:${port}`,
              ],
            },
          },
        }),
        "utf8",
      );

      const report = await discoverLocalServicesAndMcp({
        skipLocalInstallScan: true,
        configCandidates: [{ label: "Local MCP", path: cfgPath }],
        probeTargets: [
          {
            port,
            label: "HexStrike-AI",
            slug: "hexstrike-ai",
            paths: ["/health"],
            matchedRecipeId: "hexstrike-ai",
            defaultTransport: "dual-http-mcp",
            healthPath: "/health",
          },
        ],
      });

      expect(report.discovered).toHaveLength(1);
      const merged = report.discovered[0]!;
      expect(merged.statusHint).toBe("running");
      expect(merged.source).toBe("mcp-config");
      expect(merged.localPath).toBe("/opt/HexStrike-AI");
      expect(merged.command).toBe("/opt/HexStrike-AI/hexstrike-env/bin/python");
      expect(merged.mcpCommand).toBe("/opt/HexStrike-AI/hexstrike-env/bin/python");
      expect(merged.mcpArgs).toEqual([
        "/opt/HexStrike-AI/hexstrike_mcp.py",
        "--server",
        `http://127.0.0.1:${port}`,
      ]);
      expect(merged.httpPort).toBe(port);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
