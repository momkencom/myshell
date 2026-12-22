import { describe, expect, it } from "vitest";
import {
  computeDeviceResourceAlerts,
  computeOperationalStatus,
  diffAuditEvents,
  type AdminStreamAuditEvent,
  type AdminStreamDeviceInput,
} from "./admin-stream.js";

describe("admin-stream helpers", () => {
  const nowMs = Date.parse("2026-12-22T00:00:00.000Z");

  it("classifies warning and critical resource alerts while ignoring revoked devices", () => {
    const devices: AdminStreamDeviceInput[] = [
      {
        id: "dev-crit",
        name: "Prod DB",
        ownerEmail: "ops@example.com",
        status: "online",
        lastHeartbeatAt: new Date(nowMs - 5_000).toISOString(),
        liveTunnelConnected: true,
        metrics: { cpuPercent: 94.2, memoryPercent: 84.6, diskPercent: 45 },
      },
      {
        id: "dev-stale",
        name: "Edge Node",
        ownerEmail: "edge@example.com",
        status: "online",
        lastHeartbeatAt: new Date(nowMs - 300_000).toISOString(),
        liveTunnelConnected: false,
        metrics: { cpuPercent: 20, memoryPercent: 30, diskPercent: 91 },
      },
      {
        id: "dev-off",
        name: "Laptop",
        ownerEmail: "dev@example.com",
        status: "offline",
        lastHeartbeatAt: new Date(nowMs - 600_000).toISOString(),
        liveTunnelConnected: false,
        metrics: null,
      },
      {
        id: "dev-revoked",
        name: "Old Host",
        ownerEmail: "dev@example.com",
        status: "revoked",
        lastHeartbeatAt: new Date(nowMs - 999_000).toISOString(),
        liveTunnelConnected: false,
        metrics: { cpuPercent: 99, memoryPercent: 99, diskPercent: 99 },
      },
    ];

    const alerts = computeDeviceResourceAlerts(devices, undefined, nowMs);
    const ids = alerts.map((a) => a.id);

    expect(ids).toContain("dev-crit:cpu:critical");
    expect(ids).toContain("dev-crit:memory:warning");
    expect(ids).toContain("dev-stale:disk:critical");
    expect(ids).toContain("dev-stale:tunnel:warning");
    expect(ids).toContain("dev-off:offline:warning");
    expect(ids.some((id) => id.startsWith("dev-revoked:"))).toBe(false);
    // Critical alerts sorted before warning alerts
    expect(alerts[0]?.severity).toBe("critical");
    expect(alerts[1]?.severity).toBe("critical");
  });

  it("derives operational status health levels accurately", () => {
    const healthy = computeOperationalStatus({
      devices: { total: 2, online: 2, offline: 0, liveTunnels: 2 },
      pendingApprovals: 0,
      runningJobs: 1,
      queuedJobs: 0,
      alerts: [],
      uptimeSeconds: 120,
      dbSizeBytes: 4096,
      vaultKeyConfigured: true,
      checkedAt: new Date(nowMs).toISOString(),
    });
    expect(healthy.health).toBe("operational");

    const degraded = computeOperationalStatus({
      devices: { total: 2, online: 1, offline: 1, liveTunnels: 1 },
      pendingApprovals: 1,
      runningJobs: 0,
      queuedJobs: 2,
      alerts: [],
      uptimeSeconds: 120,
      dbSizeBytes: 4096,
      vaultKeyConfigured: true,
    });
    expect(degraded.health).toBe("degraded");

    const critical = computeOperationalStatus({
      devices: { total: 2, online: 2, offline: 0, liveTunnels: 2 },
      pendingApprovals: 0,
      runningJobs: 0,
      queuedJobs: 0,
      alerts: [
        {
          id: "dev-1:cpu:critical",
          deviceId: "dev-1",
          deviceName: "Node 1",
          ownerEmail: "a@b.com",
          kind: "cpu",
          severity: "critical",
          value: 95,
          threshold: 90,
          message: "CPU critical",
          detectedAt: new Date(nowMs).toISOString(),
        },
      ],
      uptimeSeconds: 120,
      dbSizeBytes: 4096,
      vaultKeyConfigured: true,
    });
    expect(critical.health).toBe("critical");
    expect(critical.criticalAlerts).toBe(1);

    const noVault = computeOperationalStatus({
      devices: { total: 1, online: 1, offline: 0, liveTunnels: 1 },
      pendingApprovals: 0,
      runningJobs: 0,
      queuedJobs: 0,
      alerts: [],
      uptimeSeconds: 10,
      dbSizeBytes: 1024,
      vaultKeyConfigured: false,
    });
    expect(noVault.health).toBe("critical");
  });

  it("diffs newly arrived audit events without duplicates", () => {
    const base: AdminStreamAuditEvent = {
      id: "aud-1",
      ownerEmail: "user@example.com",
      timestamp: new Date(nowMs).toISOString(),
      deviceId: "dev-1",
      deviceName: "Mac",
      toolGroup: "shell",
      action: "shell.exec",
      risk: "privileged",
      decision: "denied",
      reason: "policy",
      actor: "agent",
      lifecycleState: "completed",
    };
    const next: AdminStreamAuditEvent[] = [
      { ...base, id: "aud-2" },
      base,
      { ...base, id: "aud-3" },
    ];
    const diff = diffAuditEvents(new Set(["aud-1"]), next);
    expect(diff.map((e) => e.id)).toEqual(["aud-2", "aud-3"]);
  });
});
