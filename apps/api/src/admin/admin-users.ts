import { randomBytes, randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { adminAuditEvents, auditEvents, authSessions, db, users } from "@myshell/database";
import { hashPassword } from "../auth/local-auth.js";

export type ManagedUserRole = "admin" | "member";

export interface ManagedUser {
  uid: string;
  email: string;
  displayName: string | null;
  role: ManagedUserRole;
  createdAt: string;
}

export interface AdminAuditEvent {
  id: string;
  actorUid: string;
  targetUid: string;
  action: "user.role_changed";
  previousRole: ManagedUserRole;
  newRole: ManagedUserRole;
  createdAt: string;
}

export async function listManagedUsers(): Promise<ManagedUser[]> {
  const rows = await db.select({
    uid: users.uid,
    email: users.email,
    displayName: users.displayName,
    role: users.role,
    createdAt: users.createdAt,
  }).from(users).orderBy(users.createdAt);
  return rows.map((row) => {
    if (row.role !== "admin" && row.role !== "member") {
      throw new Error("unsupported-user-role");
    }
    return { ...row, role: row.role };
  });
}

export async function listAdminAuditEvents(limit = 100): Promise<AdminAuditEvent[]> {
  const safeLimit = Math.max(1, Math.min(250, Math.floor(limit)));
  const rows = await db.select({
    id: adminAuditEvents.id,
    actorUid: adminAuditEvents.actorUid,
    targetUid: adminAuditEvents.targetUid,
    action: adminAuditEvents.action,
    previousRole: adminAuditEvents.previousRole,
    newRole: adminAuditEvents.newRole,
    createdAt: adminAuditEvents.createdAt,
  }).from(adminAuditEvents)
    .orderBy(desc(adminAuditEvents.createdAt))
    .limit(safeLimit);
  return rows.map((row) => {
    if ((row.previousRole !== "admin" && row.previousRole !== "member")
      || (row.newRole !== "admin" && row.newRole !== "member")
      || row.action !== "user.role_changed") {
      throw new Error("unsupported-admin-audit-event");
    }
    return { ...row, action: "user.role_changed", previousRole: row.previousRole, newRole: row.newRole };
  });
}

export function updateManagedUserRole(input: {
  actorUid: string;
  targetUid: string;
  role: ManagedUserRole;
}): void {
  if (input.actorUid === input.targetUid && input.role !== "admin") {
    throw new Error("cannot-demote-self");
  }

  db.transaction((tx) => {
    const target = tx.select({ role: users.role })
      .from(users).where(eq(users.uid, input.targetUid)).limit(1).get();
    if (!target) throw new Error("user-not-found");
    if (target.role !== "admin" && target.role !== "member") {
      throw new Error("unsupported-user-role");
    }
    if (target.role === input.role) return;

    if (target.role === "admin" && input.role === "member") {
      const admins = tx.select({ uid: users.uid }).from(users).where(eq(users.role, "admin")).all();
      if (admins.length <= 1) throw new Error("last-admin-required");
    }

    const createdAt = new Date().toISOString();
    tx.update(users).set({ role: input.role }).where(eq(users.uid, input.targetUid)).run();
    tx.insert(adminAuditEvents).values({
      id: randomUUID(),
      actorUid: input.actorUid,
      targetUid: input.targetUid,
      action: "user.role_changed",
      previousRole: target.role,
      newRole: input.role,
      createdAt,
    }).run();
  }, { behavior: "immediate" });
}

export async function createManagedUser(input: {
  actorUid: string;
  email: string;
  password: string;
  displayName?: string;
  role: ManagedUserRole;
}): Promise<ManagedUser> {
  const email = input.email.trim().toLowerCase();
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("invalid-email");
  }
  if (input.password.length < 12 || input.password.length > 256) {
    throw new Error("weak-password");
  }
  if (input.role !== "admin" && input.role !== "member") {
    throw new Error("invalid-role");
  }

  const existing = await db.select({ uid: users.uid }).from(users).where(eq(users.email, email)).limit(1);
  if (existing.length) throw new Error("email-already-registered");

  const uid = randomBytes(18).toString("base64url");
  const displayName = input.displayName?.trim().slice(0, 100) || null;
  const passwordHash = await hashPassword(input.password);
  const createdAt = new Date().toISOString();

  db.transaction((tx) => {
    const actorRow = tx
      .select({ uid: users.uid })
      .from(users)
      .where(eq(users.uid, input.actorUid))
      .limit(1)
      .get();

    tx.insert(users).values({
      uid,
      email,
      displayName,
      passwordHash,
      role: input.role,
      createdAt,
    }).run();

    tx.insert(auditEvents).values({
      id: `aud-${randomUUID().slice(0, 12)}`,
      userUid: actorRow ? input.actorUid : uid,
      timestamp: createdAt,
      deviceId: "super-admin",
      deviceName: email,
      toolGroup: "admin",
      action: "user.created",
      risk: "privileged",
      decision: "permitted",
      reason: `created-user(${uid});role=${input.role}`,
      actor: `admin:${input.actorUid}`,
      lifecycleState: "completed",
    }).run();
  }, { behavior: "immediate" });

  return { uid, email, displayName, role: input.role, createdAt };
}

export async function resetManagedUserPassword(input: {
  actorUid: string;
  targetUid: string;
  newPassword: string;
}): Promise<{ revokedSessions: number }> {
  if (input.newPassword.length < 12 || input.newPassword.length > 256) {
    throw new Error("weak-password");
  }
  const existing = await db
    .select({ uid: users.uid, email: users.email })
    .from(users)
    .where(eq(users.uid, input.targetUid))
    .limit(1);
  const target = existing[0];
  if (!target) throw new Error("user-not-found");

  const passwordHash = await hashPassword(input.newPassword);
  const now = new Date().toISOString();
  let revokedSessions = 0;

  db.transaction((tx) => {
    tx.update(users).set({ passwordHash }).where(eq(users.uid, input.targetUid)).run();
    const deleted = tx
      .delete(authSessions)
      .where(eq(authSessions.userUid, input.targetUid))
      .returning({ id: authSessions.id })
      .all();
    revokedSessions = deleted.length;
    tx.insert(auditEvents).values({
      id: `aud-${randomUUID().slice(0, 12)}`,
      userUid: input.actorUid,
      timestamp: now,
      deviceId: "super-admin",
      deviceName: target.email,
      toolGroup: "admin",
      action: "user.password_reset",
      risk: "privileged",
      decision: "permitted",
      reason: `reset-password(${input.targetUid});revokedSessions=${revokedSessions}`,
      actor: `admin:${input.actorUid}`,
      lifecycleState: "completed",
    }).run();
  }, { behavior: "immediate" });

  return { revokedSessions };
}

export function deleteManagedUser(input: {
  actorUid: string;
  targetUid: string;
}): { email: string } {
  if (input.actorUid === input.targetUid) {
    throw new Error("cannot-delete-self");
  }

  let deletedEmail = "";
  const now = new Date().toISOString();

  db.transaction((tx) => {
    const target = tx
      .select({ uid: users.uid, email: users.email, role: users.role })
      .from(users)
      .where(eq(users.uid, input.targetUid))
      .limit(1)
      .get();
    if (!target) throw new Error("user-not-found");

    if (target.role === "admin") {
      const admins = tx.select({ uid: users.uid }).from(users).where(eq(users.role, "admin")).all();
      if (admins.length <= 1) throw new Error("last-admin-required");
    }

    deletedEmail = target.email;
    tx.delete(users).where(eq(users.uid, input.targetUid)).run();

    tx.insert(auditEvents).values({
      id: `aud-${randomUUID().slice(0, 12)}`,
      userUid: input.actorUid,
      timestamp: now,
      deviceId: "super-admin",
      deviceName: target.email,
      toolGroup: "admin",
      action: "user.deleted",
      risk: "destructive",
      decision: "permitted",
      reason: `deleted-user(${input.targetUid});previousRole=${target.role}`,
      actor: `admin:${input.actorUid}`,
      lifecycleState: "completed",
    }).run();
  }, { behavior: "immediate" });

  return { email: deletedEmail };
}
