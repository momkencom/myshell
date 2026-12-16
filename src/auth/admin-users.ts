import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { users } from "../db/schema.js";

export type ManagedUserRole = "admin" | "member";

export interface ManagedUser {
  uid: string;
  email: string;
  displayName: string | null;
  role: ManagedUserRole;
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
    if (target.role === input.role) return;

    if (target.role === "admin" && input.role === "member") {
      const admins = tx.select({ uid: users.uid }).from(users).where(eq(users.role, "admin")).all();
      if (admins.length <= 1) throw new Error("last-admin-required");
    }

    tx.update(users).set({ role: input.role }).where(eq(users.uid, input.targetUid)).run();
  }, { behavior: "immediate" });
}
