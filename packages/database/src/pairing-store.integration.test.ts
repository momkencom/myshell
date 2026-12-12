import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.js";
import { auditEvents, deviceCredentials, devicePolicies, devices, memberships, organizations, pairingSessions, users } from "./schema.js";
import { createPostgresPairingStore } from "./pairing-store.js";

const databaseUrl = process.env.DATABASE_URL;
const integration = describe.skipIf(!databaseUrl);

integration("PostgreSQL pairing store integration", () => {
  const pool = new Pool({ connectionString: databaseUrl });
  const db = drizzle(pool, { schema });
  const store = createPostgresPairingStore(db);
  const pepperedHash = "a".repeat(64);
  let organizationId: string;
  let ownerId: string;
  let memberId: string;

  beforeAll(async () => {
    await pool.query(`TRUNCATE TABLE audit_events, device_credentials, device_policies, devices, pairing_sessions, memberships, organizations, users RESTART IDENTITY CASCADE`);
    const [owner] = await db.insert(users).values({ email: `owner-${randomUUID()}@example.test` }).returning({ id: users.id });
    const [member] = await db.insert(users).values({ email: `member-${randomUUID()}@example.test` }).returning({ id: users.id });
    const [org] = await db.insert(organizations).values({ name: "Integration", slug: `integration-${randomUUID()}` }).returning({ id: organizations.id });
    ownerId = owner!.id;
    memberId = member!.id;
    organizationId = org!.id;
    await db.insert(memberships).values([
      { organizationId, userId: ownerId, role: "owner" },
      { organizationId, userId: memberId, role: "member" },
    ]);
  });

  beforeEach(async () => {
    await db.delete(auditEvents);
    await db.delete(deviceCredentials);
    await db.delete(devicePolicies);
    await db.delete(devices);
    await db.delete(pairingSessions);
  });

  afterAll(async () => {
    await pool.end();
  });

  it("allows only organization owners and admins to create pairing sessions", async () => {
    await expect(store.createSession({
      organizationId, createdByUserId: memberId, codeHash: pepperedHash,
      expiresAt: new Date(Date.now() + 60_000),
    })).rejects.toThrow(/administrator access/);

    const created = await store.createSession({
      organizationId, createdByUserId: ownerId, codeHash: pepperedHash,
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(created.id).toBeTruthy();
  });

  it("increments failed attempts and locks the session at the configured limit", async () => {
    const session = await store.createSession({
      organizationId, createdByUserId: ownerId, codeHash: pepperedHash,
      expiresAt: new Date(Date.now() + 60_000),
    });
    for (let attempt = 1; attempt < 5; attempt++) {
      const result = await store.consumeAndEnroll({
        organizationId, sessionId: session.id, codeHash: "b".repeat(64),
        now: new Date(), maxAttempts: 5, deviceName: "Test", platform: "linux",
        credentialHash: "c".repeat(64),
      });
      expect(result.status).toBe("invalid");
    }
    const locked = await store.consumeAndEnroll({
      organizationId, sessionId: session.id, codeHash: "b".repeat(64),
      now: new Date(), maxAttempts: 5, deviceName: "Test", platform: "linux",
      credentialHash: "c".repeat(64),
    });
    expect(locked.status).toBe("locked");
    const [row] = await db.select().from(pairingSessions);
    expect(row?.failedAttempts).toBe(5);
  });

  it("atomically enrolls one device with read-only policy, credential and audit event", async () => {
    const session = await store.createSession({
      organizationId, createdByUserId: ownerId, codeHash: pepperedHash,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const result = await store.consumeAndEnroll({
      organizationId, sessionId: session.id, codeHash: pepperedHash,
      now: new Date(), maxAttempts: 5, deviceName: "Linux host", platform: "linux",
      credentialHash: "d".repeat(64),
    });
    expect(result.status).toBe("consumed");
    if (result.status !== "consumed") return;

    const [device] = await db.select().from(devices);
    const [policy] = await db.select().from(devicePolicies);
    const [credential] = await db.select().from(deviceCredentials);
    const [audit] = await db.select().from(auditEvents);
    expect(device?.id).toBe(result.deviceId);
    expect(policy?.mode).toBe("read-only");
    expect(policy?.shellEnabled).toBe(false);
    expect(credential?.tokenHash).toBe("d".repeat(64));
    expect(audit?.eventType).toBe("device.paired");
    expect(JSON.stringify(audit?.metadata)).not.toContain("d".repeat(64));
  });

  it("allows exactly one concurrent claim of the same pairing session", async () => {
    const session = await store.createSession({
      organizationId, createdByUserId: ownerId, codeHash: pepperedHash,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const input = {
      organizationId, sessionId: session.id, codeHash: pepperedHash,
      now: new Date(), maxAttempts: 5, deviceName: "Concurrent host", platform: "darwin" as const,
      credentialHash: "e".repeat(64),
    };
    const results = await Promise.all([
      store.consumeAndEnroll(input),
      store.consumeAndEnroll(input),
    ]);
    expect(results.filter((result) => result.status === "consumed")).toHaveLength(1);
    expect(await db.select().from(devices)).toHaveLength(1);
    expect(await db.select().from(deviceCredentials)).toHaveLength(1);
  });

  it("rolls back device, policy, credential and session consumption when audit insertion fails", async () => {
    const session = await store.createSession({
      organizationId, createdByUserId: ownerId, codeHash: pepperedHash,
      expiresAt: new Date(Date.now() + 60_000),
    });
    await pool.query(`CREATE OR REPLACE FUNCTION fail_myshell_audit_insert() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''forced audit failure''; END'`);
    await pool.query(`CREATE TRIGGER fail_myshell_audit_insert BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION fail_myshell_audit_insert()`);
    try {
      await expect(store.consumeAndEnroll({
        organizationId, sessionId: session.id, codeHash: pepperedHash,
        now: new Date(), maxAttempts: 5, deviceName: "Rollback host", platform: "linux",
        credentialHash: "f".repeat(64),
      })).rejects.toThrow(/forced audit failure/);
    } finally {
      await pool.query("DROP TRIGGER IF EXISTS fail_myshell_audit_insert ON audit_events");
      await pool.query("DROP FUNCTION IF EXISTS fail_myshell_audit_insert()");
    }
    const [sessionRow] = await db.select().from(pairingSessions);
    expect(sessionRow?.consumedAt).toBeNull();
    expect(await db.select().from(devices)).toHaveLength(0);
    expect(await db.select().from(devicePolicies)).toHaveLength(0);
    expect(await db.select().from(deviceCredentials)).toHaveLength(0);
    expect(await db.select().from(auditEvents)).toHaveLength(0);
  });

});
