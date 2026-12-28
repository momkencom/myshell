import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import http from "node:http";
import { db, users, devices, discoveredAssets, deviceTaskRuns } from "@myshell/database";
import { eq } from "drizzle-orm";
import { DiscoveryController } from "./discovery.controller.js";
import { buildClientSetupConfigs, buildPluginManifests, buildPluginZipBuffer } from "./openai-plugin-pack.js";
import { createMcpHttpHandler } from "./mcp-http.handler.js";
import { chromium } from "playwright";
import { MYSHELL_UI_RESOURCES } from "./mcp-apps-ui.js";
import type { MyShellStore } from "../store/myshell.store.js";

const TEST_UID = "user-discovery-test";
const TEST_DEVICE_ID = "dev-discovery-test";

let activeServer: http.Server | undefined;

afterEach(async () => {
  if (activeServer) {
    const srv = activeServer;
    activeServer = undefined;
    await new Promise<void>((resolve, reject) => srv.close((err) => (err ? reject(err) : resolve())));
  }
  await db.delete(discoveredAssets).where(eq(discoveredAssets.userUid, TEST_UID));
  await db.delete(deviceTaskRuns).where(eq(deviceTaskRuns.userUid, TEST_UID));
  await db.delete(devices).where(eq(devices.userUid, TEST_UID));
  await db.delete(users).where(eq(users.uid, TEST_UID));
});

async function seedOwnerAndDevice() {
  const now = new Date().toISOString();
  await db.insert(users).values({ uid: TEST_UID, email: "disc@example.com" }).onConflictDoNothing();
  await db
    .insert(devices)
    .values({
      id: TEST_DEVICE_ID,
      userUid: TEST_UID,
      name: "Discovery Box",
      hostname: "disc-box.local",
      platform: "linux",
      status: "online",
      agentVersion: "2.0.0",
      region: "local",
      lastHeartbeatAt: now,
      enrolledAt: now,
      activeSessionsCount: 0,
      policyMode: "balanced",
      shellEnabled: false,
      allowedPaths: [],
      blockedCommands: [],
      requireApprovalFor: ["write", "destructive", "privileged"],
      metricsJson: {
        cpuPercent: 10,
        memoryUsedMb: 512,
        memoryTotalMb: 2048,
        memoryPercent: 25,
        collectedAt: now,
      },
      trustLevel: 3,
    })
    .onConflictDoNothing();
}

describe("local discovery approval gate, task runs, plugin pack, and MCP Apps", () => {
  it("ingests agent discovery as pending, preserves review decisions across re-scans, and records task runs", async () => {
    await seedOwnerAndDevice();
    const audits: Array<Record<string, unknown>> = [];
    const store = {
      verifyAgentToken: async (tok: string) =>
        tok === "agent-tok" ? { userUid: TEST_UID, deviceId: TEST_DEVICE_ID } : undefined,
      appendAudit: async (_uid: string, entry: Record<string, unknown>) => {
        audits.push(entry);
      },
    } as unknown as MyShellStore;

    const controller = new DiscoveryController(store);

    const ingest1 = await controller.ingestFromAgent("Bearer agent-tok", {
      scannedAt: "2026-12-25T10:00:00.000Z",
      assets: [
        {
          assetKey: "mcp_http:claude:docs",
          kind: "mcp_http",
          name: "docs-mcp",
          transport: "streamable-http",
          endpointUrl: "https://docs.example.com/mcp",
          headerNames: ["Authorization"],
          sourceLabel: "Claude Code",
          sourcePath: "/home/dev/.claude.json",
        },
        {
          assetKey: "cli:git",
          kind: "cli",
          name: "git",
          command: "/usr/bin/git",
          version: "2.43.0",
          sourceLabel: "PATH",
          sourcePath: "/usr/bin/git",
        },
      ],
      taskRuns: [
        {
          id: "run-1",
          scheduleId: "disk-health-check",
          scheduleName: "Disk headroom check",
          kind: "disk",
          status: "ok",
          summary: "72% free on /",
          durationMs: 14,
          startedAt: "2026-12-25T10:00:00.000Z",
          finishedAt: "2026-12-25T10:00:00.014Z",
        },
      ],
    });

    expect(ingest1.ok).toBe(true);
    expect(ingest1.created).toBe(2);
    expect(ingest1.pendingCount).toBe(2);
    expect(ingest1.taskRunsRecorded).toBe(1);

    const listed1 = controller.listAssets(TEST_UID);
    expect(listed1.summary.pending).toBe(2);
    const docsAsset = listed1.assets.find((a) => a.name === "docs-mcp")!;
    expect(docsAsset.status).toBe("pending");
    expect(docsAsset.headerNames).toEqual(["Authorization"]);

    // Approve without auto-registering external URL in offline unit test
    const reviewed = await controller.reviewAsset(
      TEST_UID,
      { uid: TEST_UID, email: "disc@example.com", isAdmin: false },
      docsAsset.id,
      { status: "approved", registerInGateway: false },
    );
    expect(reviewed.asset.status).toBe("approved");
    expect(audits.length).toBe(1);

    // Re-scan must preserve existing approval decision
    const ingest2 = await controller.ingestFromAgent("Bearer agent-tok", {
      scannedAt: "2026-12-25T12:00:00.000Z",
      assets: [
        {
          assetKey: "mcp_http:claude:docs",
          kind: "mcp_http",
          name: "docs-mcp",
          transport: "streamable-http",
          endpointUrl: "https://docs.example.com/mcp",
          headerNames: ["Authorization"],
          sourceLabel: "Claude Code",
          sourcePath: "/home/dev/.claude.json",
        },
      ],
    });
    expect(ingest2.updated).toBe(1);
    const listed2 = controller.listAssets(TEST_UID);
    expect(listed2.assets.find((a) => a.name === "docs-mcp")?.status).toBe("approved");

    const runs = controller.listTaskRuns(TEST_UID, TEST_DEVICE_ID, "10");
    expect(runs.taskRuns.length).toBe(1);
    expect(runs.taskRuns[0]?.scheduleId).toBe("disk-health-check");
  });

  it("builds valid OpenAI/Codex plugin manifests, all 5 client configs, and a ZIP pack", () => {
    const origin = "https://shell.momken.com";
    const manifests = buildPluginManifests(origin);
    expect(manifests.mcpUrl).toBe("https://shell.momken.com/mcp");
    expect(manifests.codexPlugin.skills).toBe("./skills/");
    expect(manifests.codexPlugin.mcpServers).toBe("./.mcp.json");
    expect(manifests.aiPlugin.schema_version).toBe("v1");
    expect(manifests.aiPlugin.mcp.url).toBe("https://shell.momken.com/mcp");
    expect(manifests.skills.length).toBe(3);
    expect(manifests.widgets.length).toBe(3);

    const clients = buildClientSetupConfigs(origin);
    expect(clients.chatgpt.mcpUrl).toBe("https://shell.momken.com/mcp");
    expect(clients.codex.snippet).toContain("[mcp_servers.myshell]");
    expect(clients.claude.snippet).toContain("https://shell.momken.com/mcp");
    expect(clients.gemini.snippet).toContain("httpUrl");
    expect(clients.generic.snippet).toContain("streamable-http");

    const zip = buildPluginZipBuffer(origin);
    // Local file header signature: PK\x03\x04
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    const zipText = zip.toString("utf8");
    expect(zipText).toContain(".codex-plugin/plugin.json");
    expect(zipText).toContain(".well-known/ai-plugin.json");
    expect(zipText).toContain("clients/chatgpt-connector.json");
    expect(zipText).toContain("clients/codex-config.toml");
    expect(zipText).toContain("clients/claude-desktop.json");
    expect(zipText).toContain("clients/gemini-settings.json");
    expect(zipText).toContain("skills/myshell-discovery/SKILL.md");
    expect(zipText).toContain("widgets/device-fleet.html");
    expect(zipText).toContain("widgets/discovery-review.html");
    expect(zipText).toContain("widgets/health-checks.html");
    expect(zipText).toContain("https://shell.momken.com/mcp");
  });

  it("exposes tool annotations, UI resources, bundled prompts, and structuredContent via /mcp", async () => {
    await seedOwnerAndDevice();
    const { MCP_SUITE_SCOPES } = await import("@myshell/security");
    const store = {
      verifyMcpToken: async (tok: string) =>
        tok === "full-tok" ? { token: { scopes: [...MCP_SUITE_SCOPES] }, userUid: TEST_UID } : undefined,
      listDevices: async () => [
        {
          id: TEST_DEVICE_ID,
          name: "Discovery Box",
          platform: "linux",
          status: "online",
          hostname: "disc-box.local",
          agentVersion: "2.0.0",
          lastHeartbeatAt: "2026-12-25T10:00:00.000Z",
          enrolledAt: "2026-12-25T09:00:00.000Z",
          liveTunnelConnected: true,
        },
      ],
      getDevice: async () => undefined,
    } as unknown as MyShellStore;

    const app = express();
    app.use("/mcp", createMcpHttpHandler(store));
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    activeServer = server;
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("missing address");
    const endpoint = `http://127.0.0.1:${addr.port}/mcp`;

    const post = (body: unknown, proto = "2025-11-25") =>
      fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: "Bearer full-tok",
          Accept: "application/json, text/event-stream",
          "Content-Type": "application/json",
          "MCP-Protocol-Version": proto,
        },
        body: JSON.stringify(body),
      }).then((r) => r.json());

    const init = (await post({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1.0" } },
    })) as { result?: { serverInfo?: { version?: string }; capabilities?: Record<string, unknown> } };
    expect(init.result?.serverInfo?.version).toBe("0.3.0");
    expect(init.result?.capabilities).toHaveProperty("tools");
    expect(init.result?.capabilities).toHaveProperty("resources");
    expect(init.result?.capabilities).toHaveProperty("prompts");

    const toolsRes = (await post({ jsonrpc: "2.0", id: 2, method: "tools/list" })) as {
      result?: {
        tools?: Array<{
          name: string;
          annotations?: Record<string, unknown>;
          _meta?: Record<string, unknown>;
          outputSchema?: Record<string, unknown>;
        }>;
      };
    };
    const tools = toolsRes.result?.tools ?? [];
    for (const tool of tools) {
      expect(tool.annotations).toBeTruthy();
      expect(typeof tool.annotations?.title).toBe("string");
      expect(typeof tool.annotations?.readOnlyHint).toBe("boolean");
      expect(typeof tool.annotations?.destructiveHint).toBe("boolean");
      expect(typeof tool.annotations?.idempotentHint).toBe("boolean");
      expect(typeof tool.annotations?.openWorldHint).toBe("boolean");
    }

    const listDiscovered = tools.find((t) => t.name === "myshell.list_discovered_assets");
    expect(listDiscovered?.outputSchema).toBeTruthy();
    expect(listDiscovered?._meta?.["openai/outputTemplate"]).toBe("ui://myshell/discovery-review.html");
    expect((listDiscovered?._meta?.ui as { resourceUri?: string })?.resourceUri).toBe(
      "ui://myshell/discovery-review.html",
    );

    const resourcesList = (await post({ jsonrpc: "2.0", id: 3, method: "resources/list" })) as {
      result?: { resources?: Array<{ uri: string; mimeType: string }> };
    };
    expect(resourcesList.result?.resources?.length).toBe(3);

    const readWidget = (await post({
      jsonrpc: "2.0",
      id: 4,
      method: "resources/read",
      params: { uri: "ui://myshell/device-fleet.html" },
    })) as { result?: { contents?: Array<{ mimeType: string; text: string; _meta?: Record<string, unknown> }> } };
    expect(readWidget.result?.contents?.[0]?.text).toContain("window.openai");
    expect(readWidget.result?.contents?.[0]?.text).toContain("ui/notifications/tool-result");
    expect(readWidget.result?.contents?.[0]?.text).toContain("ui/initialize");
    expect(readWidget.result?.contents?.[0]?.text).toContain("initializeResult.hostCapabilities.serverTools");
    expect(readWidget.result?.contents?.[0]?.text).toContain('mcp-app-server-tools-unsupported');
    expect(readWidget.result?.contents?.[0]?.text).toContain('tools/call');
    expect(readWidget.result?.contents?.[0]?.text).toContain('id="refresh"');
    expect(readWidget.result?.contents?.[0]?.text).toContain("bindRefresh");
    expect(readWidget.result?.contents?.[0]?.text).toContain("normalizeToolOutput(payload)");
    expect(readWidget.result?.contents?.[0]?.text).toContain("deliver(d.params)");
    expect(readWidget.result?.contents?.[0]?.text).toContain('data.isError');
    expect(readWidget.result?.contents?.[0]?.text).toContain('Array.isArray(data.content)');
    expect(readWidget.result?.contents?.[0]?.text).toContain('JSON.parse(textBlock.text)');
    for (const uri of ["ui://myshell/discovery-review.html", "ui://myshell/health-checks.html"]) {
      const widget = (await post({
        jsonrpc: "2.0",
        id: uri.includes("discovery") ? 40 : 41,
        method: "resources/read",
        params: { uri },
      })) as { result?: { contents?: Array<{ text: string }> } };
      expect(widget.result?.contents?.[0]?.text).toContain("ui/initialize");
      expect(widget.result?.contents?.[0]?.text).toContain('tools/call');
      expect(widget.result?.contents?.[0]?.text).toContain('id="refresh"');
    }
    expect(readWidget.result?.contents?.[0]?._meta?.["openai/widgetCSP"]).toBeTruthy();

    const promptsList = (await post({ jsonrpc: "2.0", id: 5, method: "prompts/list" })) as {
      result?: { prompts?: Array<{ name: string }> };
    };
    expect(promptsList.result?.prompts?.some((p) => p.name === "myshell-discovery")).toBe(true);

    const promptGet = (await post({
      jsonrpc: "2.0",
      id: 6,
      method: "prompts/get",
      params: { name: "myshell-discovery" },
    })) as { result?: { messages?: Array<{ content?: { text?: string } }> } };
    expect(promptGet.result?.messages?.[0]?.content?.text).toContain("myshell.list_discovered_assets");

    const callDevices = (await post({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "myshell.list_devices", arguments: {} },
    })) as { result?: { structuredContent?: { devices?: Array<{ id: string }> } } };
    expect(callDevices.result?.structuredContent?.devices?.[0]?.id).toBe(TEST_DEVICE_ID);

    const callDiscovered = (await post({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: { name: "myshell.list_discovered_assets", arguments: {} },
    })) as { result?: { structuredContent?: { assets?: unknown[]; total?: number; pendingCount?: number } } };
    expect(callDiscovered.result?.structuredContent?.total).toBe(0);
    expect(callDiscovered.result?.structuredContent?.pendingCount).toBe(0);

    const callRuns = (await post({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: { name: "myshell.list_device_task_runs", arguments: {} },
    })) as { result?: { structuredContent?: { taskRuns?: unknown[] } } };
    expect(Array.isArray(callRuns.result?.structuredContent?.taskRuns)).toBe(true);
  });
});


describe("MCP Apps browser bridge", () => {
  let browser: import("playwright").Browser;

  beforeAll(async () => {
    browser = await chromium.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
      timeout: 15_000,
    });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
  });

  async function openWidget(uri: string) {
    const page = await browser.newPage();
    await page.setContent('<iframe id="widget" title="MCP widget"></iframe>');
    await page.evaluate(() => {
      (window as Window & { __hostMessages?: unknown[] }).__hostMessages = [];
      window.addEventListener("message", (event) => {
        const widget = document.getElementById("widget") as HTMLIFrameElement | null;
        if (event.source !== widget?.contentWindow) return;
        (window as Window & { __hostMessages?: unknown[] }).__hostMessages?.push(event.data);
      });
    });
    const resource = MYSHELL_UI_RESOURCES.find((item) => item.uri === uri);
    if (!resource) throw new Error(`missing MCP Apps resource: ${uri}`);
    const frame = page.frames().find((candidate) => candidate.parentFrame() === page.mainFrame());
    if (!frame) throw new Error("MCP widget iframe was not created");
    await frame.setContent(resource.html);
    await page.waitForFunction(() =>
      ((window as Window & { __hostMessages?: Array<{ method?: string; id?: number }> }).__hostMessages ?? [])
        .some((message) => message.method === "ui/initialize" && typeof message.id === "number"),
    );
    return { page, frame };
  }

  async function respondToInitialize(
    page: import("playwright").Page,
    hostCapabilities: Record<string, unknown>,
  ) {
    const requestId = await page.evaluate(() => {
      const messages = (window as Window & { __hostMessages?: Array<{ method?: string; id?: number }> }).__hostMessages ?? [];
      return messages.find((message) => message.method === "ui/initialize")?.id;
    });
    if (typeof requestId !== "number") throw new Error("ui/initialize request was not sent");
    await page.evaluate(({ id, capabilities }) => {
      const widget = document.getElementById("widget") as HTMLIFrameElement | null;
      if (!widget?.contentWindow) throw new Error("MCP widget iframe is unavailable");
      widget.contentWindow.postMessage({
        jsonrpc: "2.0", id, result: { hostCapabilities: capabilities },
      }, "*");
    }, { id: requestId, capabilities: hostCapabilities });
  }

  it("initializes with the host, ignores non-host messages, and refreshes rendered data", async () => {
    const { page, frame } = await openWidget("ui://myshell/device-fleet.html");
    try {
      const initializeId = await page.evaluate(() => {
        const messages = (window as Window & { __hostMessages?: Array<{ method?: string; id?: number }> }).__hostMessages ?? [];
        return messages.find((message) => message.method === "ui/initialize")?.id;
      });
      if (typeof initializeId !== "number") throw new Error("ui/initialize request was not sent");

      await frame.evaluate((id) => {
        window.dispatchEvent(new MessageEvent("message", {
          source: null,
          data: { jsonrpc: "2.0", id, result: { hostCapabilities: { serverTools: {} } } },
        }));
      }, initializeId);
      await frame.waitForTimeout(30);
      expect(await page.evaluate(() =>
        ((window as Window & { __hostMessages?: Array<{ method?: string }> }).__hostMessages ?? [])
          .some((message) => message.method === "ui/notifications/initialized"),
      )).toBe(false);

      await respondToInitialize(page, { serverTools: {} });
      await page.waitForFunction(() =>
        ((window as Window & { __hostMessages?: Array<{ method?: string }> }).__hostMessages ?? [])
          .some((message) => message.method === "ui/notifications/initialized"),
      );

      await frame.getByRole("button", { name: "Refresh" }).click();
      await page.waitForFunction(() =>
        ((window as Window & { __hostMessages?: Array<{ method?: string; id?: number }> }).__hostMessages ?? [])
          .some((message) => message.method === "tools/call" && typeof message.id === "number"),
      );
      const callId = await page.evaluate(() => {
        const messages = (window as Window & { __hostMessages?: Array<{ method?: string; id?: number }> }).__hostMessages ?? [];
        return messages.find((message) => message.method === "tools/call")?.id;
      });
      if (typeof callId !== "number") throw new Error("tools/call request was not sent");
      await page.evaluate((id) => {
        const widget = document.getElementById("widget") as HTMLIFrameElement | null;
        if (!widget?.contentWindow) throw new Error("MCP widget iframe is unavailable");
        widget.contentWindow.postMessage({
          jsonrpc: "2.0",
          id,
          result: { structuredContent: { devices: [{ id: "browser-test-device", name: "Browser Test Device", status: "online" }] } },
        }, "*");
      }, callId);
      await frame.getByText("Browser Test Device").waitFor({ state: "visible" });
      expect(await frame.getByRole("status").innerText()).toBe("Updated");
    } finally {
      await page.close();
    }
  }, 30_000);

  it("fails closed when the host does not advertise serverTools", async () => {
    const { page, frame } = await openWidget("ui://myshell/device-fleet.html");
    try {
      await respondToInitialize(page, {});
      await frame.getByRole("button", { name: "Refresh" }).click();
      await frame.waitForFunction(() => document.getElementById("refresh-status")?.textContent === "Refresh unavailable or failed");
      expect(await frame.getByRole("status").innerText()).toBe("Refresh unavailable or failed");
      expect(await page.evaluate(() =>
        ((window as Window & { __hostMessages?: Array<{ method?: string }> }).__hostMessages ?? [])
          .some((message) => message.method === "tools/call"),
      )).toBe(false);
    } finally {
      await page.close();
    }
  }, 30_000);
});
