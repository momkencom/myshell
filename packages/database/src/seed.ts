import { randomBytes, scrypt as scryptCallback } from "node:crypto";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import { db } from "./connection.js";
import { users } from "./schema.js";

const scrypt = promisify(scryptCallback);
const KEY_LENGTH = 64;

export interface DemoAccountSeed {
  uid: string;
  email: string;
  displayName: string;
  role: "admin" | "member";
  password: string;
}

export const DEMO_ACCOUNT_SEEDS: readonly DemoAccountSeed[] = [
  {
    uid: "demo-admin",
    email: "admin@myshell.demo",
    displayName: "Demo Admin",
    role: "admin",
    password: "myshell-demo-admin-2026",
  },
  {
    uid: "demo-member",
    email: "member@myshell.demo",
    displayName: "Demo Operator",
    role: "member",
    password: "myshell-demo-member-2026",
  },
] as const;

async function hashDemoPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scrypt(password, salt, KEY_LENGTH)) as Buffer;
  return `scrypt:${salt}:${derived.toString("hex")}`;
}

export async function seedDemoAccounts(): Promise<{ seededEmails: string[] }> {
  const seededEmails: string[] = [];
  const nowIso = new Date().toISOString();

  for (const account of DEMO_ACCOUNT_SEEDS) {
    const email = account.email.trim().toLowerCase();
    const existing = await db
      .select({ uid: users.uid })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    if (existing.length > 0) continue;

    const passwordHash = await hashDemoPassword(account.password);
    const inserted = db
      .insert(users)
      .values({
        uid: account.uid,
        email,
        displayName: account.displayName,
        role: account.role,
        passwordHash,
        createdAt: nowIso,
      })
      .onConflictDoNothing()
      .run();
    if (inserted.changes > 0) {
      seededEmails.push(email);
    }
  }

  return { seededEmails };
}
