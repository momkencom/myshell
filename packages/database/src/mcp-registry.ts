import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "./connection.js";
import { mcpDiscoveredTools, mcpServers, mcpToolExecutions, mcpToolVersions } from "./schema.js";

export type McpTransport = "streamable-http" | "sse" | "stdio";
export type McpServerStatus = "registered" | "connecting" | "ready" | "degraded" | "disconnected" | "disabled";

export interface RegisterMcpServerInput {
  userUid: string;
  name: string;
  transport: McpTransport;
  endpoint: string;
  stdioCommand?: string;
  stdioArgs?: string[];
  stdioCwd?: string;
  connectorId?: string;
  deviceId?: string;
  credentialRef?: string;
}

export interface DiscoveredMcpTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  permissions?: string[];
  executionTimeoutMs?: number;
}

function requiredText(value: string, field: string, max: number): string {
  const result = value.trim();
  if (!result || result.length > max) throw new Error("invalid-" + field);
  return result;
}

function validateEndpoint(raw: string): string {
  const value = requiredText(raw, "mcp-endpoint", 2048);
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("invalid-mcp-endpoint"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error("invalid-mcp-endpoint");
  }
  return url.toString();
}

function normalizeSchema(schema: Record<string, unknown>, label: string): string {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) throw new Error("invalid-" + label);
  if (schema.type !== "object") throw new Error("invalid-" + label + "-type");
  const json = JSON.stringify(schema);
  if (Buffer.byteLength(json, "utf8") > 128 * 1024) throw new Error(label + "-too-large");
  return json;
}

export function registerMcpServer(input: RegisterMcpServerInput) {
  const userUid = requiredText(input.userUid, "workspace", 128);
  const name = requiredText(input.name, "mcp-server-name", 120);
  if (!["streamable-http", "sse", "stdio"].includes(input.transport)) throw new Error("unsupported-mcp-transport");
  let endpoint: string;
  let stdioCommand: string | null = null;
  let stdioArgs: string[] | null = null;
  let stdioCwd: string | null = null;
  if (input.transport === "stdio") {
    stdioCommand = requiredText(input.stdioCommand ?? "", "stdio-command", 256);
    stdioArgs = Array.isArray(input.stdioArgs) ? input.stdioArgs : [];
    stdioCwd = input.stdioCwd?.trim() || null;
    endpoint = input.endpoint?.trim() || `stdio://${stdioCommand}`;
  } else {
    endpoint = validateEndpoint(input.endpoint);
  }
  const now = new Date().toISOString();
  const record = {
    id: randomUUID(),
    userUid,
    name,
    transport: input.transport,
    endpoint,
    stdioCommand,
    stdioArgs,
    stdioCwd,
    connectorId: input.connectorId?.trim() || null,
    deviceId: input.deviceId?.trim() || null,
    credentialRef: input.credentialRef?.trim() || null,
    status: "registered" as const,
    enabled: true,
    createdAt: now,
    updatedAt: now,
  };
  db.insert(mcpServers).values(record).run();
  return db.select({
    id: mcpServers.id,
    userUid: mcpServers.userUid,
    name: mcpServers.name,
    transport: mcpServers.transport,
    endpoint: mcpServers.endpoint,
    stdioCommand: mcpServers.stdioCommand,
    stdioArgs: mcpServers.stdioArgs,
    stdioCwd: mcpServers.stdioCwd,
    connectorId: mcpServers.connectorId,
    deviceId: mcpServers.deviceId,
    status: mcpServers.status,
    enabled: mcpServers.enabled,
    createdAt: mcpServers.createdAt,
    updatedAt: mcpServers.updatedAt,
  }).from(mcpServers).where(and(eq(mcpServers.userUid, userUid), eq(mcpServers.id, record.id))).get();
}

export function listMcpServers(userUid: string) {
  return db.select({
    id: mcpServers.id,
    name: mcpServers.name,
    transport: mcpServers.transport,
    endpoint: mcpServers.endpoint,
    stdioCommand: mcpServers.stdioCommand,
    stdioArgs: mcpServers.stdioArgs,
    stdioCwd: mcpServers.stdioCwd,
    connectorId: mcpServers.connectorId,
    deviceId: mcpServers.deviceId,
    protocolVersion: mcpServers.protocolVersion,
    status: mcpServers.status,
    enabled: mcpServers.enabled,
    lastHealthAt: mcpServers.lastHealthAt,
    lastDiscoveredAt: mcpServers.lastDiscoveredAt,
    createdAt: mcpServers.createdAt,
    updatedAt: mcpServers.updatedAt,
  }).from(mcpServers).where(eq(mcpServers.userUid, userUid)).orderBy(desc(mcpServers.updatedAt)).all();
}

export function setMcpServerStatus(userUid: string, serverId: string, status: McpServerStatus, protocolVersion?: string) {
  const now = new Date().toISOString();
  const updated = db.update(mcpServers).set({
    status,
    ...(protocolVersion ? { protocolVersion } : {}),
    lastHealthAt: now,
    updatedAt: now,
    ...(status === "disabled" ? { enabled: false, disabledAt: now } : {}),
  }).where(and(eq(mcpServers.userUid, userUid), eq(mcpServers.id, serverId))).run();
  return updated.changes === 1;
}

/** Atomically replace one server's discovered tool snapshot and preserve schema versions. */
export function refreshDiscoveredMcpTools(userUid: string, serverId: string, tools: DiscoveredMcpTool[]) {
  if (!Array.isArray(tools) || tools.length > 1000) throw new Error("invalid-mcp-tool-list");
  const now = new Date().toISOString();
  const normalized = tools.map((tool) => {
    const name = requiredText(tool.name, "mcp-tool-name", 128);
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name)) throw new Error("invalid-mcp-tool-name");
    const inputSchemaJson = normalizeSchema(tool.inputSchema, "mcp-input-schema");
    const outputSchemaJson = tool.outputSchema ? normalizeSchema(tool.outputSchema, "mcp-output-schema") : null;
    const version = createHash("sha256").update(inputSchemaJson + "\n" + (outputSchemaJson ?? "")).digest("hex").slice(0, 16);
    return {
      name,
      description: (tool.description ?? "").slice(0, 4000),
      inputSchema: JSON.parse(inputSchemaJson) as Record<string, unknown>,
      outputSchema: outputSchemaJson ? JSON.parse(outputSchemaJson) as Record<string, unknown> : null,
      permissions: Array.isArray(tool.permissions) ? [...new Set(tool.permissions.filter((v) => typeof v === "string").slice(0, 32))] : [],
      executionTimeoutMs: Math.max(100, Math.min(300000, Math.floor(tool.executionTimeoutMs ?? 30000))),
      version,
    };
  });
  if (new Set(normalized.map((tool) => tool.name)).size !== normalized.length) throw new Error("duplicate-mcp-tool-name");

  return db.transaction((tx) => {
    const server = tx.select({ id: mcpServers.id, connectorId: mcpServers.connectorId, deviceId: mcpServers.deviceId })
      .from(mcpServers).where(and(eq(mcpServers.userUid, userUid), eq(mcpServers.id, serverId))).get();
    if (!server) throw new Error("mcp-server-not-found");
    tx.update(mcpDiscoveredTools).set({ status: "unavailable", updatedAt: now })
      .where(and(eq(mcpDiscoveredTools.userUid, userUid), eq(mcpDiscoveredTools.serverId, serverId))).run();

    for (const tool of normalized) {
      const existing = tx.select().from(mcpDiscoveredTools)
        .where(and(eq(mcpDiscoveredTools.userUid, userUid), eq(mcpDiscoveredTools.serverId, serverId), eq(mcpDiscoveredTools.name, tool.name))).get();
      const toolId = existing?.id ?? randomUUID();
      const values = {
        id: toolId,
        userUid,
        serverId,
        connectorId: server.connectorId,
        deviceId: server.deviceId,
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        outputSchema: tool.outputSchema,
        version: tool.version,
        status: "available",
        enabled: existing?.enabled ?? false,
        risk: existing?.risk ?? "unknown",
        permissions: tool.permissions,
        executionTimeoutMs: tool.executionTimeoutMs,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        lastDiscoveredAt: now,
      };
      if (existing) tx.update(mcpDiscoveredTools).set(values).where(eq(mcpDiscoveredTools.id, toolId)).run();
      else tx.insert(mcpDiscoveredTools).values(values).run();
      tx.insert(mcpToolVersions).values({
        id: randomUUID(),
        userUid,
        toolId,
        version: tool.version,
        inputSchema: tool.inputSchema,
        outputSchema: tool.outputSchema,
        createdAt: now,
      }).onConflictDoNothing().run();
    }
    tx.update(mcpServers).set({ status: "ready", lastDiscoveredAt: now, lastHealthAt: now, updatedAt: now })
      .where(and(eq(mcpServers.userUid, userUid), eq(mcpServers.id, serverId))).run();
    return tx.select().from(mcpDiscoveredTools)
      .where(and(eq(mcpDiscoveredTools.userUid, userUid), eq(mcpDiscoveredTools.serverId, serverId))).all();
  });
}

export function listDiscoveredMcpTools(userUid: string, serverId?: string) {
  const where = serverId
    ? and(eq(mcpDiscoveredTools.userUid, userUid), eq(mcpDiscoveredTools.serverId, serverId))
    : eq(mcpDiscoveredTools.userUid, userUid);
  return db.select().from(mcpDiscoveredTools).where(where).orderBy(desc(mcpDiscoveredTools.lastDiscoveredAt)).all();
}

export function recordMcpToolExecution(input: {
  id?: string;
  userUid: string;
  serverId: string;
  toolId: string;
  deviceId?: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled" | "timed_out";
  argumentsRedacted: Record<string, unknown>;
  resultRedacted?: Record<string, unknown>;
  errorCode?: string;
  durationMs?: number;
  startedAt?: string;
  completedAt?: string;
}) {
  const args = JSON.stringify(input.argumentsRedacted);
  const result = input.resultRedacted === undefined ? null : JSON.stringify(input.resultRedacted);
  if (Buffer.byteLength(args, "utf8") > 128 * 1024 || (result && Buffer.byteLength(result, "utf8") > 512 * 1024)) {
    throw new Error("mcp-execution-record-too-large");
  }
  const id = input.id ?? randomUUID();
  db.insert(mcpToolExecutions).values({
    id,
    userUid: input.userUid,
    serverId: input.serverId,
    toolId: input.toolId,
    deviceId: input.deviceId ?? null,
    status: input.status,
    argumentsRedacted: input.argumentsRedacted,
    resultRedacted: input.resultRedacted ?? null,
    errorCode: input.errorCode?.slice(0, 128) ?? null,
    durationMs: input.durationMs === undefined ? null : Math.max(0, Math.floor(input.durationMs)),
    startedAt: input.startedAt ?? new Date().toISOString(),
    completedAt: input.completedAt ?? null,
  }).onConflictDoUpdate({
    target: mcpToolExecutions.id,
    set: {
      status: input.status,
      argumentsRedacted: input.argumentsRedacted,
      resultRedacted: input.resultRedacted ?? null,
      errorCode: input.errorCode?.slice(0, 128) ?? null,
      durationMs: input.durationMs === undefined ? null : Math.max(0, Math.floor(input.durationMs)),
      completedAt: input.completedAt ?? null,
    },
    // Execution state is monotonic: late worker callbacks cannot overwrite terminal states.
    where: inArray(mcpToolExecutions.status, ["queued", "running"]),
  }).run();
  return id;
}

/** Claims queued work exactly once; cancelled or already-started work cannot reach the provider. */
export function startMcpToolExecution(input: { id: string; userUid: string; serverId: string; startedAt?: string }) {
  const result = db.update(mcpToolExecutions).set({
    status: "running",
    startedAt: input.startedAt ?? new Date().toISOString(),
  }).where(and(
    eq(mcpToolExecutions.id, input.id),
    eq(mcpToolExecutions.userUid, input.userUid),
    eq(mcpToolExecutions.serverId, input.serverId),
    eq(mcpToolExecutions.status, "queued"),
  )).run();
  return result.changes === 1;
}

/** Atomically transitions only an in-flight execution to a terminal state. */
export function transitionMcpToolExecution(input: {
  id: string;
  userUid: string;
  serverId: string;
  status: "completed" | "failed" | "cancelled" | "timed_out";
  argumentsRedacted: Record<string, unknown>;
  resultRedacted?: Record<string, unknown>;
  errorCode?: string;
  durationMs?: number;
  completedAt?: string;
}) {
  const args = JSON.stringify(input.argumentsRedacted);
  const resultJson = input.resultRedacted === undefined ? null : JSON.stringify(input.resultRedacted);
  if (Buffer.byteLength(args, "utf8") > 128 * 1024 || (resultJson && Buffer.byteLength(resultJson, "utf8") > 512 * 1024)) {
    throw new Error("mcp-execution-record-too-large");
  }
  const result = db.update(mcpToolExecutions).set({
    status: input.status,
    argumentsRedacted: input.argumentsRedacted,
    resultRedacted: input.resultRedacted ?? null,
    errorCode: input.errorCode?.slice(0, 128) ?? null,
    durationMs: input.durationMs === undefined ? null : Math.max(0, Math.floor(input.durationMs)),
    completedAt: input.completedAt ?? new Date().toISOString(),
  }).where(and(
    eq(mcpToolExecutions.id, input.id),
    eq(mcpToolExecutions.userUid, input.userUid),
    eq(mcpToolExecutions.serverId, input.serverId),
    inArray(mcpToolExecutions.status, ["queued", "running"]),
  )).run();
  return result.changes === 1;
}

export function setDiscoveredMcpToolPolicy(input: {
  userUid: string;
  serverId: string;
  toolId: string;
  enabled: boolean;
  risk: "unknown" | "read" | "write" | "destructive";
}) {
  const updated = db.update(mcpDiscoveredTools).set({
    enabled: input.enabled,
    risk: input.risk,
    updatedAt: new Date().toISOString(),
  }).where(and(
    eq(mcpDiscoveredTools.userUid, input.userUid),
    eq(mcpDiscoveredTools.serverId, input.serverId),
    eq(mcpDiscoveredTools.id, input.toolId),
  )).run();
  if (updated.changes !== 1) return null;
  return db.select().from(mcpDiscoveredTools).where(and(
    eq(mcpDiscoveredTools.userUid, input.userUid),
    eq(mcpDiscoveredTools.serverId, input.serverId),
    eq(mcpDiscoveredTools.id, input.toolId),
  )).get() ?? null;
}

export function getDiscoveredMcpToolForExecution(userUid: string, serverId: string, toolId: string) {
  return db.select({ tool: mcpDiscoveredTools, server: mcpServers })
    .from(mcpDiscoveredTools).innerJoin(mcpServers, eq(mcpDiscoveredTools.serverId, mcpServers.id))
    .where(and(
      eq(mcpDiscoveredTools.userUid, userUid),
      eq(mcpDiscoveredTools.serverId, serverId),
      eq(mcpDiscoveredTools.id, toolId),
      eq(mcpServers.userUid, userUid),
    )).get();
}

export function listMcpToolExecutions(userUid: string, serverId: string, limit = 50) {
  return db.select().from(mcpToolExecutions)
    .where(and(eq(mcpToolExecutions.userUid, userUid), eq(mcpToolExecutions.serverId, serverId)))
    .orderBy(desc(mcpToolExecutions.startedAt)).limit(Math.max(1, Math.min(100, Math.floor(limit)))).all();
}


export function listEnabledRemoteReadOnlyMcpTools(userUid: string) {
  return db.select({ tool: mcpDiscoveredTools, server: mcpServers })
    .from(mcpDiscoveredTools).innerJoin(mcpServers, eq(mcpDiscoveredTools.serverId, mcpServers.id))
    .where(and(
      eq(mcpDiscoveredTools.userUid, userUid),
      eq(mcpServers.userUid, userUid),
      eq(mcpDiscoveredTools.enabled, true),
      eq(mcpDiscoveredTools.risk, "read"),
      eq(mcpDiscoveredTools.status, "available"),
      eq(mcpServers.enabled, true),
      eq(mcpServers.status, "ready"),
    )).all();
}

export function listEnabledRemoteWriteMcpTools(userUid: string) {
  return db.select({ tool: mcpDiscoveredTools, server: mcpServers })
    .from(mcpDiscoveredTools).innerJoin(mcpServers, eq(mcpDiscoveredTools.serverId, mcpServers.id))
    .where(and(
      eq(mcpDiscoveredTools.userUid, userUid),
      eq(mcpServers.userUid, userUid),
      eq(mcpDiscoveredTools.enabled, true),
      inArray(mcpDiscoveredTools.risk, ["write", "destructive"]),
      eq(mcpDiscoveredTools.status, "available"),
      eq(mcpServers.enabled, true),
      eq(mcpServers.status, "ready"),
    )).all();
}
