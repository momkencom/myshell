import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { alertRules, db, deviceUpdateScans, monitoringAlerts, uptimeChecks, users } from "@myshell/database";
import { evaluateAlertRulesForDevices, runOsUpdateScanForDevice, runSingleUptimeCheck } from "./monitoring-runner.js";

const TEST_UID = `mon-test-${crypto.randomBytes(6).toString("hex")}`;

describe("monitoring-runner", () => {
  beforeAll(async () => {
    await db.insert(users).values({
      uid: TEST_UID,
      email: `${TEST_UID}@example.test`,
      displayName: "Monitoring Test",
      role: "user",
      createdAt: new Date().toISOString(),
    });
  });

  afterAll(async () => {
    await db.delete(users).where(eq(users.uid, TEST_UID));
  });

  it("opens an alert when an uptime check goes down and clears it on recovery", async () => {
    const checkId = `chk-${crypto.randomBytes(4).toString("hex")}`;
    const now = new Date().toISOString();
    await db.insert(uptimeChecks).values({
      id: checkId,
      userUid: TEST_UID,
      name: "Public API",
      targetUrl: "https://example.com/health",
      kind: "http",
      intervalSeconds: 300,
      lastStatus: "up",
      lastStatusCode: 200,
      lastLatencyMs: 50,
      lastCheckedAt: now,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    });

    const failFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
    const downRes = await runSingleUptimeCheck(TEST_UID, checkId, failFetch);
    expect(downRes.check?.lastStatus).toBe("down");

    const openAlerts = await db
      .select()
      .from(monitoringAlerts)
      .where(and(eq(monitoringAlerts.userUid, TEST_UID), eq(monitoringAlerts.source, `uptime:${checkId}`)));
    expect(openAlerts.length).toBe(1);
    expect(openAlerts[0]?.status).toBe("open");

    const okFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }));
    const upRes = await runSingleUptimeCheck(TEST_UID, checkId, okFetch);
    expect(upRes.check?.lastStatus).toBe("up");

    const clearedAlerts = await db
      .select()
      .from(monitoringAlerts)
      .where(and(eq(monitoringAlerts.userUid, TEST_UID), eq(monitoringAlerts.source, `uptime:${checkId}`)));
    expect(clearedAlerts[0]?.status).toBe("cleared");
  });

  it("evaluates CPU alert rules and auto-clears when load drops below threshold", async () => {
    const ruleId = `rul-${crypto.randomBytes(4).toString("hex")}`;
    const now = new Date().toISOString();
    await db.insert(alertRules).values({
      id: ruleId,
      userUid: TEST_UID,
      name: "High CPU",
      deviceId: "dev-1",
      metric: "cpu",
      threshold: 80,
      severity: "warning",
      enabled: true,
      lastTriggeredAt: null,
      createdAt: now,
      updatedAt: now,
    });

    const baseDevice = {
      id: "dev-1",
      name: "prod-1",
      hostname: "prod-1",
      platform: "linux" as const,
      status: "online" as const,
      agentVersion: "0.2.0",
      region: "eu",
      trustLevel: 2 as const,
      enrolledAt: now,
      activeSessionsCount: 0,
      lastHeartbeatAt: now,
      policy: {
        mode: "restricted" as const,
        shellEnabled: true,
        allowedPaths: ["/srv"],
        blockedCommands: ["rm"],
        requireApprovalFor: [],
      },
      metrics: {
        cpuPercent: 92,
        memoryUsedMb: 1024,
        memoryTotalMb: 2048,
        memoryPercent: 50,
        collectedAt: now,
      },
    };

    const first = await evaluateAlertRulesForDevices(TEST_UID, [baseDevice]);
    expect(first.triggered).toBe(1);

    const second = await evaluateAlertRulesForDevices(TEST_UID, [
      { ...baseDevice, metrics: { ...baseDevice.metrics, cpuPercent: 35 } },
    ]);
    expect(second.cleared).toBe(1);
  });

  it("persists OS update scan results and opens security alerts", async () => {
    const mockStore = {
      getDevice: async () => ({
        id: "dev-upd",
        name: "web-1",
        hostname: "web-1",
        platform: "linux" as const,
        status: "online" as const,
        agentVersion: "0.2.0",
        region: "eu",
        trustLevel: 2 as const,
        enrolledAt: new Date().toISOString(),
        activeSessionsCount: 0,
        lastHeartbeatAt: new Date().toISOString(),
        policy: {
          mode: "restricted" as const,
          shellEnabled: true,
          allowedPaths: ["/srv"],
          blockedCommands: [],
          requireApprovalFor: [],
        },
      }),
      dispatchMcpToolCall: async () => ({
        allowed: true,
        reason: "permitted",
        output: JSON.stringify({
          manager: "apt",
          pendingCount: 2,
          securityCount: 1,
          packages: [{ name: "openssl", security: true, availableVersion: "3.0.14" }],
          status: "ok",
        }),
        redactedCount: 0,
        lifecycleState: "completed",
      }),
    };

    const res = await runOsUpdateScanForDevice(mockStore, TEST_UID, "dev-upd");
    expect(res.scan?.pendingCount).toBe(2);
    expect(res.scan?.securityCount).toBe(1);

    const rows = await db
      .select()
      .from(deviceUpdateScans)
      .where(and(eq(deviceUpdateScans.userUid, TEST_UID), eq(deviceUpdateScans.deviceId, "dev-upd")));
    expect(rows.length).toBe(1);
  });
});
