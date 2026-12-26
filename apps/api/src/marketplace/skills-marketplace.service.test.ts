import { BadRequestException } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MyShellStore } from "../store/myshell.store.js";
import { SkillsMarketplaceService } from "./skills-marketplace.service.js";

function createMockStore(overrides?: Partial<MyShellStore>): MyShellStore {
  return {
    listDevices: vi.fn().mockResolvedValue([]),
    dispatchMcpToolCall: vi.fn().mockResolvedValue({ allowed: true, reason: "permitted", output: "{}" }),
    ...overrides,
  } as unknown as MyShellStore;
}

describe("SkillsMarketplaceService", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("fetches live catalog, sorts by installs, and serves subsequent calls from cache", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          total: 2,
          skills: [
            { source: "acme/skills", skillId: "alpha", name: "Alpha", installs: 10 },
            { source: "acme/skills", skillId: "beta", name: "Beta", installs: 50, isOfficial: true },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const service = new SkillsMarketplaceService(createMockStore());

    const first = await service.fetchCatalog({ sortBy: "installs" });
    expect(first.source).toBe("live");
    expect(first.items.map((item) => item.skillId)).toEqual(["beta", "alpha"]);

    const second = await service.fetchCatalog({ sortBy: "installs" });
    expect(second.source).toBe("cache");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("falls back to curated catalog when skills.sh is unreachable", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("network down"));
    const service = new SkillsMarketplaceService(createMockStore());

    const result = await service.fetchCatalog({});
    expect(result.source).toBe("fallback");
    expect(result.items.length).toBeGreaterThan(0);
  });

  it("encodes owner/repo audit URL per segment and returns unavailable audit status when feed fails", async () => {
    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      if (url.includes("/api/v1/skills/audit/")) {
        return new Response("upstream error", { status: 503 });
      }
      if (url.endsWith("/skills/docker/SKILL.md")) {
        return new Response("---\nname: docker\ndescription: Docker ops helper\n---\n\n# Docker\n", { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const service = new SkillsMarketplaceService(createMockStore());
    const detail = await service.getSkillDetail("https://github.com/modelcontextprotocol/servers.git", "docker");

    expect(requestedUrls).toContain("https://skills.sh/api/v1/skills/audit/modelcontextprotocol/servers/docker");
    expect(detail.description).toBe("Docker ops helper");
    expect(detail.audits).toEqual([
      {
        provider: "Gen Agent Trust Hub",
        slug: "docker",
        status: "unavailable",
        summary: "Security audit feed unavailable — review SKILL.md before deploying.",
        riskLevel: "unknown",
      },
    ]);
  });

  it("rejects invalid or traversal skill sources and IDs", async () => {
    const service = new SkillsMarketplaceService(createMockStore());
    await expect(service.getSkillDetail("../etc", "passwd")).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.getSkillDetail("owner/repo", "../../secret")).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.batchSkillAction("user-1", "user-1", {
        operation: "install",
        skillName: "demo",
        sourceUrl: "http://example.com/SKILL.md",
        deviceIds: ["dev-1"],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("aggregates fleet skills inventory from online tunnel-connected devices only", async () => {
    const dispatchMcpToolCall = vi.fn().mockResolvedValue({
      allowed: true,
      reason: "permitted",
      output: JSON.stringify({
        skills: [
          { name: "docker", description: "Docker ops", hasScripts: true, installMethod: "npx-skills" },
          { name: "nginx", description: "Nginx ops", hasScripts: false, installMethod: "native", updateAvailable: true },
        ],
      }),
    });
    const service = new SkillsMarketplaceService(
      createMockStore({
        listDevices: vi.fn().mockResolvedValue([
          { id: "dev-online", name: "Prod-1", status: "online", liveTunnelConnected: true },
          { id: "dev-offline", name: "Lab-2", status: "offline", liveTunnelConnected: false },
        ]),
        dispatchMcpToolCall,
      }),
    );

    const inventory = await service.getFleetSkillsInventory("user-1", true);
    expect(dispatchMcpToolCall).toHaveBeenCalledTimes(1);
    expect(dispatchMcpToolCall).toHaveBeenCalledWith(
      "user-1",
      expect.objectContaining({ deviceId: "dev-online", toolName: "skills.check", risk: "read" }),
    );
    expect(inventory.onlineDevicesCount).toBe(1);
    expect(inventory.totalUniqueSkills).toBe(2);
    expect(inventory.skills.find((s) => s.name === "nginx")?.installedDevices[0]?.updateAvailable).toBe(true);
  });

  it("reports succeeded, fallback-succeeded, offline, and failed batch deployment statuses accurately", async () => {
    const dispatchMcpToolCall = vi.fn().mockImplementation(async (_uid, input: { deviceId: string }) => {
      if (input.deviceId === "dev-cli") {
        return { allowed: true, reason: "permitted", output: JSON.stringify({ installed: true, methodUsed: "npx-skills" }) };
      }
      if (input.deviceId === "dev-fallback") {
        return { allowed: true, reason: "permitted", output: JSON.stringify({ installed: true, methodUsed: "native" }) };
      }
      return { allowed: false, reason: "policy-denied" };
    });
    const service = new SkillsMarketplaceService(
      createMockStore({
        listDevices: vi.fn().mockResolvedValue([
          { id: "dev-cli", name: "CLI-Node", status: "online", liveTunnelConnected: true },
          { id: "dev-fallback", name: "Fallback-Node", status: "online", liveTunnelConnected: true },
          { id: "dev-offline", name: "Offline-Node", status: "offline", liveTunnelConnected: false },
          { id: "dev-denied", name: "Denied-Node", status: "online", liveTunnelConnected: true },
        ]),
        dispatchMcpToolCall,
      }),
    );

    const batch = await service.batchSkillAction("user-1", "user-1", {
      operation: "install",
      skillName: "docker",
      source: "modelcontextprotocol/servers",
      deviceIds: ["dev-cli", "dev-fallback", "dev-offline", "dev-denied"],
    });

    const byId = new Map(batch.results.map((r) => [r.deviceId, r]));
    expect(byId.get("dev-cli")?.status).toBe("succeeded");
    expect(byId.get("dev-fallback")?.status).toBe("fallback-succeeded");
    expect(byId.get("dev-offline")?.status).toBe("offline");
    expect(byId.get("dev-denied")?.status).toBe("failed");
    expect(byId.get("dev-denied")?.error).toBe("policy-denied");
  });
});
