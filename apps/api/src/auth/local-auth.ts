import { createHash, randomBytes, randomInt, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt, lte, desc, isNull } from "drizzle-orm";
import { authSessions, authPasswordResets, db, users } from "@myshell/database";

const scrypt = promisify(scryptCallback);
const KEY_LENGTH = 64;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scrypt(password, salt, KEY_LENGTH)) as Buffer;
  return `scrypt:${salt}:${derived.toString("hex")}`;
}

async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const [algorithm, salt, expectedHex] = encoded.split(":");
  if (algorithm !== "scrypt" || !salt || !expectedHex || !/^[a-f0-9]{128}$/i.test(expectedHex)) {
    return false;
  }
  const expected = Buffer.from(expectedHex, "hex");
  const actual = (await scrypt(password, salt, KEY_LENGTH)) as Buffer;
  return timingSafeEqual(actual, expected);
}

export interface LocalAuthUser {
  uid: string;
  email: string;
  displayName: string | null;
  isAdmin: boolean;
}

export async function getInitialSetupStatus(): Promise<{ needsSetup: boolean }> {
  const rows = await db.select({ uid: users.uid }).from(users).where(eq(users.role, "admin")).limit(1);
  return { needsSetup: rows.length === 0 };
}

export async function createInitialAdmin(input: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<{ user: LocalAuthUser; sessionToken: string }> {
  const email = input.email.trim().toLowerCase();
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("invalid-email");
  }
  if (input.password.length < 12 || input.password.length > 256) {
    throw new Error("weak-password");
  }

  const uid = randomBytes(18).toString("base64url");
  const now = new Date();
  const nowIso = now.toISOString();
  const sessionToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  const passwordHash = await hashPassword(input.password);
  const displayName = input.displayName?.trim().slice(0, 100) || null;

  try {
    db.transaction((tx) => {
      const existing = tx.select({ uid: users.uid }).from(users).where(eq(users.role, "admin")).limit(1).all();
      if (existing.length) throw new Error("setup-already-completed");
      tx.insert(users).values({ uid, email, displayName, passwordHash, role: "admin", createdAt: nowIso }).run();
      tx.insert(authSessions).values({
        id: randomBytes(16).toString("hex"),
        userUid: uid,
        tokenHash: hashToken(sessionToken),
        expiresAt,
        createdAt: nowIso,
      }).run();
    }, { behavior: "immediate" });
  } catch (error) {
    if (error instanceof Error && error.message === "setup-already-completed") throw error;
    if (typeof error === "object" && error !== null && "code" in error && error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      throw new Error("email-already-registered");
    }
    throw error;
  }

  return { user: { uid, email, displayName, isAdmin: true }, sessionToken };
}

export async function registerLocalUser(input: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<{ user: LocalAuthUser; sessionToken: string }> {
  const email = input.email.trim().toLowerCase();
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("invalid-email");
  }
  if (input.password.length < 12 || input.password.length > 256) {
    throw new Error("weak-password");
  }

  const existing = await db.select({ uid: users.uid }).from(users).where(eq(users.email, email)).limit(1);
  if (existing.length) throw new Error("email-already-registered");

  const uid = randomBytes(18).toString("base64url");
  const now = new Date();
  const nowIso = now.toISOString();
  const sessionToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  const passwordHash = await hashPassword(input.password);
  const displayName = input.displayName?.trim().slice(0, 100) || null;

  db.delete(authSessions).where(lte(authSessions.expiresAt, nowIso)).run();

  try {
    db.transaction((tx) => {
      const existingUsers = tx.select({ uid: users.uid }).from(users).where(eq(users.role, "admin")).limit(1).all();
      if (!existingUsers.length) throw new Error("setup-required");
      tx.insert(users).values({
        uid,
        email,
        displayName,
        passwordHash,
        createdAt: nowIso,
      }).run();
      tx.insert(authSessions).values({
        id: randomBytes(16).toString("hex"),
        userUid: uid,
        tokenHash: hashToken(sessionToken),
        expiresAt,
        createdAt: nowIso,
      }).run();
    }, { behavior: "immediate" });
  } catch (error) {
    if (error instanceof Error && error.message === "setup-required") throw error;
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "SQLITE_CONSTRAINT_UNIQUE"
    ) {
      throw new Error("email-already-registered");
    }
    throw error;
  }

  return { user: { uid, email, displayName, isAdmin: false }, sessionToken };
}

export async function loginLocalUser(emailInput: string, password: string): Promise<{
  user: LocalAuthUser;
  sessionToken: string;
}> {
  if (password.length > 256) throw new Error("invalid-credentials");
  const email = emailInput.trim().toLowerCase();
  const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const user = rows[0];

  if (!user?.passwordHash) {
    await scrypt(password, "myshell-invalid-user-salt", KEY_LENGTH);
    throw new Error("invalid-credentials");
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    throw new Error("invalid-credentials");
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const sessionToken = randomBytes(32).toString("base64url");
  db.delete(authSessions).where(lte(authSessions.expiresAt, nowIso)).run();
  db.insert(authSessions).values({
    id: randomBytes(16).toString("hex"),
    userUid: user.uid,
    tokenHash: hashToken(sessionToken),
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
    createdAt: nowIso,
  }).run();

  return {
    user: { uid: user.uid, email: user.email, displayName: user.displayName, isAdmin: user.role === "admin" },
    sessionToken,
  };
}

export async function changeLocalPassword(input: {
  userUid: string;
  currentPassword: string;
  newPassword: string;
}): Promise<{ sessionToken: string }> {
  if (input.newPassword.length < 12 || input.newPassword.length > 256) {
    throw new Error("weak-password");
  }
  if (input.currentPassword.length > 256) {
    throw new Error("invalid-current-password");
  }

  const rows = await db.select({
    uid: users.uid,
    passwordHash: users.passwordHash,
  }).from(users).where(eq(users.uid, input.userUid)).limit(1);
  const user = rows[0];
  if (!user?.passwordHash || !(await verifyPassword(input.currentPassword, user.passwordHash))) {
    throw new Error("invalid-current-password");
  }

  const passwordHash = await hashPassword(input.newPassword);
  const sessionToken = randomBytes(32).toString("base64url");
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  db.transaction((tx) => {
    const current = tx.select({ uid: users.uid, passwordHash: users.passwordHash })
      .from(users).where(eq(users.uid, input.userUid)).limit(1).get();
    if (!current || current.passwordHash !== user.passwordHash) {
      throw new Error("password-changed-concurrently");
    }
    tx.update(users).set({ passwordHash }).where(eq(users.uid, input.userUid)).run();
    tx.delete(authSessions).where(eq(authSessions.userUid, input.userUid)).run();
    tx.insert(authSessions).values({
      id: randomBytes(16).toString("hex"),
      userUid: input.userUid,
      tokenHash: hashToken(sessionToken),
      expiresAt,
      createdAt: nowIso,
    }).run();
  }, { behavior: "immediate" });

  return { sessionToken };
}

export async function resolveLocalSession(sessionToken: string): Promise<LocalAuthUser | null> {
  if (!sessionToken || sessionToken.length > 256) return null;
  const now = new Date().toISOString();
  const rows = await db.select({
    uid: users.uid,
    email: users.email,
    displayName: users.displayName,
    role: users.role,
  }).from(authSessions)
    .innerJoin(users, eq(authSessions.userUid, users.uid))
    .where(and(eq(authSessions.tokenHash, hashToken(sessionToken)), gt(authSessions.expiresAt, now)))
    .limit(1);
  const user = rows[0];
  return user ? { uid: user.uid, email: user.email, displayName: user.displayName, isAdmin: user.role === "admin" } : null;
}

export function revokeLocalSession(sessionToken: string): void {
  db.delete(authSessions).where(eq(authSessions.tokenHash, hashToken(sessionToken))).run();
}

export interface UserSessionSummary {
  id: string;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export function listUserSessions(userUid: string, currentSessionToken?: string): UserSessionSummary[] {
  const now = new Date().toISOString();
  const currentHash = currentSessionToken ? hashToken(currentSessionToken) : null;
  const rows = db
    .select({
      id: authSessions.id,
      tokenHash: authSessions.tokenHash,
      createdAt: authSessions.createdAt,
      expiresAt: authSessions.expiresAt,
    })
    .from(authSessions)
    .where(and(eq(authSessions.userUid, userUid), gt(authSessions.expiresAt, now)))
    .all();

  return rows
    .map((row) => ({
      id: row.id,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      isCurrent: currentHash !== null && row.tokenHash === currentHash,
    }))
    .sort((a, b) => {
      if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
      return b.createdAt.localeCompare(a.createdAt);
    });
}

export function revokeUserSessionById(userUid: string, sessionId: string): boolean {
  const deleted = db
    .delete(authSessions)
    .where(and(eq(authSessions.userUid, userUid), eq(authSessions.id, sessionId)))
    .returning({ id: authSessions.id })
    .all();
  return deleted.length > 0;
}

export function revokeOtherUserSessions(userUid: string, currentSessionToken?: string): number {
  const currentHash = currentSessionToken ? hashToken(currentSessionToken) : null;
  const existing = db
    .select({ id: authSessions.id, tokenHash: authSessions.tokenHash })
    .from(authSessions)
    .where(eq(authSessions.userUid, userUid))
    .all();
  let revoked = 0;
  for (const row of existing) {
    if (currentHash && row.tokenHash === currentHash) continue;
    db.delete(authSessions)
      .where(and(eq(authSessions.userUid, userUid), eq(authSessions.id, row.id)))
      .run();
    revoked += 1;
  }
  return revoked;
}

const RESET_CODE_TTL_MS = 15 * 60 * 1000;
const MAX_RESET_ATTEMPTS = 5;

export async function requestPasswordReset(
  emailRaw: string,
): Promise<{ ok: boolean; code?: string; expiresAt?: string }> {
  const email = emailRaw.trim().toLowerCase();
  if (!email || !email.includes("@")) {
    return { ok: true };
  }
  const user = db
    .select({ uid: users.uid, email: users.email, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.email, email))
    .limit(1)
    .get();

  if (!user || !user.passwordHash) {
    return { ok: true };
  }

  const code = String(randomInt(100000, 1000000));
  const codeHash = createHash("sha256").update(code).digest("hex");
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + RESET_CODE_TTL_MS).toISOString();
  const id = `reset-${randomBytes(12).toString("hex")}`;

  db.transaction((tx) => {
    tx.update(authPasswordResets)
      .set({ usedAt: nowIso })
      .where(and(eq(authPasswordResets.userUid, user.uid), isNull(authPasswordResets.usedAt)))
      .run();

    tx.insert(authPasswordResets)
      .values({
        id,
        userUid: user.uid,
        codeHash,
        attempts: 0,
        expiresAt,
        usedAt: null,
        createdAt: nowIso,
      })
      .run();
  });

  return { ok: true, code, expiresAt };
}

export async function completePasswordReset(input: {
  email: string;
  code: string;
  newPassword: string;
}): Promise<{ sessionToken: string; user: LocalAuthUser }> {
  const email = input.email.trim().toLowerCase();
  const cleanCode = input.code.trim();

  if (input.newPassword.length < 12 || input.newPassword.length > 256) {
    throw new Error("weak-password");
  }

  const user = db
    .select({
      uid: users.uid,
      email: users.email,
      displayName: users.displayName,
      role: users.role,
      passwordHash: users.passwordHash,
    })
    .from(users)
    .where(eq(users.email, email))
    .limit(1)
    .get();

  if (!user) {
    throw new Error("invalid-reset-code");
  }

  const nowIso = new Date().toISOString();
  const resetRow = db
    .select()
    .from(authPasswordResets)
    .where(
      and(
        eq(authPasswordResets.userUid, user.uid),
        gt(authPasswordResets.expiresAt, nowIso),
        isNull(authPasswordResets.usedAt),
      ),
    )
    .orderBy(desc(authPasswordResets.createdAt))
    .limit(1)
    .get();

  if (!resetRow) {
    throw new Error("reset-code-expired-or-invalid");
  }

  if (resetRow.attempts >= MAX_RESET_ATTEMPTS) {
    throw new Error("too-many-reset-attempts");
  }

  const inputHash = createHash("sha256").update(cleanCode).digest("hex");
  if (inputHash !== resetRow.codeHash) {
    db.update(authPasswordResets)
      .set({ attempts: resetRow.attempts + 1 })
      .where(eq(authPasswordResets.id, resetRow.id))
      .run();
    throw new Error("invalid-reset-code");
  }

  const passwordHash = await hashPassword(input.newPassword);
  const sessionToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

  db.transaction((tx) => {
    tx.update(authPasswordResets)
      .set({ usedAt: nowIso })
      .where(eq(authPasswordResets.id, resetRow.id))
      .run();

    tx.update(users).set({ passwordHash }).where(eq(users.uid, user.uid)).run();

    tx.delete(authSessions).where(eq(authSessions.userUid, user.uid)).run();

    tx.insert(authSessions)
      .values({
        id: randomBytes(16).toString("hex"),
        userUid: user.uid,
        tokenHash: hashToken(sessionToken),
        expiresAt,
        createdAt: nowIso,
      })
      .run();
  });

  return {
    sessionToken,
    user: {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      isAdmin: user.role === "admin",
    },
  };
}

export async function resetPasswordAuthenticated(input: {
  userUid: string;
  newPassword: string;
}): Promise<{ sessionToken: string }> {
  if (input.newPassword.length < 12 || input.newPassword.length > 256) {
    throw new Error("weak-password");
  }

  const user = db
    .select({ uid: users.uid, role: users.role })
    .from(users)
    .where(eq(users.uid, input.userUid))
    .limit(1)
    .get();

  if (!user) {
    throw new Error("user-not-found");
  }

  const passwordHash = await hashPassword(input.newPassword);
  const sessionToken = randomBytes(32).toString("base64url");
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  db.transaction((tx) => {
    tx.update(users).set({ passwordHash }).where(eq(users.uid, input.userUid)).run();
    tx.delete(authSessions).where(eq(authSessions.userUid, input.userUid)).run();
    tx.insert(authSessions)
      .values({
        id: randomBytes(16).toString("hex"),
        userUid: input.userUid,
        tokenHash: hashToken(sessionToken),
        expiresAt,
        createdAt: nowIso,
      })
      .run();
  });

  return { sessionToken };
}


