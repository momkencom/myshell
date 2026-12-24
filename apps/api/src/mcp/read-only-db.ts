import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { and, desc, eq } from "drizzle-orm";
import mysql from "mysql2/promise";
import postgres from "postgres";
import { db, readOnlyDatabases, sqliteDatabase } from "@myshell/database";
import {
  redactSensitiveOutput,
  validateReadOnlySql,
  validateSqlIdentifier,
  type SupportedDatabaseEngine,
} from "@myshell/security";

export const WORKSPACE_SQLITE_CONNECTION_ID = "workspace-sqlite-ro";
export const MAX_DB_QUERY_ROWS = 500;

export const SENSITIVE_DB_TABLES = new Set([
  "users",
  "auth_sessions",
  "auth_rate_limits",
  "mcp_tokens",
  "oauth_clients",
  "oauth_codes",
  "vault_secrets",
  "vault_secret_versions",
  "vault_secret_requests",
  "env_variables",
  "pairing_sessions",
  "agent_tokens",
  "service_connections",
  "ssh_connections",
  "read_only_databases",
  "webauthn_credentials",
  "auth_password_resets",
]);

export const SENSITIVE_COLUMN_PATTERN =
  /(password|secret|token|hash|cipher|auth_tag|private_key|credential|nonce|\biv\b)/i;

export interface DatabaseConnectionSummary {
  id: string;
  name: string;
  engine: SupportedDatabaseEngine;
  readOnly: true;
  builtin: boolean;
  vaultSecretPath: string | null;
  notes: string;
  createdAt: string | null;
}

export interface DatabaseTableSummary {
  name: string;
  type: "table" | "view";
  schema?: string | undefined;
  estimatedRows?: number | null | undefined;
  sizeBytes?: number | null | undefined;
}

export interface DatabaseColumnInfo {
  name: string;
  type: string;
  nullable: boolean;
  primaryKey: boolean;
  defaultValue: string | null;
}

export interface DatabaseIndexInfo {
  name: string;
  unique: boolean;
  primary?: boolean | undefined;
  columns: string[];
  definition?: string | null | undefined;
}

export interface DatabaseForeignKeyInfo {
  column: string;
  referencedTable: string;
  referencedColumn: string;
  onUpdate: string | null;
  onDelete: string | null;
}

export interface SecretResolverStore {
  getDecryptedVaultSecret?: ((userUid: string, secretId: string) => Promise<string | undefined>) | undefined;
}

export function sanitizeDbRow(row: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (SENSITIVE_COLUMN_PATTERN.test(key)) {
      clean[key] = "[REDACTED]";
    } else if (typeof value === "string") {
      clean[key] = redactSensitiveOutput(value).text.slice(0, 500);
    } else if (value instanceof Date) {
      clean[key] = value.toISOString();
    } else if (typeof value === "bigint") {
      clean[key] = value.toString();
    } else if (Buffer.isBuffer(value)) {
      clean[key] = `<Buffer ${value.byteLength} bytes>`;
    } else {
      clean[key] = value;
    }
  }
  return clean;
}

export function sanitizeDatabaseError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error || "database-error");
  const strippedDsn = raw
    .replace(/\b(?:postgres(?:ql)?|mysql2?|sqlite):\/\/[^\s'"`]+/gi, "[REDACTED_DSN]")
    .replace(/(password\s*=\s*)[^\s;'"`]+/gi, "$1[REDACTED]");
  return redactSensitiveOutput(strippedDsn).text.slice(0, 240);
}

export async function listReadOnlyDatabaseConnections(
  uid: string,
): Promise<DatabaseConnectionSummary[]> {
  const rows = await db
    .select()
    .from(readOnlyDatabases)
    .where(eq(readOnlyDatabases.userUid, uid))
    .orderBy(desc(readOnlyDatabases.createdAt));

  return [
    {
      id: WORKSPACE_SQLITE_CONNECTION_ID,
      name: "MyShell Workspace SQLite (Read-Only)",
      engine: "sqlite",
      readOnly: true,
      builtin: true,
      vaultSecretPath: null,
      notes: "Built-in workspace catalog (sensitive auth & vault tables filtered)",
      createdAt: null,
    },
    ...rows.map((row) => ({
      id: row.id,
      name: row.name,
      engine: (
        row.engine === "postgres" || row.engine === "mysql" ? row.engine : "sqlite"
      ) as SupportedDatabaseEngine,
      readOnly: true as const,
      builtin: false,
      vaultSecretPath: row.vaultSecretPath,
      notes: row.notes,
      createdAt: row.createdAt,
    })),
  ];
}

type ResolvedConnection =
  | { ok: true; kind: "builtin-sqlite"; id: string; name: string }
  | { ok: true; kind: "vault"; id: string; name: string; engine: SupportedDatabaseEngine; dsn: string }
  | { ok: false; error: string };

async function resolveDatabaseConnection(
  store: SecretResolverStore,
  uid: string,
  rawConnectionId?: string,
): Promise<ResolvedConnection> {
  const connectionId = rawConnectionId?.trim() || WORKSPACE_SQLITE_CONNECTION_ID;
  if (connectionId === WORKSPACE_SQLITE_CONNECTION_ID) {
    return {
      ok: true,
      kind: "builtin-sqlite",
      id: WORKSPACE_SQLITE_CONNECTION_ID,
      name: "MyShell Workspace SQLite (Read-Only)",
    };
  }

  const rows = await db
    .select()
    .from(readOnlyDatabases)
    .where(and(eq(readOnlyDatabases.userUid, uid), eq(readOnlyDatabases.id, connectionId)))
    .limit(1);
  const record = rows[0];
  if (!record) return { ok: false, error: "database-connection-not-found" };
  if (!store.getDecryptedVaultSecret) {
    return { ok: false, error: "vault-decryption-unavailable" };
  }
  const dsn = await store.getDecryptedVaultSecret(uid, record.vaultSecretId);
  if (!dsn || !dsn.trim()) {
    return { ok: false, error: "database-vault-secret-missing" };
  }
  const engine = (
    record.engine === "postgres" || record.engine === "mysql" ? record.engine : "sqlite"
  ) as SupportedDatabaseEngine;
  return { ok: true, kind: "vault", id: record.id, name: record.name, engine, dsn: dsn.trim() };
}

function resolveExternalSqlitePath(dsn: string): { ok: true; filePath: string } | { ok: false; error: string } {
  const trimmed = dsn.trim();
  if (!trimmed || trimmed.includes("\0")) return { ok: false, error: "invalid-sqlite-path" };
  const stripped = trimmed.startsWith("sqlite://")
    ? trimmed.slice("sqlite://".length)
    : trimmed.startsWith("file:")
      ? trimmed.slice("file:".length)
      : trimmed;
  const resolved = path.resolve(stripped);
  if (!fs.existsSync(resolved)) return { ok: false, error: "sqlite-file-not-found" };
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) return { ok: false, error: "sqlite-path-must-be-file" };
  return { ok: true, filePath: resolved };
}

function isMysqlConnectionString(dsn: string): boolean {
  return /^mysql(?:2)?:\/\//i.test(dsn.trim());
}

async function withPostgresClient<T>(dsn: string, fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(dsn, {
    max: 1,
    connect_timeout: 5,
    idle_timeout: 5,
    connection: {
      options: "-c default_transaction_read_only=on -c statement_timeout=10000",
    },
  });
  try {
    return await fn(sql);
  } finally {
    await sql.end({ timeout: 2 }).catch(() => undefined);
  }
}

async function withMysqlClient<T>(
  dsn: string,
  fn: (conn: mysql.Connection) => Promise<T>,
): Promise<T> {
  if (!isMysqlConnectionString(dsn)) {
    throw new Error("invalid-mysql-connection-string-must-start-with-mysql://");
  }
  const conn = await mysql.createConnection({
    uri: dsn,
    connectTimeout: 5_000,
    multipleStatements: false,
    dateStrings: true,
  });
  try {
    await conn.query("SET SESSION TRANSACTION READ ONLY");
    await conn.query("SET SESSION MAX_EXECUTION_TIME = 10000").catch(() => undefined);
    await conn.query("START TRANSACTION READ ONLY");
    try {
      return await fn(conn);
    } finally {
      await conn.query("ROLLBACK").catch(() => undefined);
    }
  } finally {
    await conn.end().catch(() => undefined);
  }
}

function inspectSqliteTablesWithCounts(
  sqliteDb: Database.Database,
  excludeSensitive: boolean,
): DatabaseTableSummary[] {
  const rawTables = sqliteDb
    .prepare(
      "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all() as Array<{ name: string; type: string }>;

  const visible = rawTables.filter((t) => !(excludeSensitive && SENSITIVE_DB_TABLES.has(t.name)));
  const countRows = visible.length <= 60;
  return visible.map((t) => {
    let estimatedRows: number | null = null;
    if (countRows && t.type === "table") {
      const idCheck = validateSqlIdentifier(t.name);
      if (idCheck.ok) {
        try {
          const row = sqliteDb
            .prepare(`SELECT COUNT(*) AS cnt FROM "${idCheck.identifier}"`)
            .get() as { cnt?: number } | undefined;
          if (typeof row?.cnt === "number") estimatedRows = row.cnt;
        } catch {
          estimatedRows = null;
        }
      }
    }
    return {
      name: t.name,
      type: t.type === "view" ? "view" : "table",
      schema: "main",
      estimatedRows,
    };
  });
}

function inspectSqliteTableSchemaDetails(
  sqliteDb: Database.Database,
  table: string,
  connectionId: string,
): {
  ok: true;
  connectionId: string;
  engine: SupportedDatabaseEngine;
  schema: string;
  table: string;
  estimatedRows: number | null;
  columns: DatabaseColumnInfo[];
  indexes: DatabaseIndexInfo[];
  foreignKeys: DatabaseForeignKeyInfo[];
  ddl: string | null;
} {
  const cols = sqliteDb.prepare(`PRAGMA table_info("${table}")`).all() as Array<{
    name: string;
    type: string;
    notnull: number;
    dflt_value: string | null;
    pk: number;
  }>;

  const visibleColumns: DatabaseColumnInfo[] = cols
    .filter((c) => !SENSITIVE_COLUMN_PATTERN.test(c.name))
    .map((c) => ({
      name: c.name,
      type: c.type || "TEXT",
      nullable: c.notnull === 0,
      primaryKey: c.pk > 0,
      defaultValue: c.dflt_value ?? null,
    }));

  const rawIndexes = sqliteDb.prepare(`PRAGMA index_list("${table}")`).all() as Array<{
    name: string;
    unique: number;
    origin?: string;
  }>;
  const indexes: DatabaseIndexInfo[] = [];
  for (const idx of rawIndexes) {
    const idxCheck = validateSqlIdentifier(idx.name);
    if (!idxCheck.ok) continue;
    const idxCols = sqliteDb
      .prepare(`PRAGMA index_info("${idxCheck.identifier}")`)
      .all() as Array<{ name: string | null }>;
    const colNames = idxCols
      .map((c) => c.name)
      .filter((n): n is string => Boolean(n && !SENSITIVE_COLUMN_PATTERN.test(n)));
    if (colNames.length === 0) continue;
    indexes.push({
      name: idx.name,
      unique: idx.unique === 1,
      primary: idx.origin === "pk",
      columns: colNames,
    });
  }

  const rawFks = sqliteDb.prepare(`PRAGMA foreign_key_list("${table}")`).all() as Array<{
    table: string;
    from: string;
    to: string | null;
    on_update: string | null;
    on_delete: string | null;
  }>;
  const foreignKeys: DatabaseForeignKeyInfo[] = rawFks
    .filter((fk) => !SENSITIVE_COLUMN_PATTERN.test(fk.from))
    .map((fk) => ({
      column: fk.from,
      referencedTable: fk.table,
      referencedColumn: fk.to ?? "id",
      onUpdate: fk.on_update ?? null,
      onDelete: fk.on_delete ?? null,
    }));

  let estimatedRows: number | null = null;
  try {
    const row = sqliteDb
      .prepare(`SELECT COUNT(*) AS cnt FROM "${table}"`)
      .get() as { cnt?: number } | undefined;
    if (typeof row?.cnt === "number") estimatedRows = row.cnt;
  } catch {
    estimatedRows = null;
  }

  const ddlRow = sqliteDb
    .prepare("SELECT sql FROM sqlite_master WHERE name = ? LIMIT 1")
    .get(table) as { sql?: string | null } | undefined;

  return {
    ok: true,
    connectionId,
    engine: "sqlite",
    schema: "main",
    table,
    estimatedRows,
    columns: visibleColumns,
    indexes,
    foreignKeys,
    ddl: ddlRow?.sql ? redactSensitiveOutput(ddlRow.sql).text.slice(0, 1600) : null,
  };
}

export async function testDatabaseConnection(params: {
  store: SecretResolverStore;
  uid: string;
  connectionId?: string | undefined;
}): Promise<
  | {
      ok: true;
      connectionId: string;
      engine: SupportedDatabaseEngine;
      version: string;
      database: string;
      readOnlyVerified: true;
      latencyMs: number;
    }
  | { ok: false; error: string }
> {
  const resolved = await resolveDatabaseConnection(params.store, params.uid, params.connectionId);
  if (!resolved.ok) return resolved;

  const startedAt = Date.now();
  try {
    if (resolved.kind === "builtin-sqlite") {
      const row = sqliteDatabase
        .prepare("SELECT sqlite_version() AS version")
        .get() as { version?: string } | undefined;
      return {
        ok: true,
        connectionId: resolved.id,
        engine: "sqlite",
        version: `SQLite ${row?.version ?? "3"}`,
        database: "workspace",
        readOnlyVerified: true,
        latencyMs: Date.now() - startedAt,
      };
    }

    if (resolved.engine === "sqlite") {
      const pathCheck = resolveExternalSqlitePath(resolved.dsn);
      if (!pathCheck.ok) return pathCheck;
      const extDb = new Database(pathCheck.filePath, { readonly: true, fileMustExist: true });
      try {
        const row = extDb
          .prepare("SELECT sqlite_version() AS version")
          .get() as { version?: string } | undefined;
        return {
          ok: true,
          connectionId: resolved.id,
          engine: "sqlite",
          version: `SQLite ${row?.version ?? "3"}`,
          database: path.basename(pathCheck.filePath),
          readOnlyVerified: true,
          latencyMs: Date.now() - startedAt,
        };
      } finally {
        extDb.close();
      }
    }

    if (resolved.engine === "postgres") {
      const info = await withPostgresClient(resolved.dsn, async (sql) => {
        const rows = await sql<Array<{ version: string; db_name: string }>>`
          SELECT version() AS version, current_database() AS db_name
        `;
        return rows[0];
      });
      return {
        ok: true,
        connectionId: resolved.id,
        engine: "postgres",
        version: (info?.version ?? "PostgreSQL").split(",")[0] ?? "PostgreSQL",
        database: info?.db_name ?? "postgres",
        readOnlyVerified: true,
        latencyMs: Date.now() - startedAt,
      };
    }

    const mysqlInfo = await withMysqlClient(resolved.dsn, async (conn) => {
      const [rows] = await conn.query("SELECT VERSION() AS version, DATABASE() AS db_name");
      const first = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
      return {
        version: String(first?.["version"] ?? "MySQL"),
        database: String(first?.["db_name"] ?? "mysql"),
      };
    });
    return {
      ok: true,
      connectionId: resolved.id,
      engine: "mysql",
      version: `MySQL ${mysqlInfo.version}`,
      database: mysqlInfo.database,
      readOnlyVerified: true,
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    return { ok: false, error: sanitizeDatabaseError(error) };
  }
}

export interface RedactedDatabaseSnapshot {
  format: "myshell-db-snapshot-v1";
  generatedAt: string;
  connectionId: string;
  connectionName: string;
  engine: SupportedDatabaseEngine;
  tableCount: number;
  totalRows: number;
  truncated: boolean;
  tables: Array<{
    name: string;
    schema: string;
    columns: DatabaseColumnInfo[];
    rows: Array<Record<string, unknown>>;
    rowCount: number;
    truncated: boolean;
  }>;
}

export async function buildRedactedDatabaseSnapshot(params: {
  store: SecretResolverStore;
  uid: string;
  connectionId?: string | undefined;
  maxTables?: number | undefined;
  maxRowsPerTable?: number | undefined;
}): Promise<
  | { ok: true; snapshot: RedactedDatabaseSnapshot }
  | { ok: false; error: string }
> {
  const maxTables = Math.max(1, Math.min(40, Math.floor(params.maxTables ?? 25)));
  const maxRowsPerTable = Math.max(1, Math.min(MAX_DB_QUERY_ROWS, Math.floor(params.maxRowsPerTable ?? 200)));

  const resolved = await resolveDatabaseConnection(params.store, params.uid, params.connectionId);
  if (!resolved.ok) return resolved;

  const tablesResult = await inspectDatabaseTables({
    store: params.store,
    uid: params.uid,
    connectionId: resolved.id,
  });
  if (!tablesResult.ok) return tablesResult;

  const baseTables = tablesResult.tables.filter((t) => t.type === "table");
  const selectedTables = baseTables.slice(0, maxTables);
  let truncated = baseTables.length > selectedTables.length;
  let totalRows = 0;
  let approximateBytes = 0;
  const maxSnapshotBytes = 2_200_000;

  const tables: RedactedDatabaseSnapshot["tables"] = [];

  for (const tbl of selectedTables) {
    if (approximateBytes >= maxSnapshotBytes) {
      truncated = true;
      break;
    }

    const idCheck = validateSqlIdentifier(tbl.name);
    if (!idCheck.ok) continue;

    const schemaResult = await inspectDatabaseTableSchema({
      store: params.store,
      uid: params.uid,
      connectionId: resolved.id,
      schema: tbl.schema,
      table: idCheck.identifier,
    });
    const safeColumns = schemaResult.ok ? schemaResult.columns : [];
    const safeColList =
      safeColumns.length > 0
        ? safeColumns
            .map((c) => validateSqlIdentifier(c.name))
            .filter((r): r is { ok: true; identifier: string } => r.ok)
            .map((r) => (tablesResult.engine === "mysql" ? `\`${r.identifier}\`` : `"${r.identifier}"`))
        : [];

    const selectClause = safeColList.length > 0 ? safeColList.join(", ") : "*";
    const qualifiedTable =
      tablesResult.engine === "mysql"
        ? `\`${idCheck.identifier}\``
        : tbl.schema && tbl.schema !== "main" && tbl.schema !== "public"
          ? `"${tbl.schema.replace(/[^a-zA-Z0-9_]/g, "")}"."${idCheck.identifier}"`
          : `"${idCheck.identifier}"`;

    const queryResult = await runReadOnlyDatabaseQuery({
      store: params.store,
      uid: params.uid,
      connectionId: resolved.id,
      sql: `SELECT ${selectClause} FROM ${qualifiedTable} LIMIT ${maxRowsPerTable}`,
    });

    const rows = queryResult.ok ? queryResult.rows : [];
    const tableTruncated = queryResult.ok ? queryResult.truncated : false;
    if (tableTruncated) truncated = true;

    const entry = {
      name: idCheck.identifier,
      schema: tbl.schema ?? tablesResult.activeSchema,
      columns: safeColumns,
      rows,
      rowCount: rows.length,
      truncated: tableTruncated,
    };
    approximateBytes += Buffer.byteLength(JSON.stringify(entry), "utf8");
    tables.push(entry);
    totalRows += rows.length;
  }

  return {
    ok: true,
    snapshot: {
      format: "myshell-db-snapshot-v1",
      generatedAt: new Date().toISOString(),
      connectionId: resolved.id,
      connectionName: resolved.name,
      engine: tablesResult.engine,
      tableCount: tables.length,
      totalRows,
      truncated,
      tables,
    },
  };
}

export async function inspectDatabaseTables(params: {
  store: SecretResolverStore;
  uid: string;
  connectionId?: string | undefined;
  schema?: string | undefined;
}): Promise<
  | {
      ok: true;
      connectionId: string;
      engine: SupportedDatabaseEngine;
      activeSchema: string;
      schemas: string[];
      tables: DatabaseTableSummary[];
    }
  | { ok: false; error: string }
> {
  let requestedSchema: string | undefined;
  if (params.schema && params.schema.trim()) {
    const schemaCheck = validateSqlIdentifier(params.schema);
    if (!schemaCheck.ok) return { ok: false, error: schemaCheck.reason };
    requestedSchema = schemaCheck.identifier;
  }

  const resolved = await resolveDatabaseConnection(params.store, params.uid, params.connectionId);
  if (!resolved.ok) return resolved;

  try {
    if (resolved.kind === "builtin-sqlite") {
      return {
        ok: true,
        connectionId: resolved.id,
        engine: "sqlite",
        activeSchema: "main",
        schemas: ["main"],
        tables: inspectSqliteTablesWithCounts(sqliteDatabase, true),
      };
    }

    if (resolved.engine === "sqlite") {
      const pathCheck = resolveExternalSqlitePath(resolved.dsn);
      if (!pathCheck.ok) return pathCheck;
      const extDb = new Database(pathCheck.filePath, { readonly: true, fileMustExist: true });
      try {
        return {
          ok: true,
          connectionId: resolved.id,
          engine: "sqlite",
          activeSchema: "main",
          schemas: ["main"],
          tables: inspectSqliteTablesWithCounts(extDb, false),
        };
      } finally {
        extDb.close();
      }
    }

    if (resolved.engine === "postgres") {
      const activeSchema = requestedSchema ?? "public";
      const result = await withPostgresClient(resolved.dsn, async (sql) => {
        const schemaRows = await sql<Array<{ schema_name: string }>>`
          SELECT schema_name
          FROM information_schema.schemata
          WHERE schema_name NOT LIKE 'pg_%' AND schema_name <> 'information_schema'
          ORDER BY schema_name
          LIMIT 50
        `;
        const tableRows = await sql<
          Array<{
            table_name: string;
            table_type: string;
            estimated_rows: string | number | null;
            size_bytes: string | number | null;
          }>
        >`
          SELECT
            t.table_name,
            t.table_type,
            CASE WHEN c.reltuples >= 0 THEN c.reltuples::bigint ELSE NULL END AS estimated_rows,
            pg_total_relation_size(c.oid)::bigint AS size_bytes
          FROM information_schema.tables t
          LEFT JOIN pg_namespace n ON n.nspname = t.table_schema
          LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = t.table_name
          WHERE t.table_schema = ${activeSchema}
          ORDER BY t.table_name
          LIMIT 250
        `;
        return {
          schemas: schemaRows.map((s) => s.schema_name),
          tables: tableRows.map((r) => ({
            name: r.table_name,
            type: (r.table_type.toLowerCase().includes("view") ? "view" : "table") as "table" | "view",
            schema: activeSchema,
            estimatedRows: r.estimated_rows !== null ? Number(r.estimated_rows) : null,
            sizeBytes: r.size_bytes !== null ? Number(r.size_bytes) : null,
          })),
        };
      });
      return {
        ok: true,
        connectionId: resolved.id,
        engine: "postgres",
        activeSchema,
        schemas: result.schemas.length > 0 ? result.schemas : [activeSchema],
        tables: result.tables,
      };
    }

    // MySQL
    const mysqlResult = await withMysqlClient(resolved.dsn, async (conn) => {
      const [dbRows] = await conn.query("SELECT DATABASE() AS db_name");
      const currentDb =
        Array.isArray(dbRows) && dbRows[0]
          ? String((dbRows[0] as Record<string, unknown>)["db_name"] ?? "")
          : "";
      const activeSchema = requestedSchema || currentDb;
      if (!activeSchema) {
        throw new Error("mysql-database-schema-not-specified");
      }

      const [schemaRows] = await conn.query(
        `SELECT SCHEMA_NAME AS schema_name
         FROM information_schema.schemata
         WHERE SCHEMA_NAME NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')
         ORDER BY SCHEMA_NAME
         LIMIT 50`,
      );
      const [tableRows] = await conn.query(
        `SELECT
           TABLE_NAME AS table_name,
           TABLE_TYPE AS table_type,
           TABLE_ROWS AS estimated_rows,
           (COALESCE(DATA_LENGTH, 0) + COALESCE(INDEX_LENGTH, 0)) AS size_bytes
         FROM information_schema.tables
         WHERE TABLE_SCHEMA = ?
         ORDER BY TABLE_NAME
         LIMIT 250`,
        [activeSchema],
      );

      const schemas = Array.isArray(schemaRows)
        ? schemaRows.map((r) => String((r as Record<string, unknown>)["schema_name"] ?? ""))
        : [];
      const tables: DatabaseTableSummary[] = Array.isArray(tableRows)
        ? tableRows.map((row) => {
            const r = row as Record<string, unknown>;
            const rawType = String(r["table_type"] ?? "BASE TABLE").toLowerCase();
            return {
              name: String(r["table_name"] ?? ""),
              type: rawType.includes("view") ? "view" : "table",
              schema: activeSchema,
              estimatedRows: r["estimated_rows"] != null ? Number(r["estimated_rows"]) : null,
              sizeBytes: r["size_bytes"] != null ? Number(r["size_bytes"]) : null,
            };
          })
        : [];

      return { activeSchema, schemas, tables };
    });

    return {
      ok: true,
      connectionId: resolved.id,
      engine: "mysql",
      activeSchema: mysqlResult.activeSchema,
      schemas: mysqlResult.schemas.length > 0 ? mysqlResult.schemas : [mysqlResult.activeSchema],
      tables: mysqlResult.tables,
    };
  } catch (error) {
    return { ok: false, error: sanitizeDatabaseError(error) };
  }
}

export async function inspectDatabaseTableSchema(params: {
  store: SecretResolverStore;
  uid: string;
  connectionId?: string | undefined;
  table: string;
  schema?: string | undefined;
}): Promise<
  | {
      ok: true;
      connectionId: string;
      engine: SupportedDatabaseEngine;
      schema: string;
      table: string;
      estimatedRows: number | null;
      sizeBytes?: number | null | undefined;
      columns: DatabaseColumnInfo[];
      indexes: DatabaseIndexInfo[];
      foreignKeys: DatabaseForeignKeyInfo[];
      ddl?: string | null | undefined;
    }
  | { ok: false; error: string }
> {
  const idCheck = validateSqlIdentifier(params.table);
  if (!idCheck.ok) return { ok: false, error: idCheck.reason };
  const table = idCheck.identifier;

  let requestedSchema: string | undefined;
  if (params.schema && params.schema.trim()) {
    const schemaCheck = validateSqlIdentifier(params.schema);
    if (!schemaCheck.ok) return { ok: false, error: schemaCheck.reason };
    requestedSchema = schemaCheck.identifier;
  }

  const resolved = await resolveDatabaseConnection(params.store, params.uid, params.connectionId);
  if (!resolved.ok) return resolved;

  if (resolved.kind === "builtin-sqlite" && SENSITIVE_DB_TABLES.has(table)) {
    return { ok: false, error: "restricted-table-blocked" };
  }

  try {
    if (resolved.kind === "builtin-sqlite") {
      return inspectSqliteTableSchemaDetails(sqliteDatabase, table, resolved.id);
    }

    if (resolved.engine === "sqlite") {
      const pathCheck = resolveExternalSqlitePath(resolved.dsn);
      if (!pathCheck.ok) return pathCheck;
      const extDb = new Database(pathCheck.filePath, { readonly: true, fileMustExist: true });
      try {
        return inspectSqliteTableSchemaDetails(extDb, table, resolved.id);
      } finally {
        extDb.close();
      }
    }

    if (resolved.engine === "postgres") {
      const activeSchema = requestedSchema ?? "public";
      const pgDetails = await withPostgresClient(resolved.dsn, async (sql) => {
        const [colRows, pkRows, idxRows, fkRows, statRows] = await Promise.all([
          sql<
            Array<{
              column_name: string;
              data_type: string;
              is_nullable: string;
              column_default: string | null;
            }>
          >`
            SELECT column_name, data_type, is_nullable, column_default
            FROM information_schema.columns
            WHERE table_schema = ${activeSchema} AND table_name = ${table}
            ORDER BY ordinal_position
            LIMIT 250
          `,
          sql<Array<{ column_name: string }>>`
            SELECT kcu.column_name
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage kcu
              ON tc.constraint_name = kcu.constraint_name
             AND tc.table_schema = kcu.table_schema
            WHERE tc.table_schema = ${activeSchema}
              AND tc.table_name = ${table}
              AND tc.constraint_type = 'PRIMARY KEY'
          `,
          sql<Array<{ indexname: string; indexdef: string }>>`
            SELECT indexname, indexdef
            FROM pg_indexes
            WHERE schemaname = ${activeSchema} AND tablename = ${table}
            ORDER BY indexname
            LIMIT 100
          `,
          sql<
            Array<{
              column_name: string;
              referenced_table: string;
              referenced_column: string;
              update_rule: string | null;
              delete_rule: string | null;
            }>
          >`
            SELECT
              kcu.column_name,
              ccu.table_name AS referenced_table,
              ccu.column_name AS referenced_column,
              rc.update_rule,
              rc.delete_rule
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage kcu
              ON tc.constraint_name = kcu.constraint_name
             AND tc.table_schema = kcu.table_schema
            JOIN information_schema.constraint_column_usage ccu
              ON ccu.constraint_name = tc.constraint_name
             AND ccu.table_schema = tc.table_schema
            LEFT JOIN information_schema.referential_constraints rc
              ON rc.constraint_name = tc.constraint_name
             AND rc.constraint_schema = tc.table_schema
            WHERE tc.constraint_type = 'FOREIGN KEY'
              AND tc.table_schema = ${activeSchema}
              AND tc.table_name = ${table}
            LIMIT 100
          `,
          sql<Array<{ estimated_rows: string | number | null; size_bytes: string | number | null }>>`
            SELECT
              CASE WHEN c.reltuples >= 0 THEN c.reltuples::bigint ELSE NULL END AS estimated_rows,
              pg_total_relation_size(c.oid)::bigint AS size_bytes
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = ${activeSchema} AND c.relname = ${table}
            LIMIT 1
          `,
        ]);

        const pkSet = new Set(pkRows.map((p) => p.column_name));
        const columns: DatabaseColumnInfo[] = colRows
          .filter((c) => !SENSITIVE_COLUMN_PATTERN.test(c.column_name))
          .map((c) => ({
            name: c.column_name,
            type: c.data_type,
            nullable: c.is_nullable === "YES",
            primaryKey: pkSet.has(c.column_name),
            defaultValue: c.column_default ?? null,
          }));

        const indexes: DatabaseIndexInfo[] = idxRows.map((idx) => {
          const colsMatch = /\(([^)]+)\)\s*$/.exec(idx.indexdef);
          const cols = colsMatch?.[1]
            ? colsMatch[1]
                .split(",")
                .map((s) => s.trim().replace(/^"|"$/g, ""))
                .filter((s) => !SENSITIVE_COLUMN_PATTERN.test(s))
            : [];
          return {
            name: idx.indexname,
            unique: /CREATE\s+UNIQUE\s+INDEX/i.test(idx.indexdef),
            columns: cols,
            definition: redactSensitiveOutput(idx.indexdef).text.slice(0, 400),
          };
        });

        const foreignKeys: DatabaseForeignKeyInfo[] = fkRows
          .filter((fk) => !SENSITIVE_COLUMN_PATTERN.test(fk.column_name))
          .map((fk) => ({
            column: fk.column_name,
            referencedTable: fk.referenced_table,
            referencedColumn: fk.referenced_column,
            onUpdate: fk.update_rule ?? null,
            onDelete: fk.delete_rule ?? null,
          }));

        const stats = statRows[0];
        return {
          columns,
          indexes,
          foreignKeys,
          estimatedRows: stats?.estimated_rows != null ? Number(stats.estimated_rows) : null,
          sizeBytes: stats?.size_bytes != null ? Number(stats.size_bytes) : null,
        };
      });

      return {
        ok: true,
        connectionId: resolved.id,
        engine: "postgres",
        schema: activeSchema,
        table,
        estimatedRows: pgDetails.estimatedRows,
        sizeBytes: pgDetails.sizeBytes,
        columns: pgDetails.columns,
        indexes: pgDetails.indexes,
        foreignKeys: pgDetails.foreignKeys,
      };
    }

    // MySQL
    const mysqlDetails = await withMysqlClient(resolved.dsn, async (conn) => {
      const [dbRows] = await conn.query("SELECT DATABASE() AS db_name");
      const currentDb =
        Array.isArray(dbRows) && dbRows[0]
          ? String((dbRows[0] as Record<string, unknown>)["db_name"] ?? "")
          : "";
      const activeSchema = requestedSchema || currentDb;
      if (!activeSchema) {
        throw new Error("mysql-database-schema-not-specified");
      }

      const [colRes] = await conn.query(
        `SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY, COLUMN_DEFAULT
         FROM information_schema.columns
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
         ORDER BY ORDINAL_POSITION
         LIMIT 250`,
        [activeSchema, table],
      );
      const [idxRes] = await conn.query(
        `SELECT INDEX_NAME, NON_UNIQUE, COLUMN_NAME
         FROM information_schema.statistics
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
         ORDER BY INDEX_NAME, SEQ_IN_INDEX
         LIMIT 250`,
        [activeSchema, table],
      );
      const [fkRes] = await conn.query(
        `SELECT
           kcu.COLUMN_NAME AS column_name,
           kcu.REFERENCED_TABLE_NAME AS referenced_table,
           kcu.REFERENCED_COLUMN_NAME AS referenced_column,
           rc.UPDATE_RULE AS update_rule,
           rc.DELETE_RULE AS delete_rule
         FROM information_schema.key_column_usage kcu
         LEFT JOIN information_schema.referential_constraints rc
           ON rc.CONSTRAINT_SCHEMA = kcu.TABLE_SCHEMA
          AND rc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
         WHERE kcu.TABLE_SCHEMA = ?
           AND kcu.TABLE_NAME = ?
           AND kcu.REFERENCED_TABLE_NAME IS NOT NULL
         LIMIT 100`,
        [activeSchema, table],
      );
      const [statRes] = await conn.query(
        `SELECT TABLE_ROWS AS estimated_rows, (COALESCE(DATA_LENGTH, 0) + COALESCE(INDEX_LENGTH, 0)) AS size_bytes
         FROM information_schema.tables
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
         LIMIT 1`,
        [activeSchema, table],
      );

      const columns: DatabaseColumnInfo[] = Array.isArray(colRes)
        ? colRes
            .map((r) => r as Record<string, unknown>)
            .filter((r) => !SENSITIVE_COLUMN_PATTERN.test(String(r["COLUMN_NAME"] ?? "")))
            .map((r) => ({
              name: String(r["COLUMN_NAME"] ?? ""),
              type: String(r["COLUMN_TYPE"] ?? "text"),
              nullable: String(r["IS_NULLABLE"] ?? "YES") === "YES",
              primaryKey: String(r["COLUMN_KEY"] ?? "") === "PRI",
              defaultValue: r["COLUMN_DEFAULT"] != null ? String(r["COLUMN_DEFAULT"]) : null,
            }))
        : [];

      const indexMap = new Map<string, DatabaseIndexInfo>();
      if (Array.isArray(idxRes)) {
        for (const row of idxRes) {
          const r = row as Record<string, unknown>;
          const idxName = String(r["INDEX_NAME"] ?? "");
          const colName = String(r["COLUMN_NAME"] ?? "");
          if (!idxName || !colName || SENSITIVE_COLUMN_PATTERN.test(colName)) continue;
          const existing = indexMap.get(idxName);
          if (existing) {
            existing.columns.push(colName);
          } else {
            indexMap.set(idxName, {
              name: idxName,
              unique: Number(r["NON_UNIQUE"] ?? 1) === 0,
              primary: idxName === "PRIMARY",
              columns: [colName],
            });
          }
        }
      }

      const foreignKeys: DatabaseForeignKeyInfo[] = Array.isArray(fkRes)
        ? fkRes
            .map((r) => r as Record<string, unknown>)
            .filter((r) => !SENSITIVE_COLUMN_PATTERN.test(String(r["column_name"] ?? "")))
            .map((r) => ({
              column: String(r["column_name"] ?? ""),
              referencedTable: String(r["referenced_table"] ?? ""),
              referencedColumn: String(r["referenced_column"] ?? "id"),
              onUpdate: r["update_rule"] != null ? String(r["update_rule"]) : null,
              onDelete: r["delete_rule"] != null ? String(r["delete_rule"]) : null,
            }))
        : [];

      const statRow = Array.isArray(statRes) ? (statRes[0] as Record<string, unknown> | undefined) : undefined;
      return {
        activeSchema,
        columns,
        indexes: [...indexMap.values()],
        foreignKeys,
        estimatedRows: statRow?.["estimated_rows"] != null ? Number(statRow["estimated_rows"]) : null,
        sizeBytes: statRow?.["size_bytes"] != null ? Number(statRow["size_bytes"]) : null,
      };
    });

    return {
      ok: true,
      connectionId: resolved.id,
      engine: "mysql",
      schema: mysqlDetails.activeSchema,
      table,
      estimatedRows: mysqlDetails.estimatedRows,
      sizeBytes: mysqlDetails.sizeBytes,
      columns: mysqlDetails.columns,
      indexes: mysqlDetails.indexes,
      foreignKeys: mysqlDetails.foreignKeys,
    };
  } catch (error) {
    return { ok: false, error: sanitizeDatabaseError(error) };
  }
}

export async function runReadOnlyDatabaseQuery(params: {
  store: SecretResolverStore;
  uid: string;
  connectionId?: string | undefined;
  sql: string;
  explain?: boolean | undefined;
}): Promise<
  | {
      ok: true;
      connectionId: string;
      engine: SupportedDatabaseEngine;
      columns: string[];
      rowCount: number;
      truncated: boolean;
      durationMs: number;
      rows: Array<Record<string, unknown>>;
    }
  | { ok: false; error: string }
> {
  const check = validateReadOnlySql(params.sql);
  if (!check.ok) return { ok: false, error: check.reason };

  const resolved = await resolveDatabaseConnection(params.store, params.uid, params.connectionId);
  if (!resolved.ok) return resolved;

  if (resolved.kind === "builtin-sqlite") {
    const lowerSql = check.sql.toLowerCase();
    for (const restricted of SENSITIVE_DB_TABLES) {
      if (new RegExp(`\\b${restricted}\\b`, "i").test(lowerSql)) {
        return { ok: false, error: `restricted-table-blocked:${restricted}` };
      }
    }
  }

  let effectiveSql = check.sql;
  if (params.explain && !/^EXPLAIN\b/i.test(effectiveSql)) {
    if (!/^(SELECT|WITH)\b/i.test(effectiveSql)) {
      return { ok: false, error: "explain-requires-select-or-with-query" };
    }
    const isSqlite = resolved.kind === "builtin-sqlite" || resolved.engine === "sqlite";
    effectiveSql = isSqlite ? `EXPLAIN QUERY PLAN ${effectiveSql}` : `EXPLAIN ${effectiveSql}`;
  }

  const startedAt = Date.now();
  try {
    if (resolved.kind === "builtin-sqlite") {
      const allRows = sqliteDatabase.prepare(effectiveSql).all() as Array<Record<string, unknown>>;
      const capped = allRows.slice(0, MAX_DB_QUERY_ROWS).map(sanitizeDbRow);
      return {
        ok: true,
        connectionId: resolved.id,
        engine: "sqlite",
        columns: Object.keys(capped[0] ?? {}),
        rowCount: capped.length,
        truncated: allRows.length > MAX_DB_QUERY_ROWS,
        durationMs: Date.now() - startedAt,
        rows: capped,
      };
    }

    if (resolved.engine === "sqlite") {
      const pathCheck = resolveExternalSqlitePath(resolved.dsn);
      if (!pathCheck.ok) return pathCheck;
      const extDb = new Database(pathCheck.filePath, { readonly: true, fileMustExist: true });
      try {
        const allRows = extDb.prepare(effectiveSql).all() as Array<Record<string, unknown>>;
        const capped = allRows.slice(0, MAX_DB_QUERY_ROWS).map(sanitizeDbRow);
        return {
          ok: true,
          connectionId: resolved.id,
          engine: "sqlite",
          columns: Object.keys(capped[0] ?? {}),
          rowCount: capped.length,
          truncated: allRows.length > MAX_DB_QUERY_ROWS,
          durationMs: Date.now() - startedAt,
          rows: capped,
        };
      } finally {
        extDb.close();
      }
    }

    if (resolved.engine === "postgres") {
      const resultRows = await withPostgresClient(resolved.dsn, async (sql) => {
        return sql.begin("READ ONLY", async (tx) => {
          const rows = await tx.unsafe<Array<Record<string, unknown>>>(effectiveSql);
          return rows;
        });
      });
      const capped = resultRows.slice(0, MAX_DB_QUERY_ROWS).map(sanitizeDbRow);
      return {
        ok: true,
        connectionId: resolved.id,
        engine: "postgres",
        columns: Object.keys(capped[0] ?? {}),
        rowCount: capped.length,
        truncated: resultRows.length > MAX_DB_QUERY_ROWS,
        durationMs: Date.now() - startedAt,
        rows: capped,
      };
    }

    const mysqlRows = await withMysqlClient(resolved.dsn, async (conn) => {
      const [rows] = await conn.query(effectiveSql);
      if (!Array.isArray(rows)) return [] as Array<Record<string, unknown>>;
      return rows.map((r) => (typeof r === "object" && r !== null ? (r as Record<string, unknown>) : { value: r }));
    });
    const capped = mysqlRows.slice(0, MAX_DB_QUERY_ROWS).map(sanitizeDbRow);
    return {
      ok: true,
      connectionId: resolved.id,
      engine: "mysql",
      columns: Object.keys(capped[0] ?? {}),
      rowCount: capped.length,
      truncated: mysqlRows.length > MAX_DB_QUERY_ROWS,
      durationMs: Date.now() - startedAt,
      rows: capped,
    };
  } catch (error) {
    return { ok: false, error: sanitizeDatabaseError(error) };
  }
}
