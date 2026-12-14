import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt, lte } from "drizzle-orm";
import { db } from "../db/index.js";
import { authSessions, users } from "../db/schema.js";

const scrypt = promisify(scryptCallback);
const KEY_LENGTH = 64;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scrypt(password, salt, KEY_LENGTH)) as Buffer;
  return `scrypt:${salt}:${derived.toString("hex")}`;
}

async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const [algorithm, salt, expectedHex] = encoded.split(":");
  if (algorithm !== "scrypt" || !salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, "hex");
  const actual = (await scrypt(password, salt, expected.length)) as Buffer;
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export interface LocalAuthUser {
  uid: string;
  email: string;
  displayName: string | null;
}

export async function registerLocalUser(input: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<{ user: LocalAuthUser; sessionToken: string }> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("invalid-email");
  if (input.password.length < 12 || input.password.length > 256) throw new Error("weak-password");

  const existing = await db.select({ uid: users.uid }).from(users).where(eq(users.email, email)).limit(1);
  if (existing.length) throw new Error("email-already-registered");

  const uid = randomBytes(18).toString("base64url");
  const now = new Date();
  const sessionToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  const passwordHash = await hashPassword(input.password);

  db.delete(authSessions).where(lte(authSessions.expiresAt, now.toISOString())).run();\n\n  try {\n    db.transaction((tx) => {
    tx.insert(users).values({
      uid,
      email,
      displayName: input.displayName?.trim().slice(0, 100) || null,
      passwordHash,
      createdAt: now.toISOString(),
    }).run();
    tx.insert(authSessions).values({
      id: randomBytes(16).toString("hex"),
      userUid: uid,
      tokenHash: hashToken(sessionToken),
      expiresAt,
      createdAt: now.toISOString(),
    }).run();
  });

  return { user: { uid, email, displayName: input.displayName?.trim() || null }, sessionToken };
}

export async function loginLocalUser(emailInput: string, password: string) {
  const email = emailInput.trim().toLowerCase();
  const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const user = rows[0];
  if (!user?.passwordHash || !(await verifyPassword(password, user.passwordHash))) {
    throw new Error("invalid-credentials");
  }

  const now = new Date();
  const sessionToken = randomBytes(32).toString("base64url");
  db.insert(authSessions).values({
    id: randomBytes(16).toString("hex"),
    userUid: user.uid,
    tokenHash: hashToken(sessionToken),
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
    createdAt: now.toISOString(),
  }).run();

  return {
    user: { uid: user.uid, email: user.email, displayName: user.displayName },
    sessionToken,
  };
}

export async function resolveLocalSession(sessionToken: string): Promise<LocalAuthUser | null> {
  if (!sessionToken || sessionToken.length > 256) return null;
  const now = new Date().toISOString();
  const rows = await db.select({
    uid: users.uid,
    email: users.email,
    displayName: users.displayName,
  }).from(authSessions)
    .innerJoin(users, eq(authSessions.userUid, users.uid))
    .where(and(eq(authSessions.tokenHash, hashToken(sessionToken)), gt(authSessions.expiresAt, now)))
    .limit(1);
  return rows[0] ?? null;
}

export function revokeLocalSession(sessionToken: string): void {
  db.delete(authSessions).where(eq(authSessions.tokenHash, hashToken(sessionToken))).run();
}
