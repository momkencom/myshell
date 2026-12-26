import { afterAll, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Request, Response } from "express";

const directory = mkdtempSync(join(tmpdir(), "myshell-auth-ctrl-test-"));
const databasePath = join(directory, "auth.sqlite");
process.env["SQLITE_PATH"] = databasePath;

const setupDb = new Database(databasePath);
setupDb.exec(`
  CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    uid TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    display_name TEXT,
    password_hash TEXT,
    role TEXT NOT NULL DEFAULT 'member',
    created_at TEXT NOT NULL
  );
  CREATE TABLE auth_sessions (
    id TEXT PRIMARY KEY,
    user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE auth_password_resets (
    id TEXT PRIMARY KEY,
    user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
  );
`);
setupDb.close();

const { LocalAuthController } = await import("./local-auth.controller.js");

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

function makeReq(ip = "198.51.100.10"): Request {
  return {
    ip,
    protocol: "https",
    secure: true,
    headers: {},
    socket: { remoteAddress: ip },
    get: (header: string) => {
      const key = header.toLowerCase();
      if (key === "host") return "shell.example.com";
      if (key === "origin") return "https://shell.example.com";
      return undefined;
    },
  } as unknown as Request;
}

function makeRes() {
  const cookies: Array<{ name: string; value: string }> = [];
  const res = {
    cookie: (name: string, value: string) => {
      cookies.push({ name, value });
    },
  } as unknown as Response;
  return { res, cookies };
}

describe("LocalAuthController.setup", () => {
  it("creates initial administrator without requiring a server setup password and rejects duplicate setup", async () => {
    const controller = new LocalAuthController();
    expect(await controller.setupStatus()).toEqual({ needsSetup: true });

    const { res, cookies } = makeRes();
    const created = await controller.setup(
      makeReq(),
      {
        displayName: "Owner",
        email: "owner@example.com",
        password: "correct-horse-battery-staple",
      },
      res,
    );

    expect(created.user).toMatchObject({
      email: "owner@example.com",
      displayName: "Owner",
      isAdmin: true,
    });
    expect(cookies.length).toBe(1);
    expect(await controller.setupStatus()).toEqual({ needsSetup: false });

    await expect(
      controller.setup(
        makeReq(),
        {
          displayName: "Second",
          email: "second@example.com",
          password: "another-valid-password-123",
        },
        makeRes().res,
      ),
    ).rejects.toThrow();
  });
});
