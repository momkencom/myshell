import { BadRequestException } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type WebSocket from "ws";

const directory = mkdtempSync(join(tmpdir(), "myshell-skill-deploy-"));
const databasePath = join(directory, "skill-deploy.sqlite");
process.env["SQLITE_PATH"] = databasePath;

const dbPkg = await import("@myshell/database");
const adminUsers = await import("../admin/admin-users.js");
const { MyShellStore } = await import("../store/myshell.store.js");
const { SkillsMarketplaceService } = await import("./skills-marketplace.service.js");
const { MarketplaceController } = await import("./marketplace.controller.js");
const { AdminMarketplaceController } = await import("../admin/admin-marketplace.controller.js");

type CapturedPayload = {
  toolName: string;
  toolGroup: string;
  risk: string;
  query?: string;
  url?: string;
  content?: string;
  approvalGranted?: boolean;
  approvalToken?: string;
  source?: string;
};

type CapturedEnvelope = {
  requestId: string;
  deviceId: string;
  expiresAt: string;
  payload: CapturedPayload;
};

function createLiveAgentMock(
  store: InstanceType<typeof MyShellStore>,
  deviceId: string,
  handler: (payload: CapturedPayload) => {
    allowed: boolean;
    reason: string;
    output?: string;
    redactedCount?: number;
  },
) {
  const captured: CapturedPayload[] = [];
  const socket = {
    readyState: 1,
    send: vi.fn((raw: string, callback?: (error?: Error) => void) => {
      callback?.();
      const parsed = JSON.parse(raw) as { type: string; envelope?: CapturedEnvelope };
      if (parsed.type === "execute" && parsed.envelope) {
        captured.push(parsed.envelope.payload);
        const reply = handler(parsed.envelope.payload);
        const reqId = parsed.envelope.requestId;
        queueMicrotask(() => {
          store.relay.handleAgentResponse(deviceId, {
            requestId: reqId,
            allowed: reply.allowed,
            reason: reply.reason,
            ...(reply.output !== undefined ? { output: reply.output } : {}),
            redactedCount: reply.redactedCount ?? 0,
          });
        });
      }
    }),
    close: vi.fn(),
    terminate: vi.fn(),
  } as unknown as WebSocket;

  return { socket, captured };
}

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe("marketplace skill deploy end-to-end through relay to device", () => {
  it("deploys, updates, checks, removes skills and enforces isolation & admin fleet testing", async () => {
    const member = await adminUsers.createManagedUser({
      actorUid: "bootstrap",
      email: "deploy-member@example.test",
      password: "MemberPassword!2026",
      role: "member",
    });
    const otherMember = await adminUsers.createManagedUser({
      actorUid: "bootstrap",
      email: "deploy-other@example.test",
      password: "OtherPassword!2026",
      role: "member",
    });
    const admin = await adminUsers.createManagedUser({
      actorUid: "bootstrap",
      email: "deploy-admin@example.test",
      password: "AdminPassword!2026",
      role: "admin",
    });

    const nowIso = new Date().toISOString();
    const liveDeviceId = "dev-skill-live-1";
    const offlineDeviceId = "dev-skill-offline-2";
    const otherDeviceId = "dev-skill-other-3";

    for (const dev of [
      {
        id: liveDeviceId,
        userUid: member.uid,
        name: "Live Edge Node",
        hostname: "edge-live.local",
        status: "online" as const,
      },
      {
        id: offlineDeviceId,
        userUid: member.uid,
        name: "Offline Backup Node",
        hostname: "backup-offline.local",
        status: "offline" as const,
      },
      {
        id: otherDeviceId,
        userUid: otherMember.uid,
        name: "Isolated Tenant Node",
        hostname: "other-tenant.local",
        status: "online" as const,
      },
    ]) {
      dbPkg.db
        .insert(dbPkg.devices)
        .values({
          id: dev.id,
          userUid: dev.userUid,
          name: dev.name,
          hostname: dev.hostname,
          platform: "linux",
          status: dev.status,
          agentVersion: "1.2.0",
          region: "eu-west",
          lastHeartbeatAt: nowIso,
          enrolledAt: nowIso,
          policyMode: "restricted",
          shellEnabled: true,
          allowedPaths: ["/srv", "/home"],
          blockedCommands: [],
          requireApprovalFor: ["destructive"],
        })
        .run();

      dbPkg.db
        .insert(dbPkg.deviceCredentials)
        .values({
          deviceId: dev.id,
          userUid: dev.userUid,
          tokenHash: `hash-${dev.id}`,
          createdAt: nowIso,
        })
        .run();
    }

    const store = new MyShellStore();
    const skillsService = new SkillsMarketplaceService(store);
    const marketplaceController = new MarketplaceController(skillsService);
    const adminMarketplaceController = new AdminMarketplaceController(skillsService, store);

    let nextMethodUsed: "npx-skills" | "native" = "npx-skills";
    const liveMock = createLiveAgentMock(store, liveDeviceId, (payload) => {
      if (payload.toolName === "skills.install") {
        return {
          allowed: true,
          reason: "policy-permitted",
          output: JSON.stringify({
            installed: true,
            skillName: payload.query,
            methodUsed: nextMethodUsed,
            installPath: `/home/agent/.agents/skills/${payload.query}`,
          }),
        };
      }
      if (payload.toolName === "skills.check") {
        return {
          allowed: true,
          reason: "policy-permitted",
          output: JSON.stringify({
            checked: true,
            skillName: payload.query || null,
            upToDate: true,
          }),
        };
      }
      if (payload.toolName === "skills.update") {
        return {
          allowed: true,
          reason: "policy-permitted",
          output: JSON.stringify({
            updated: true,
            skillName: payload.query,
            methodUsed: "npx-skills",
          }),
        };
      }
      if (payload.toolName === "skills.uninstall") {
        return {
          allowed: true,
          reason: "policy-permitted",
          output: JSON.stringify({
            removed: true,
            skillName: payload.query,
          }),
        };
      }
      return { allowed: false, reason: "unexpected-tool" };
    });

    store.relay.registerAgentSocket(liveDeviceId, member.uid, liveMock.socket);

    // 1. User Marketplace install deploy to live device
    const installRes = await marketplaceController.batchDeploySkill(member.uid, {
      operation: "install",
      skillName: "docker",
      source: "modelcontextprotocol/servers",
      sourceUrl: "https://raw.githubusercontent.com/modelcontextprotocol/servers/HEAD/skills/docker/SKILL.md",
      description: "Docker container operations",
      content: "---\nname: docker\n---\n# Docker\n",
      deviceIds: [liveDeviceId],
      overwrite: true,
      useCli: true,
    });

    expect(installRes.operation).toBe("install");
    expect(installRes.skillName).toBe("docker");
    expect(installRes.results).toHaveLength(1);
    expect(installRes.results[0]).toMatchObject({
      deviceId: liveDeviceId,
      deviceName: "Live Edge Node",
      ok: true,
      status: "succeeded",
      methodUsed: "npx-skills",
      output: {
        installed: true,
        skillName: "docker",
        methodUsed: "npx-skills",
        installPath: "/home/agent/.agents/skills/docker",
      },
    });

    const installPayload = liveMock.captured[0]!;
    expect(installPayload.toolName).toBe("skills.install");
    expect(installPayload.toolGroup).toBe("files");
    expect(installPayload.risk).toBe("write");
    expect(installPayload.query).toBe("docker");
    expect(installPayload.url).toBe(
      "https://raw.githubusercontent.com/modelcontextprotocol/servers/HEAD/skills/docker/SKILL.md",
    );
    expect(installPayload.approvalToken).toBeTruthy();
    expect(JSON.parse(installPayload.content!)).toMatchObject({
      name: "docker",
      source: "modelcontextprotocol/servers",
      overwrite: true,
      useCli: true,
    });

    // 2. Native fallback deployment when CLI falls back on agent
    nextMethodUsed = "native";
    const fallbackRes = await marketplaceController.batchDeploySkill(member.uid, {
      operation: "install",
      skillName: "docker",
      source: "modelcontextprotocol/servers",
      deviceIds: [liveDeviceId],
      useCli: true,
    });
    expect(fallbackRes.results[0]).toMatchObject({
      ok: true,
      status: "fallback-succeeded",
      methodUsed: "native",
    });

    // 3. Lifecycle checks: check -> update -> remove
    const checkRes = await marketplaceController.batchDeploySkill(member.uid, {
      operation: "check",
      skillName: "docker",
      deviceIds: [liveDeviceId],
    });
    expect(checkRes.results[0]?.ok).toBe(true);
    expect(liveMock.captured.at(-1)?.toolName).toBe("skills.check");
    expect(liveMock.captured.at(-1)?.risk).toBe("read");

    const updateRes = await marketplaceController.batchDeploySkill(member.uid, {
      operation: "update",
      skillName: "docker",
      deviceIds: [liveDeviceId],
    });
    expect(updateRes.results[0]?.ok).toBe(true);
    expect(liveMock.captured.at(-1)?.toolName).toBe("skills.update");
    expect(liveMock.captured.at(-1)?.risk).toBe("write");

    const removeRes = await marketplaceController.batchDeploySkill(member.uid, {
      operation: "remove",
      skillName: "docker",
      deviceIds: [liveDeviceId],
    });
    expect(removeRes.results[0]?.ok).toBe(true);
    expect(liveMock.captured.at(-1)?.toolName).toBe("skills.uninstall");
    expect(liveMock.captured.at(-1)?.risk).toBe("destructive");

    // 4. Offline device & cross-tenant device isolation & insecure sourceUrl guardrails
    const mixedUserRes = await marketplaceController.batchDeploySkill(member.uid, {
      operation: "install",
      skillName: "docker",
      deviceIds: [offlineDeviceId, otherDeviceId],
    });
    expect(mixedUserRes.results).toEqual([
      expect.objectContaining({
        deviceId: offlineDeviceId,
        ok: false,
        status: "offline",
        error: "device-tunnel-offline",
      }),
      expect.objectContaining({
        deviceId: otherDeviceId,
        ok: false,
        status: "failed",
        error: "device-not-found",
      }),
    ]);

    await expect(
      marketplaceController.batchDeploySkill(member.uid, {
        operation: "install",
        skillName: "docker",
        sourceUrl: "http://insecure.example.com/SKILL.md",
        deviceIds: [liveDeviceId],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    // 5. Admin Marketplace overview & fleet test-deploy endpoint
    const overview = adminMarketplaceController.getOverview();
    const liveEntry = overview.devices.find((d) => d.id === liveDeviceId);
    const offlineEntry = overview.devices.find((d) => d.id === offlineDeviceId);
    expect(liveEntry).toMatchObject({
      id: liveDeviceId,
      ownerEmail: "deploy-member@example.test",
      liveTunnelConnected: true,
    });
    expect(offlineEntry).toMatchObject({
      id: offlineDeviceId,
      liveTunnelConnected: false,
    });

    nextMethodUsed = "npx-skills";
    const adminTestRes = await adminMarketplaceController.testSkillDeploy(admin.uid, {
      operation: "install",
      skillName: "git-workflows",
      source: "github/copilot-skills",
      sourceUrl: "https://raw.githubusercontent.com/github/copilot-skills/HEAD/skills/git-workflows/SKILL.md",
      deviceIds: [liveDeviceId, offlineDeviceId, "non-existent-device"],
      overwrite: true,
      useCli: true,
    });

    expect(adminTestRes.ok).toBe(true);
    expect(adminTestRes.operation).toBe("install");
    expect(adminTestRes.skillName).toBe("git-workflows");
    expect(adminTestRes.results).toEqual([
      expect.objectContaining({
        deviceId: liveDeviceId,
        ok: true,
        status: "succeeded",
        methodUsed: "npx-skills",
      }),
      expect.objectContaining({
        deviceId: offlineDeviceId,
        ok: false,
        status: "offline",
        error: "device-tunnel-offline",
      }),
      expect.objectContaining({
        deviceId: "non-existent-device",
        ok: false,
        status: "failed",
        error: "device-not-found",
      }),
    ]);

    const auditRows = dbPkg.db
      .select()
      .from(dbPkg.auditEvents)
      .where(eq(dbPkg.auditEvents.action, "marketplace.skill_test_deploy"))
      .all();
    expect(auditRows.length).toBeGreaterThanOrEqual(1);
    const skillAudit = auditRows[auditRows.length - 1]!;
    expect(skillAudit.actor).toBe(`admin:${admin.uid}`);
    expect(skillAudit.reason).toContain("op=install");
    expect(skillAudit.reason).toContain("skill=git-workflows");
    expect(skillAudit.reason).toContain("devices=3");
    expect(skillAudit.reason).toContain("ok=1");
  });
});
