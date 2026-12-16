import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { adminAuditEvents, users } from "../db/schema.js";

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
