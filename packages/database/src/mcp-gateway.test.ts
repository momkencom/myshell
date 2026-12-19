import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applySqliteMigrations } from "./migrate.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = resolve(HERE, "migrations");

describe("MCP Gateway SQLite migration (0012_mcp_gateway.sql)", () => {
  let database: Database.Database;
  let folder: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "myshell-gw-mig-"));
    database = new Database(join(folder, "test.sqlite"));
    database.pragma("foreign_keys = ON");
  });

  afterEach(() => {
    database.close();
    rmSync(folder, { recursive: true, force: true });
  });

  it("creates mcp_gateways, mcp_gateway_servers, and mcp_gateway_logs with unique constraints and cascades", () => {
    applySqliteMigrations(database, MIGRATIONS_DIR);

    const tables = (
      database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'mcp_gateway%'")
        .all() as Array<{ name: string }>
    )
      .map((r) => r.name)
      .sort();

    expect(tables).toEqual(["mcp_gateway_logs", "mcp_gateway_servers", "mcp_gateways"]);

    const now = new Date().toISOString();
    database
      .prepare(
        "INSERT INTO users (uid, email, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run("u1", "gw@example.com", "admin", "hash", now);

    database
      .prepare(
        "INSERT INTO mcp_gateways (id, user_uid, slug, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run("gw-1", "u1", "default", "Default", now, now);

    // Duplicate (user_uid, slug) must fail unique index
    expect(() =>
      database
        .prepare(
          "INSERT INTO mcp_gateways (id, user_uid, slug, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run("gw-2", "u1", "default", "Duplicate", now, now),
    ).toThrow();

    database
      .prepare(
        "INSERT INTO service_connections (id, user_uid, name, kind, transport, endpoint_url, auth_type, ai_enabled, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run("svc-1", "u1", "GitHub MCP", "mcp", "direct-http", "https://example.com/mcp", "bearer", 1, "unknown", now, now);

    database
      .prepare(
        "INSERT INTO mcp_gateway_servers (id, gateway_id, user_uid, service_id, tool_prefix, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run("gws-1", "gw-1", "u1", "svc-1", "github", now, now);

    database
      .prepare(
        "INSERT INTO mcp_gateway_logs (id, user_uid, gateway_id, gateway_slug, gateway_name, token_name, client_agent, rpc_method, upstream_type, upstream_name, tool_name, original_tool_name, risk, decision, policy_reason, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run("gwl-1", "u1", "gw-1", "default", "Default", "Claude", "claude-cli", "tools/call", "mcp-server", "GitHub MCP", "github__list", "list", "read", "permitted", "permitted", "success", now);

    // Deleting gateway cascades to server bindings while preserving historical audit logs
    database.prepare("DELETE FROM mcp_gateways WHERE id = ?").run("gw-1");
    expect(database.prepare("SELECT COUNT(*) AS c FROM mcp_gateway_servers").get()).toMatchObject({ c: 0 });
    expect(database.prepare("SELECT COUNT(*) AS c FROM mcp_gateway_logs").get()).toMatchObject({ c: 1 });

    // Deleting user cascades all gateway audit logs
    database.prepare("DELETE FROM users WHERE uid = ?").run("u1");
    expect(database.prepare("SELECT COUNT(*) AS c FROM mcp_gateway_logs").get()).toMatchObject({ c: 0 });
  });
});
