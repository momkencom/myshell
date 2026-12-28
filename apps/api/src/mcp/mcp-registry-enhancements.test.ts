import { describe, expect, it } from "vitest";
import {
  buildMcpJsonExport,
  McpRateLimitError,
  parseMcpJsonConfig,
  parseRetryAfterSeconds,
} from "./mcp-registry.service.js";
import {
  deleteMcpServer,
  getMcpServer,
  getMcpServerHealthSummary,
  recordMcpHealthCheck,
  registerMcpServer,
  updateMcpServer,
  validateMcpHeaderName,
  db,
  users,
} from "@myshell/database";

describe("MCP registry enhancements", () => {
  it("parses Cursor/Claude mcp.json safely and strips inline secrets warnings", () => {
    const raw = JSON.stringify({
      mcpServers: {
        github: {
          url: "https://api.githubcopilot.com/mcp/",
          headers: { Authorization: "Bearer super-secret-token-12345" },
        },
        ssrfBlocked: {
          url: "http://169.254.169.254/latest/meta-data/",
        },
        queryBlocked: {
          url: "https://mcp.example.com/mcp?apiKey=123",
        },
        localStdio: {
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-everything"],
        },
      },
    });

    const userCandidates = parseMcpJsonConfig(raw, [{ id: "srv-1", name: "github" }], false);
    const github = userCandidates.find((c) => c.name === "github")!;
    expect(github.valid).toBe(true);
    expect(github.conflict).toBe("exists");
    expect(github.hasInlineSecrets).toBe(true);

    expect(userCandidates.find((c) => c.name === "ssrfBlocked")?.valid).toBe(false);
    expect(userCandidates.find((c) => c.name === "queryBlocked")?.valid).toBe(false);
    expect(userCandidates.find((c) => c.name === "localStdio")?.valid).toBe(false);
    expect(userCandidates.find((c) => c.name === "localStdio")?.error).toBe("admin-required-for-stdio-mcp");
  });

  it("blocks forbidden and malformed HTTP headers", () => {
    expect(validateMcpHeaderName("X-Api-Key")).toBe("X-Api-Key");
    expect(() => validateMcpHeaderName("Host")).toThrow(/forbidden-mcp-header-name/);
    expect(() => validateMcpHeaderName("MCP-Session-Id")).toThrow(/forbidden-mcp-header-name/);
    expect(() => validateMcpHeaderName("Bad\r\nHeader")).toThrow(/invalid-mcp-header-name/);
  });

  it("exports safe mcp.json without leaking plaintext credentials", () => {
    const exported = buildMcpJsonExport([
      {
        id: "srv-1",
        name: "docs-mcp",
        transport: "streamable-http",
        endpoint: "https://docs.example.com/mcp",
        stdioCommand: null,
        stdioArgs: null,
        stdioCwd: null,
        connectorId: null,
        deviceId: null,
        protocolVersion: "2025-11-25",
        authMode: "mixed",
        hasCredentialRef: true,
        credentialRefPath: "vault:/prod/docs-token",
        oauthAccountId: null,
        oauthAccountLabel: null,
        headerNames: ["X-Custom-Tenant"],
        headers: [{ name: "X-Custom-Tenant", masked: "••••", configured: true }],
        pingIntervalMinutes: 5,
        alertThresholdMs: 500,
        lastLatencyMs: 120,
        consecutiveFailures: 0,
        latencyHistory: [120],
        discoveredToolsCount: 2,
        enabledToolsCount: 1,
        status: "ready",
        enabled: true,
        lastHealthAt: new Date().toISOString(),
        lastDiscoveredAt: new Date().toISOString(),
        disabledAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]);
    const entry = exported.mcpServers["docs-mcp"]!;
    expect(entry.url).toBe("https://docs.example.com/mcp");
    expect((entry.headers as Record<string, string>).Authorization).toBe("${vault:/prod/docs-token}");
    expect((entry.headers as Record<string, string>)["X-Custom-Tenant"]).toBe("${X_CUSTOM_TENANT}");
  });

  it("persists server edits, health checks, stats, and permanent deletion in SQLite", () => {
    const uid = `mcp-test-${Date.now()}`;
    db.insert(users).values({ uid, email: `${uid}@example.com` }).onConflictDoNothing().run();

    const created = registerMcpServer({
      userUid: uid,
      name: "health-test-srv",
      transport: "streamable-http",
      endpoint: "https://mcp.example.test/mcp",
      pingIntervalMinutes: 5,
      alertThresholdMs: 400,
    });
    expect(created).toBeDefined();
    expect(created?.pingIntervalMinutes).toBe(5);
    expect(created?.alertThresholdMs).toBe(400);

    const updated = updateMcpServer({
      userUid: uid,
      serverId: created!.id,
      name: "health-test-renamed",
      pingIntervalMinutes: 15,
      alertThresholdMs: 800,
    });
    expect(updated?.name).toBe("health-test-renamed");
    expect(updated?.pingIntervalMinutes).toBe(15);

    recordMcpHealthCheck({
      userUid: uid,
      serverId: created!.id,
      status: "ok",
      latencyMs: 100,
      protocolVersion: "2025-11-25",
      source: "manual",
    });
    recordMcpHealthCheck({
      userUid: uid,
      serverId: created!.id,
      status: "ok",
      latencyMs: 200,
      protocolVersion: "2025-11-25",
      source: "scheduled",
    });

    const summary = getMcpServerHealthSummary(uid, created!.id);
    expect(summary?.totalChecks).toBe(2);
    expect(summary?.uptimePercent).toBe(100);
    expect(summary?.avgLatencyMs).toBe(150);

    expect(deleteMcpServer(uid, created!.id)).toBe(true);
    expect(getMcpServer(uid, created!.id)).toBeNull();
  });

  it("parses Retry-After seconds and builds structured McpRateLimitError", () => {
    expect(parseRetryAfterSeconds("42")).toBe(42);
    expect(parseRetryAfterSeconds("0")).toBe(1);
    expect(parseRetryAfterSeconds(null, 20)).toBe(20);
    const future = new Date(Date.now() + 12_000).toUTCString();
    const parsedDate = parseRetryAfterSeconds(future);
    expect(parsedDate).toBeGreaterThanOrEqual(1);
    expect(parsedDate).toBeLessThanOrEqual(15);

    const err = new McpRateLimitError(18);
    expect(err.code).toBe("RATE_LIMITED");
    expect(err.retryAfterSeconds).toBe(18);
    expect(err.message).toContain("RATE_LIMITED");
  });
});


describe("remote MCP tool discovery normalization", () => {
  it("skips malformed tool entries and keeps valid tools discoverable", async () => {
    const { normalizeRemoteMcpToolDefinitions } = await import("./mcp-tool-discovery.js");
    const result = normalizeRemoteMcpToolDefinitions([
      null,
      { name: "bad schema", inputSchema: {} },
      { name: "missing-schema" },
      { name: "valid.search", description: "Search docs", inputSchema: { type: "object", properties: {} } },
      { name: "valid.search", inputSchema: { type: "object" } },
      { name: "also-valid", inputSchema: {} },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.tools.map((tool) => tool.name)).toEqual(["valid.search", "also-valid"]);
    expect(result.skippedCount).toBe(4);
  });

  it("rejects non-array responses and enforces the provider tool-count limit", async () => {
    const { normalizeRemoteMcpToolDefinitions } = await import("./mcp-tool-discovery.js");
    expect(normalizeRemoteMcpToolDefinitions({ tools: [] }).ok).toBe(false);
    expect(normalizeRemoteMcpToolDefinitions([{}, {}], 1)).toMatchObject({
      ok: false,
      error: "mcp-tool-count-limit-exceeded",
    });
  });

  it("bounds provider-controlled names, descriptions, and schemas", async () => {
    const { normalizeRemoteMcpToolDefinitions } = await import("./mcp-tool-discovery.js");
    const result = normalizeRemoteMcpToolDefinitions([{
      name: "bounded",
      description: "x".repeat(3_000),
      inputSchema: { type: "object", description: "x".repeat(20_000) },
    }]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.tools[0]?.description).toHaveLength(2_000);
    expect(result.tools[0]?.inputSchema).toEqual({});
    expect(result.skippedCount).toBe(0);
  });
});
