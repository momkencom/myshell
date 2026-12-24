import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  applyTrustLevelToPolicy,
  canDeviceAccessSecret,
  computeApprovalGrantExpiry,
  computeNextScheduleRun,
  evaluateScheduleTick,
  extractEnvironmentPrefix,
  isApprovalGrantActive,
  matchesVaultPrefix,
  normalizeVaultPath,
  parseSecretRef,
  resolveEffectiveTrustLevel,
  SCHEDULE_MISSED_RUN_CUTOFF_MS,
  validateScheduleExpression,
} from "./gateway-controls.js";
import { mergeDevicePolicies } from "./policy.js";

describe("path-scoped Vault helpers", () => {
  it("normalizes hierarchical paths and extracts environment prefixes", () => {
    assert.equal(normalizeVaultPath("prod//db-pass"), "/prod/db-pass");
    assert.equal(normalizeVaultPath("vault:/staging/eu/api_key"), "/staging/eu/api_key");
    assert.equal(extractEnvironmentPrefix("/staging/eu/api_key"), "/staging");
    assert.equal(extractEnvironmentPrefix("/root-key"), "/");
    assert.equal(matchesVaultPrefix("/prod/eu/db", "/prod"), true);
    assert.equal(matchesVaultPrefix("/production/db", "/prod"), false);
    assert.deepEqual(parseSecretRef("vault:/prod/db-pass"), { path: "/prod/db-pass" });
    assert.equal(parseSecretRef("plain-text"), null);
  });

  it("rejects traversal segments in Vault paths", () => {
    assert.throws(() => normalizeVaultPath("/prod/../secret"), /traversal/);
  });

  it("enforces device allowlists, one-time consumption, and expiry", () => {
    assert.equal(
      canDeviceAccessSecret(
        { path: "/prod/token", scope: "workspace", allowedDeviceIds: ["dev-1"] },
        "dev-1",
      ).allowed,
      true,
    );
    assert.equal(
      canDeviceAccessSecret(
        { path: "/prod/token", scope: "workspace", allowedDeviceIds: ["dev-1"] },
        "dev-2",
      ).reason,
      "device-not-in-secret-allowlist",
    );
    assert.equal(
      canDeviceAccessSecret(
        { path: "/tmp/otp", scope: "workspace", isOneTime: true, consumedAt: "2026-01-01T00:00:00Z" },
        "dev-1",
      ).reason,
      "secret-already-consumed",
    );
    assert.equal(
      canDeviceAccessSecret(
        { path: "/tmp/otp", scope: "workspace", isOneTime: true, expiresAt: "2020-01-01T00:00:00Z" },
        "dev-1",
        Date.parse("2026-01-01T00:00:00Z"),
      ).reason,
      "secret-expired",
    );
  });
});

describe("5-level trust slider mapping", () => {
  it("resolves workspace default vs per-device override and never weakens local ceiling", () => {
    assert.equal(resolveEffectiveTrustLevel(null, 2), 2);
    assert.equal(resolveEffectiveTrustLevel(4, 2), 4);

    const base = {
      mode: "read-only" as const,
      shellEnabled: false,
      allowedPaths: ["/srv"],
      blockedCommands: ["rm -rf"],
      requireApprovalFor: ["write" as const],
    };
    const level5 = applyTrustLevelToPolicy(5, base);
    assert.equal(level5.mode, "full");
    assert.equal(level5.requireApprovalFor.length, 0);

    const localCeiling = {
      mode: "restricted" as const,
      shellEnabled: false,
      allowedPaths: ["/srv/app"],
      blockedCommands: ["shutdown"],
      requireApprovalFor: ["destructive" as const],
    };
    const merged = mergeDevicePolicies(localCeiling, level5);
    assert.equal(merged.mode, "restricted");
    assert.equal(merged.shellEnabled, false);
    assert.deepEqual(merged.allowedPaths, ["/srv/app"]);
    assert.ok(merged.requireApprovalFor.includes("destructive"));
  });
});

describe("approval grants", () => {
  it("validates once, 1h expiry, and always per-device grants", () => {
    const now = Date.parse("2026-12-23T12:00:00.000Z");
    assert.equal(computeApprovalGrantExpiry("once", now), undefined);
    assert.equal(computeApprovalGrantExpiry("always", now), undefined);
    assert.equal(computeApprovalGrantExpiry("for_1h", now), "2026-12-23T13:00:00.000Z");

    const activeHour = {
      deviceId: "dev-1",
      toolName: "terminal.exec",
      risk: "privileged" as const,
      duration: "for_1h" as const,
      status: "active" as const,
      expiresAt: "2026-12-23T13:00:00.000Z",
    };
    assert.equal(
      isApprovalGrantActive(activeHour, { deviceId: "dev-1", toolName: "terminal.exec", risk: "privileged" }, now),
      true,
    );
    assert.equal(
      isApprovalGrantActive(
        activeHour,
        { deviceId: "dev-1", toolName: "terminal.exec", risk: "privileged" },
        now + 61 * 60_000,
      ),
      false,
    );
    assert.equal(
      isApprovalGrantActive(activeHour, { deviceId: "dev-2", toolName: "terminal.exec", risk: "privileged" }, now),
      false,
    );
  });
});

describe("schedule validation and tick rules", () => {
  it("validates cron/interval expressions and computes next run", () => {
    assert.equal(validateScheduleExpression("interval", "15m", "UTC").valid, true);
    assert.equal(validateScheduleExpression("interval", "10s", "UTC").valid, false);
    assert.equal(validateScheduleExpression("cron", "0 9 * * 1-5", "Asia/Riyadh").valid, true);
    assert.equal(validateScheduleExpression("cron", "99 9 * * *", "UTC").valid, false);
    assert.equal(validateScheduleExpression("cron", "0 9 * * *", "Mars/Olympus").valid, false);

    const from = Date.parse("2026-12-23T08:30:00.000Z");
    assert.equal(
      computeNextScheduleRun("interval", "15m", "UTC", from),
      "2026-12-23T08:45:00.000Z",
    );
    assert.equal(
      computeNextScheduleRun("cron", "0 9 * * *", "UTC", from),
      "2026-12-23T09:00:00.000Z",
    );
  });

  it("keeps awaiting_confirmation paused, skips overlap, and enforces 5m missed cutoff", () => {
    const now = Date.parse("2026-12-23T12:10:00.000Z");
    assert.equal(
      evaluateScheduleTick(
        {
          status: "awaiting_confirmation",
          kind: "interval",
          expression: "10m",
          timezone: "UTC",
          nextRunAt: "2026-12-23T12:09:00.000Z",
        },
        now,
      ).action,
      "skip-inactive",
    );
    assert.equal(
      evaluateScheduleTick(
        {
          status: "active",
          kind: "interval",
          expression: "10m",
          timezone: "UTC",
          nextRunAt: new Date(now - SCHEDULE_MISSED_RUN_CUTOFF_MS - 1_000).toISOString(),
        },
        now,
      ).action,
      "missed-cutoff",
    );
    assert.equal(
      evaluateScheduleTick(
        {
          status: "active",
          kind: "interval",
          expression: "10m",
          timezone: "UTC",
          nextRunAt: new Date(now - 30_000).toISOString(),
        },
        now,
        true,
      ).action,
      "skipped-overlap",
    );
    assert.equal(
      evaluateScheduleTick(
        {
          status: "active",
          kind: "interval",
          expression: "10m",
          timezone: "UTC",
          nextRunAt: new Date(now - 30_000).toISOString(),
        },
        now,
        false,
      ).action,
      "run",
    );
  });
});
