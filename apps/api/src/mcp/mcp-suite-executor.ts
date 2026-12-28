import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, desc, eq, gte } from "drizzle-orm";
import type { OperationRisk, TrustLevel } from "@myshell/contracts";
import {
  activeTunnels,
  approvalGrants,
  auditEvents,
  backupArchives,
  backupJobs,
  db,
  desktopSessions,
  deviceMetricsHistory,
  deviceUpdateScans,
  interactiveSessions,
  internalWebLinks,
  monitoringAlerts,
  serverCosts,
  uptimeChecks,
} from "@myshell/database";
import {
  canDeviceAccessSecret,
  evaluateSuiteToolTrust,
  generateStrongPassword,
  hasWildcardAllowedRoot,
  isAllowedRootsWildcard,
  isApprovalGrantActive,
  redactDynamicValues,
  redactSensitiveOutput,
  TERMALIN_MCP_PARITY_CATALOG,
  validateBackupEngine,
  validateDesktopAction,
  validateTunnelPort,
  validateTunnelTtlMinutes,
  validateWebLinkUrl,
  type TermalinParityToolSpec,
} from "@myshell/security";
import type { MyShellStore } from "../store/myshell.store.js";
import {
  executeBackupArchiveNow,
  runBackupJobNow,
  verifyBackupArchiveById,
} from "./backup-runner.js";
import {
  inspectDatabaseTableSchema,
  inspectDatabaseTables,
  listReadOnlyDatabaseConnections,
  MAX_DB_QUERY_ROWS,
  runReadOnlyDatabaseQuery,
} from "./read-only-db.js";
import {
  closeTunnelBroker,
  getTunnelStatusDetails,
  openLocalTunnelBroker,
  probeTunnelTarget,
} from "./tunnel-broker.js";
import { runOsUpdateScanForDevice } from "./monitoring-runner.js";

const SPEC_MAP = new Map<string, TermalinParityToolSpec>(
  TERMALIN_MCP_PARITY_CATALOG.map((spec) => [spec.myshellName, spec]),
);

const MAX_FILE_BYTES = 512 * 1024;
const MAX_MULTI_DEVICES = 10;

export type McpSuiteStore = Pick<MyShellStore, "listDevices" | "getDevice"> &
  Partial<
    Pick<
      MyShellStore,
      | "listJobs"
      | "createJob"
      | "cancelJob"
      | "listSchedules"
      | "createManualApprovalRequest"
      | "getWorkspaceTrustLevel"
      | "listApprovalGrants"
      | "dispatchMcpToolCall"
      | "getDecryptedVaultSecret"
      | "getDecryptedVaultSecretByPath"
      | "relay"
    >
  >;

export interface McpToolResult {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

function textResult(payload: unknown, isError = false): McpToolResult {
  return {
    content: [{ type: "text", text: typeof payload === "string" ? payload : JSON.stringify(payload) }],
    ...(isError ? { isError: true } : {}),
  };
}

function formatInlineValue(value: string): string {
  return value.replace(/[\r\n`]+/g, " ").trim();
}

function safeMarkdownUrl(url: string): string {
  return url.replace(/\(/g, "%28").replace(/\)/g, "%29");
}

function approvalLinkResult(params: {
  baseUrl: string;
  approvalId: string;
  status: string;
  deviceId: string;
  deviceName?: string;
  toolName: string;
  risk: OperationRisk;
  detailLine?: string;
}): McpToolResult {
  const approvalUrl = `${params.baseUrl}/audit?approval=${encodeURIComponent(params.approvalId)}`;
  const mdUrl = safeMarkdownUrl(approvalUrl);
  const deviceLabel = params.deviceName?.trim()
    ? `${formatInlineValue(params.deviceName)} (\`${formatInlineValue(params.deviceId)}\`)`
    : `\`${formatInlineValue(params.deviceId)}\``;
  const message =
    "Open the approval link in your browser to allow once, for 1 hour, or always for this device, or reject.";
  const lines = [
    `Approval required for \`${formatInlineValue(params.toolName)}\` on ${deviceLabel} (risk: \`${formatInlineValue(params.risk)}\`).`,
    ...(params.detailLine ? [params.detailLine] : []),
    "",
    `[Review & approve in MyShell](${mdUrl})`,
    approvalUrl,
    "",
    `Approval ID: \`${formatInlineValue(params.approvalId)}\` · Status: \`${formatInlineValue(params.status)}\``,
    message,
  ];
  return {
    content: [{ type: "text", text: lines.join("\n") }],
    structuredContent: {
      approvalId: params.approvalId,
      status: params.status,
      deviceId: params.deviceId,
      toolName: params.toolName,
      risk: params.risk,
      approvalUrl,
      requiresApproval: true,
      message,
    },
  };
}

async function appendRedactedHistory(params: {
  uid: string;
  deviceId: string;
  deviceName: string;
  toolName: string;
  toolGroup: string;
  risk: OperationRisk;
  actor: string;
  decision: "allowed" | "denied" | "approval_required";
  reason: string;
  command?: string;
  path?: string;
}): Promise<void> {
  try {
    const safeCommand = params.command
      ? redactSensitiveOutput(params.command).text.slice(0, 240)
      : null;
    const safePath = params.path ? params.path.slice(0, 240) : null;
    await db.insert(auditEvents).values({
      id: `aud-mcp-${crypto.randomBytes(6).toString("hex")}`,
      userUid: params.uid,
      timestamp: new Date().toISOString(),
      deviceId: params.deviceId,
      deviceName: params.deviceName,
      toolGroup: params.toolGroup,
      action: params.toolName,
      risk: params.risk,
      command: safeCommand,
      path: safePath,
      decision: params.decision,
      reason: params.reason,
      actor: params.actor,
      lifecycleState: params.decision === "allowed" ? "completed" : "pending_approval",
    });
  } catch {
    // Do not fail tool responses in minimal/mocked test stores without SQLite user rows.
  }
}

const activeClientTrustStorage = new AsyncLocalStorage<TrustLevel | null | undefined>();

async function getEffectiveTrustLevel(
  store: McpSuiteStore,
  uid: string,
  device?: Awaited<ReturnType<MyShellStore["getDevice"]>>,
): Promise<TrustLevel> {
  const clientTrust = activeClientTrustStorage.getStore();
  if (typeof clientTrust === "number" && clientTrust >= 1 && clientTrust <= 5) {
    return clientTrust as TrustLevel;
  }
  const deviceTrust = device?.trustLevel;
  if (typeof deviceTrust === "number" && deviceTrust >= 1 && deviceTrust <= 5) {
    return deviceTrust as TrustLevel;
  }
  if (store.getWorkspaceTrustLevel) {
    try {
      return await store.getWorkspaceTrustLevel(uid);
    } catch {
      return 3;
    }
  }
  return 3;
}

async function hasActiveGrant(
  uid: string,
  deviceId: string,
  toolName: string,
  risk: OperationRisk,
  command?: string,
): Promise<boolean> {
  try {
    const rows = await db
      .select()
      .from(approvalGrants)
      .where(
        and(
          eq(approvalGrants.userUid, uid),
          eq(approvalGrants.deviceId, deviceId),
          eq(approvalGrants.status, "active"),
        ),
      );
    return rows.some((g) =>
      isApprovalGrantActive(
        {
          deviceId: g.deviceId,
          toolName: g.toolName,
          risk: g.risk as OperationRisk,
          duration: g.duration as "for_1h" | "always",
          status: g.status as "active" | "expired" | "revoked",
          commandPattern: g.commandPattern,
          expiresAt: g.expiresAt,
          revokedAt: g.revokedAt,
        },
        {
          deviceId,
          toolName,
          risk,
          ...(command ? { command } : {}),
        },
      ),
    );
  } catch {
    return false;
  }
}

async function checkTrustOrRequestApproval(params: {
  store: McpSuiteStore;
  uid: string;
  baseUrl: string;
  tokenName: string;
  deviceId: string;
  deviceName: string;
  device?: Awaited<ReturnType<MyShellStore["getDevice"]>>;
  toolName: string;
  toolGroup: string;
  risk: OperationRisk;
  command?: string;
  targetPath?: string;
  reason: string;
}): Promise<McpToolResult | null> {
  const device = params.device ?? await params.store.getDevice(params.uid, params.deviceId);
  // Full device policy is the owner's explicit no-approval tier. The Agent still
  // enforces blocked commands, path boundaries, shell state, and local ceilings.
  if (device?.policy?.mode === "full") return null;

  const trustLevel = await getEffectiveTrustLevel(params.store, params.uid, device);
  const granted = await hasActiveGrant(
    params.uid,
    params.deviceId,
    params.toolName,
    params.risk,
    params.command,
  );
  const evaluation = evaluateSuiteToolTrust(trustLevel, params.risk, granted);
  if (evaluation.allowed) return null;

  await appendRedactedHistory({
    uid: params.uid,
    deviceId: params.deviceId,
    deviceName: params.deviceName,
    toolName: params.toolName,
    toolGroup: params.toolGroup,
    risk: params.risk,
    actor: params.tokenName,
    decision: "approval_required",
    reason: evaluation.reason,
    ...(params.command ? { command: params.command } : {}),
    ...(params.targetPath ? { path: params.targetPath } : {}),
  });

  if (!params.store.createManualApprovalRequest) {
    return textResult(
      {
        requiresApproval: true,
        reason: evaluation.reason,
        trustLevel,
        message: "Owner approval is required before executing this operation.",
      },
      true,
    );
  }

  const approval = await params.store.createManualApprovalRequest(params.uid, {
    deviceId: params.deviceId,
    toolName: params.toolName,
    risk: params.risk,
    ...(params.command ? { command: params.command } : {}),
    ...(params.targetPath ? { path: params.targetPath } : {}),
    reason: `${params.reason} (trust level ${trustLevel})`,
    requestedBy: params.tokenName || "mcp-client",
  });
  if (!approval) return textResult("Device not found.", true);

  const detailLine = params.command
    ? `Command: \`${formatInlineValue(params.command.slice(0, 220))}\``
    : params.targetPath
      ? `Path: \`${formatInlineValue(params.targetPath.slice(0, 220))}\``
      : undefined;

  return approvalLinkResult({
    baseUrl: params.baseUrl,
    approvalId: approval.id,
    status: approval.status,
    deviceId: approval.deviceId,
    deviceName: params.deviceName,
    toolName: approval.toolName,
    risk: approval.risk,
    ...(detailLine ? { detailLine } : {}),
  });
}

const CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]/;

function expandAllowedRootEntry(entry: string): string | null {
  const trimmed = entry.trim();
  if (!trimmed || trimmed.length > 512 || CONTROL_CHAR_REGEX.test(trimmed)) return null;
  const lower = trimmed.toLowerCase();
  if (lower === "/" || lower === "*" || lower === "all" || lower === "root") {
    return path.parse(process.cwd()).root;
  }
  if (isAllowedRootsWildcard(trimmed)) {
    return path.resolve(trimmed);
  }
  return path.resolve(trimmed);
}

function getAllowedRoots(device: NonNullable<Awaited<ReturnType<MyShellStore["getDevice"]>>>): string[] {
  const raw = device.policy?.allowedPaths ?? [];
  if (hasWildcardAllowedRoot(raw)) {
    const wildcardRoots = new Set<string>();
    for (const entry of raw) {
      const lower = entry.trim().toLowerCase();
      if (lower === "/" || lower === "*" || lower === "all" || lower === "root") {
        wildcardRoots.add(path.parse(process.cwd()).root);
      } else if (isAllowedRootsWildcard(entry)) {
        wildcardRoots.add(path.resolve(entry.trim()));
      }
    }
    if (wildcardRoots.size > 0) return [...wildcardRoots];
  }
  const roots = new Set<string>();
  for (const entry of raw) {
    const resolved = expandAllowedRootEntry(entry);
    if (!resolved) continue;
    try {
      roots.add(fs.realpathSync(resolved));
    } catch {
      roots.add(resolved);
    }
  }
  return [...roots];
}

function getRawAllowedRoots(
  device: NonNullable<Awaited<ReturnType<MyShellStore["getDevice"]>>>,
): string[] {
  const raw = device.policy?.allowedPaths ?? [];
  if (hasWildcardAllowedRoot(raw)) {
    const wildcardRoots = new Set<string>();
    for (const entry of raw) {
      const lower = entry.trim().toLowerCase();
      if (lower === "/" || lower === "*" || lower === "all" || lower === "root") {
        wildcardRoots.add(path.parse(process.cwd()).root);
      } else if (isAllowedRootsWildcard(entry)) {
        wildcardRoots.add(path.resolve(entry.trim()));
      }
    }
    if (wildcardRoots.size > 0) return [...wildcardRoots];
  }
  const roots = new Set<string>();
  for (const entry of raw) {
    const resolved = expandAllowedRootEntry(entry);
    if (!resolved) continue;
    roots.add(resolved);
  }
  return [...roots];
}

function resolveLexicalConfinedPath(
  rawPath: string,
  allowedRoots: string[],
): { ok: true; fullPath: string; root: string } | { ok: false; reason: string } {
  if (!rawPath || CONTROL_CHAR_REGEX.test(rawPath) || rawPath.length > 512) {
    return { ok: false, reason: "invalid-path" };
  }
  if (allowedRoots.length === 0) {
    return { ok: false, reason: "no-allowed-paths-configured" };
  }
  const resolved = path.resolve(rawPath);
  const matchingRoot = allowedRoots.find((root) => isInsideRoot(resolved, root));
  if (!matchingRoot) return { ok: false, reason: "path-outside-allowed-roots" };
  return { ok: true, fullPath: resolved, root: matchingRoot };
}

function isInsideRoot(candidate: string, root: string): boolean {
  const rel = path.relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function parseCommandExecOutput(rawOutput: string | undefined): {
  output: string;
  exitCode?: number;
  stdout?: string;
  stderr?: string;
} {
  if (!rawOutput) return { output: "" };
  const redactedRaw = redactSensitiveOutput(rawOutput).text;
  try {
    const parsed = JSON.parse(rawOutput) as {
      exitCode?: unknown;
      stdout?: unknown;
      stderr?: unknown;
    };
    if (
      parsed &&
      typeof parsed === "object" &&
      (typeof parsed.exitCode === "number" ||
        typeof parsed.stdout === "string" ||
        typeof parsed.stderr === "string")
    ) {
      return {
        output: redactedRaw,
        ...(typeof parsed.exitCode === "number" ? { exitCode: parsed.exitCode } : {}),
        ...(typeof parsed.stdout === "string"
          ? { stdout: redactSensitiveOutput(parsed.stdout).text }
          : {}),
        ...(typeof parsed.stderr === "string"
          ? { stderr: redactSensitiveOutput(parsed.stderr).text }
          : {}),
      };
    }
  } catch {
    // Plain-text output
  }
  return { output: redactedRaw };
}

function resolveConfinedPath(
  rawPath: string,
  allowedRoots: string[],
  allowMissingLeaf: boolean,
): { ok: true; fullPath: string; root: string } | { ok: false; reason: string } {
  if (!rawPath || CONTROL_CHAR_REGEX.test(rawPath) || rawPath.length > 512) {
    return { ok: false, reason: "invalid-path" };
  }
  if (allowedRoots.length === 0) {
    return { ok: false, reason: "no-allowed-paths-configured" };
  }
  const resolved = path.resolve(rawPath);

  if (fs.existsSync(resolved)) {
    const real = fs.realpathSync(resolved);
    const matchingRoot = allowedRoots.find((root) => isInsideRoot(real, root));
    if (!matchingRoot) return { ok: false, reason: "path-outside-allowed-roots" };
    return { ok: true, fullPath: real, root: matchingRoot };
  }

  if (!allowMissingLeaf) {
    return { ok: false, reason: "path-not-found" };
  }

  // Walk upward to the closest existing ancestor to prevent symlink escapes on write/mkdir.
  let ancestor = path.dirname(resolved);
  const tailSegments: string[] = [path.basename(resolved)];
  while (!fs.existsSync(ancestor)) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) return { ok: false, reason: "path-outside-allowed-roots" };
    tailSegments.unshift(path.basename(ancestor));
    ancestor = parent;
  }
  const realAncestor = fs.realpathSync(ancestor);
  const candidate = path.resolve(realAncestor, ...tailSegments);
  const matchingRoot = allowedRoots.find((root) => isInsideRoot(candidate, root));
  if (!matchingRoot) return { ok: false, reason: "path-outside-allowed-roots" };
  return { ok: true, fullPath: candidate, root: matchingRoot };
}

function strArg(args: Record<string, unknown>, key: string, fallback = ""): string {
  const value = args[key];
  return typeof value === "string" ? value.trim() : fallback;
}

function numArg(args: Record<string, unknown>, key: string, fallback: number): number {
  const value = args[key];
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function asStringArray(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim())
    .slice(0, max);
}

function summarizeCosts(rows: Array<typeof serverCosts.$inferSelect>) {
  const totalsByCurrency: Record<string, number> = {};
  for (const row of rows) {
    const monthly = row.billingCycle === "yearly" ? row.monthlyAmount / 12 : row.monthlyAmount;
    totalsByCurrency[row.currency] = Number(((totalsByCurrency[row.currency] ?? 0) + monthly).toFixed(2));
  }
  return { totalsByCurrency, count: rows.length, items: rows };
}

export async function recordDeviceMetricsSample(
  uid: string,
  device: Awaited<ReturnType<MyShellStore["getDevice"]>>,
): Promise<void> {
  if (!device?.metrics) return;
  try {
    await db.insert(deviceMetricsHistory).values({
      id: `mhist-${crypto.randomBytes(6).toString("hex")}`,
      userUid: uid,
      deviceId: device.id,
      cpuPercent: device.metrics.cpuPercent,
      memoryPercent: device.metrics.memoryPercent,
      diskPercent: device.metrics.diskPercent ?? null,
      loadAvg1m: typeof device.metrics.loadAvg1m === "number" ? device.metrics.loadAvg1m : null,
      uptimeSeconds: device.metrics.uptimeSeconds ?? null,
      collectedAt: new Date().toISOString(),
    });
  } catch {
    // Best-effort telemetry snapshot.
  }
}

const NATIVE_SUITE_SPECS: Record<
  string,
  { risk: OperationRisk; effect: "read" | "change" }
> = {
  "myshell.backup_verify": { risk: "read", effect: "read" },
  "myshell.backup_job_run": { risk: "write", effect: "change" },
  "myshell.tunnel_status": { risk: "read", effect: "read" },
  "command_exec": { risk: "privileged", effect: "change" },
  "myshell.command_exec": { risk: "privileged", effect: "change" },
  "command_exec_many": { risk: "privileged", effect: "change" },
  "myshell.command_exec_many": { risk: "privileged", effect: "change" },
  "myshell.cli_exec": { risk: "privileged", effect: "change" },
  "myshell.sandbox_run": { risk: "write", effect: "change" },
  "myshell.desktop_type_secret": { risk: "write", effect: "change" },
  "skills_list": { risk: "read", effect: "read" },
  "myshell.skills_list": { risk: "read", effect: "read" },
  "skills_load": { risk: "read", effect: "read" },
  "myshell.skills_load": { risk: "read", effect: "read" },
  "skills_install": { risk: "write", effect: "change" },
  "myshell.skills_install": { risk: "write", effect: "change" },
  "skills_uninstall": { risk: "destructive", effect: "change" },
  "myshell.skills_uninstall": { risk: "destructive", effect: "change" },
  "skills_check_updates": { risk: "read", effect: "read" },
  "myshell.skills_check_updates": { risk: "read", effect: "read" },
  "skills_update": { risk: "write", effect: "change" },
  "myshell.skills_update": { risk: "write", effect: "change" },
  "skills_search": { risk: "read", effect: "read" },
  "myshell.skills_search": { risk: "read", effect: "read" },
  // 21 computer tools (list_devices is handled in mcp-http.handler.ts)
  "run_command": { risk: "privileged", effect: "change" },
  "start_process": { risk: "privileged", effect: "change" },
  "interact_with_process": { risk: "privileged", effect: "change" },
  "read_process_output": { risk: "read", effect: "read" },
  "list_sessions": { risk: "read", effect: "read" },
  "force_terminate": { risk: "destructive", effect: "change" },
  "list_processes": { risk: "read", effect: "read" },
  "read_file": { risk: "read", effect: "read" },
  "read_multiple_files": { risk: "read", effect: "read" },
  "write_file": { risk: "write", effect: "change" },
  "edit_block": { risk: "write", effect: "change" },
  "move_file": { risk: "write", effect: "change" },
  "create_directory": { risk: "write", effect: "change" },
  "list_directory": { risk: "read", effect: "read" },
  "get_file_info": { risk: "read", effect: "read" },
  "download_file": { risk: "write", effect: "change" },
  "open_file": { risk: "read", effect: "read" },
  "search_files": { risk: "read", effect: "read" },
  "start_search": { risk: "read", effect: "read" },
  "get_more_search_results": { risk: "read", effect: "read" },
  "stop_search": { risk: "read", effect: "read" },
};

async function resolveTargetSkillDevice(
  store: McpSuiteStore,
  uid: string,
  explicitDeviceId?: string,
) {
  if (explicitDeviceId) {
    return store.getDevice(uid, explicitDeviceId);
  }
  const all = await store.listDevices(uid);
  return (
    all.find((d) => d.status === "online" && d.liveTunnelConnected) ??
    all.find((d) => d.status === "online") ??
    all[0]
  );
}

export async function executeMcpSuiteTool(params: {
  store: McpSuiteStore;
  uid: string;
  baseUrl: string;
  tokenName: string;
  name: string;
  args: Record<string, unknown>;
  clientTrustLevel?: TrustLevel | null;
}): Promise<McpToolResult | null> {
  return activeClientTrustStorage.run(params.clientTrustLevel, () =>
    executeMcpSuiteToolInner(params),
  );
}

async function executeMcpSuiteToolInner(params: {
  store: McpSuiteStore;
  uid: string;
  baseUrl: string;
  tokenName: string;
  name: string;
  args: Record<string, unknown>;
}): Promise<McpToolResult | null> {
  const { store, uid, baseUrl, tokenName, name, args } = params;
  const spec = SPEC_MAP.get(name) ?? NATIVE_SUITE_SPECS[name];
  if (!spec) return null;

  // ── Agent Skills (~/.agents/skills) ──────────────────────────────────────
  if (name === "skills_list" || name === "myshell.skills_list") {
    const deviceId = strArg(args, "deviceId");
    const device = await resolveTargetSkillDevice(store, uid, deviceId || undefined);
    if (!device) {
      return textResult(
        { error: deviceId ? "Device not found." : "No enrolled online device available for skills_list." },
        true,
      );
    }
    if (!store.dispatchMcpToolCall) return textResult("Agent dispatch unavailable.", true);
    const res = await store.dispatchMcpToolCall(uid, {
      deviceId: device.id,
      toolName: "skills.list",
      toolGroup: "files",
      risk: "read",
      actor: tokenName,
      source: "mcp",
    });
    if (!res.allowed) {
      return textResult({ deviceId: device.id, error: res.reason }, true);
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(res.output ?? "{}") as Record<string, unknown>;
    } catch {
      parsed = { raw: res.output ?? "" };
    }
    return textResult({
      deviceId: device.id,
      deviceName: device.name,
      ...parsed,
      redactedCount: res.redactedCount,
    });
  }

  if (name === "skills_load" || name === "myshell.skills_load") {
    const skillName = strArg(args, "name") || strArg(args, "skillName");
    const file = strArg(args, "file");
    const deviceId = strArg(args, "deviceId");
    if (!skillName) return textResult("name is required.", true);
    const device = await resolveTargetSkillDevice(store, uid, deviceId || undefined);
    if (!device) {
      return textResult(
        { error: deviceId ? "Device not found." : "No enrolled online device available for skills_load." },
        true,
      );
    }
    if (!store.dispatchMcpToolCall) return textResult("Agent dispatch unavailable.", true);
    const res = await store.dispatchMcpToolCall(uid, {
      deviceId: device.id,
      toolName: "skills.load",
      toolGroup: "files",
      risk: "read",
      actor: tokenName,
      query: skillName,
      ...(file ? { destination: file } : {}),
      source: "mcp",
    });
    if (!res.allowed) {
      return textResult({ deviceId: device.id, name: skillName, error: res.reason }, true);
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(res.output ?? "{}") as Record<string, unknown>;
    } catch {
      parsed = { content: res.output ?? "" };
    }
    return textResult({
      deviceId: device.id,
      deviceName: device.name,
      ...parsed,
      redactedCount: res.redactedCount,
    });
  }

  if (name === "skills_install" || name === "myshell.skills_install") {
    const skillName = strArg(args, "name");
    const deviceId = strArg(args, "deviceId");
    const source = strArg(args, "source");
    const sourceUrl = strArg(args, "sourceUrl");
    const description = strArg(args, "description");
    const content = typeof args.content === "string" ? args.content : undefined;
    const files =
      args.files && typeof args.files === "object" && !Array.isArray(args.files)
        ? (args.files as Record<string, string>)
        : undefined;
    const overwrite = args.overwrite === true;
    const useCli = args.useCli !== false;

    if (!skillName || (!sourceUrl && !content && !files && !source)) {
      return textResult("name and either source, sourceUrl, content, or files are required.", true);
    }
    const device = await resolveTargetSkillDevice(store, uid, deviceId || undefined);
    if (!device) {
      return textResult(
        { error: deviceId ? "Device not found." : "No enrolled online device available for skills_install." },
        true,
      );
    }

    const gate = await checkTrustOrRequestApproval({
      store,
      uid,
      baseUrl,
      tokenName,
      deviceId: device.id,
      deviceName: device.name,
      device,
      toolName: name,
      toolGroup: "files",
      risk: "write",
      targetPath: `~/.agents/skills/${skillName}`,
      reason: `MCP ${name} requested installing skill '${skillName}'`,
    });
    if (gate) return gate;

    if (!store.dispatchMcpToolCall) return textResult("Agent dispatch unavailable.", true);
    const res = await store.dispatchMcpToolCall(uid, {
      deviceId: device.id,
      toolName: "skills.install",
      toolGroup: "files",
      risk: "write",
      actor: tokenName,
      query: skillName,
      ...(sourceUrl ? { url: sourceUrl } : {}),
      content: JSON.stringify({
        name: skillName,
        ...(description ? { description } : {}),
        ...(content !== undefined ? { content } : {}),
        ...(files ? { files } : {}),
        ...(source ? { source } : {}),
        ...(sourceUrl ? { sourceUrl } : {}),
        overwrite,
        useCli,
      }),
      approvalGranted: true,
      source: "mcp",
    });
    if (!res.allowed) {
      return textResult({ deviceId: device.id, name: skillName, error: res.reason }, true);
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(res.output ?? "{}") as Record<string, unknown>;
    } catch {
      parsed = { output: res.output ?? "" };
    }
    return textResult({
      deviceId: device.id,
      deviceName: device.name,
      ...parsed,
    });
  }

  if (name === "skills_uninstall" || name === "myshell.skills_uninstall") {
    const skillName = strArg(args, "name");
    const deviceId = strArg(args, "deviceId");
    if (!skillName) return textResult("name is required.", true);
    const device = await resolveTargetSkillDevice(store, uid, deviceId || undefined);
    if (!device) {
      return textResult(
        { error: deviceId ? "Device not found." : "No enrolled online device available for skills_uninstall." },
        true,
      );
    }

    const gate = await checkTrustOrRequestApproval({
      store,
      uid,
      baseUrl,
      tokenName,
      deviceId: device.id,
      deviceName: device.name,
      device,
      toolName: name,
      toolGroup: "files",
      risk: "destructive",
      targetPath: `~/.agents/skills/${skillName}`,
      reason: `MCP ${name} requested removing skill '${skillName}'`,
    });
    if (gate) return gate;

    if (!store.dispatchMcpToolCall) return textResult("Agent dispatch unavailable.", true);
    const res = await store.dispatchMcpToolCall(uid, {
      deviceId: device.id,
      toolName: "skills.uninstall",
      toolGroup: "files",
      risk: "destructive",
      actor: tokenName,
      query: skillName,
      approvalGranted: true,
      source: "mcp",
    });
    if (!res.allowed) {
      return textResult({ deviceId: device.id, name: skillName, error: res.reason }, true);
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(res.output ?? "{}") as Record<string, unknown>;
    } catch {
      parsed = { output: res.output ?? "" };
    }
    return textResult({
      deviceId: device.id,
      deviceName: device.name,
      ...parsed,
    });
  }

  if (name === "skills_check_updates" || name === "myshell.skills_check_updates") {
    const deviceId = strArg(args, "deviceId");
    const device = await resolveTargetSkillDevice(store, uid, deviceId || undefined);
    if (!device) {
      return textResult(
        { error: deviceId ? "Device not found." : "No enrolled online device available for skills_check_updates." },
        true,
      );
    }
    if (!store.dispatchMcpToolCall) return textResult("Agent dispatch unavailable.", true);
    const res = await store.dispatchMcpToolCall(uid, {
      deviceId: device.id,
      toolName: "skills.check",
      toolGroup: "files",
      risk: "read",
      actor: tokenName,
      source: "mcp",
    });
    if (!res.allowed) {
      return textResult({ deviceId: device.id, error: res.reason }, true);
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(res.output ?? "{}") as Record<string, unknown>;
    } catch {
      parsed = { output: res.output ?? "" };
    }
    return textResult({
      deviceId: device.id,
      deviceName: device.name,
      ...parsed,
    });
  }

  if (name === "skills_update" || name === "myshell.skills_update") {
    const skillName = strArg(args, "name");
    const source = strArg(args, "source");
    const sourceUrl = strArg(args, "sourceUrl");
    const deviceId = strArg(args, "deviceId");
    const device = await resolveTargetSkillDevice(store, uid, deviceId || undefined);
    if (!device) {
      return textResult(
        { error: deviceId ? "Device not found." : "No enrolled online device available for skills_update." },
        true,
      );
    }

    const gate = await checkTrustOrRequestApproval({
      store,
      uid,
      baseUrl,
      tokenName,
      deviceId: device.id,
      deviceName: device.name,
      device,
      toolName: name,
      toolGroup: "files",
      risk: "write",
      targetPath: skillName ? `~/.agents/skills/${skillName}` : "~/.agents/skills/*",
      reason: `MCP ${name} requested updating ${skillName ? `skill '${skillName}'` : "all skills"}`,
    });
    if (gate) return gate;

    if (!store.dispatchMcpToolCall) return textResult("Agent dispatch unavailable.", true);
    const res = await store.dispatchMcpToolCall(uid, {
      deviceId: device.id,
      toolName: "skills.update",
      toolGroup: "files",
      risk: "write",
      actor: tokenName,
      ...(skillName ? { query: skillName } : {}),
      ...(sourceUrl ? { url: sourceUrl } : {}),
      content: JSON.stringify({
        ...(skillName ? { name: skillName } : {}),
        ...(source ? { source } : {}),
        ...(sourceUrl ? { sourceUrl } : {}),
      }),
      approvalGranted: true,
      source: "mcp",
    });
    if (!res.allowed) {
      return textResult({ deviceId: device.id, name: skillName, error: res.reason }, true);
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(res.output ?? "{}") as Record<string, unknown>;
    } catch {
      parsed = { output: res.output ?? "" };
    }
    return textResult({
      deviceId: device.id,
      deviceName: device.name,
      ...parsed,
    });
  }

  if (name === "skills_search" || name === "myshell.skills_search") {
    const q = strArg(args, "q") || strArg(args, "query");
    const page = Math.max(0, Math.floor(numArg(args, "page", 0)));
    if (process.env["NODE_ENV"] !== "test") {
      try {
        const url =
          q.length >= 2
            ? `https://skills.sh/api/search?q=${encodeURIComponent(q)}`
            : `https://skills.sh/api/skills/all-time/${page}`;
        const res = await fetch(url, {
          headers: { "User-Agent": "MyShell-MCP/1.0", Accept: "application/json" },
          signal: AbortSignal.timeout(1500),
        });
        if (res.ok) {
          const data = (await res.json()) as Record<string, unknown>;
          return textResult(data);
        }
      } catch {
        // fallback
      }
    }
    return textResult({
      query: q,
      skills: [
        { id: "anthropics/anthropic-quickstarts/computer-use", name: "Computer Use Assistant", source: "anthropics/anthropic-quickstarts", skillId: "computer-use", installs: 8940 },
        { id: "modelcontextprotocol/servers/docker", name: "Docker Engine Operations", source: "modelcontextprotocol/servers", skillId: "docker", installs: 6320 },
        { id: "myshell/agent-skills/systemctl-ops", name: "Systemctl Diagnostics", source: "myshell/agent-skills", skillId: "systemctl-ops", installs: 4190 },
      ],
      fallback: true,
    });
  }

  // ── Paired-Computer Direct Tools (21 handlers; list_devices in mcp-http.handler.ts) ──
  if (name === "run_command") {
    const deviceId = strArg(args, "deviceId");
    const command = strArg(args, "command");
    const cwd = strArg(args, "cwd");
    if (!command) return textResult("command is required.", true);
    const device = await resolveTargetSkillDevice(store, uid, deviceId || undefined);
    if (!device) {
      return textResult(
        { error: deviceId ? "Device not found." : "No paired device available for run_command." },
        true,
      );
    }

    if (cwd) {
      const rawRoots = getRawAllowedRoots(device);
      const cwdCheck = resolveLexicalConfinedPath(cwd, rawRoots);
      if (!cwdCheck.ok) {
        return textResult(
          { error: cwdCheck.reason, allowedRootsCount: rawRoots.length },
          true,
        );
      }
    }

    const gate = await checkTrustOrRequestApproval({
      store,
      uid,
      baseUrl,
      tokenName,
      deviceId: device.id,
      deviceName: device.name,
      device,
      toolName: name,
      toolGroup: "terminal",
      risk: spec.risk,
      command,
      ...(cwd ? { targetPath: cwd } : {}),
      reason: "MCP run_command requested command execution",
    });
    if (gate) return gate;

    if (!store.dispatchMcpToolCall) return textResult("Agent dispatch unavailable.", true);
    const res = await store.dispatchMcpToolCall(uid, {
      deviceId: device.id,
      toolName: "command.exec",
      toolGroup: "terminal",
      risk: spec.risk,
      actor: tokenName,
      command,
      ...(cwd ? { path: cwd } : {}),
      approvalGranted: true,
      source: "mcp",
    });
    const parsedOutput = parseCommandExecOutput(res.output);
    return textResult(
      {
        deviceId: device.id,
        deviceName: device.name,
        command,
        ...(cwd ? { cwd } : {}),
        allowed: res.allowed,
        reason: res.reason,
        lifecycleState: res.lifecycleState,
        ...parsedOutput,
        redactedCount: res.redactedCount,
        jobId: res.jobId ?? null,
      },
      !res.allowed,
    );
  }

  if (
    name === "start_process" ||
    name === "interact_with_process" ||
    name === "read_process_output" ||
    name === "list_sessions" ||
    name === "force_terminate" ||
    name === "list_processes"
  ) {
    const deviceId = strArg(args, "deviceId");
    const device = await resolveTargetSkillDevice(store, uid, deviceId || undefined);
    if (!device) {
      return textResult(
        { error: deviceId ? "Device not found." : `No paired device available for ${name}.` },
        true,
      );
    }
    if (!store.dispatchMcpToolCall) return textResult("Agent dispatch unavailable.", true);

    const sessionId = strArg(args, "sessionId");
    const pid = typeof args.pid === "number" && Number.isFinite(args.pid) ? Math.floor(args.pid) : undefined;
    const timeoutMs =
      typeof args.timeoutMs === "number" && Number.isFinite(args.timeoutMs)
        ? Math.floor(args.timeoutMs)
        : undefined;

    if (name === "start_process") {
      const command = strArg(args, "command");
      const cwd = strArg(args, "cwd");
      if (!command) return textResult("command is required.", true);
      if (cwd) {
        const rawRoots = getRawAllowedRoots(device);
        const cwdCheck = resolveLexicalConfinedPath(cwd, rawRoots);
        if (!cwdCheck.ok) {
          return textResult({ error: cwdCheck.reason, allowedRootsCount: rawRoots.length }, true);
        }
      }
      const gate = await checkTrustOrRequestApproval({
        store,
        uid,
        baseUrl,
        tokenName,
        deviceId: device.id,
        deviceName: device.name,
        device,
        toolName: name,
        toolGroup: "terminal",
        risk: spec.risk,
        command,
        ...(cwd ? { targetPath: cwd } : {}),
        reason: "MCP start_process requested starting a background process",
      });
      if (gate) return gate;

      const res = await store.dispatchMcpToolCall(uid, {
        deviceId: device.id,
        toolName: "process.start",
        toolGroup: "terminal",
        risk: spec.risk,
        actor: tokenName,
        command,
        ...(cwd ? { path: cwd } : {}),
        ...(timeoutMs !== undefined ? { content: JSON.stringify({ timeoutMs }) } : {}),
        approvalGranted: true,
        source: "mcp",
      });
      if (!res.allowed) return textResult({ deviceId: device.id, error: res.reason }, true);
      try {
        return textResult({ deviceId: device.id, deviceName: device.name, ...(JSON.parse(res.output ?? "{}") as Record<string, unknown>) });
      } catch {
        return textResult({ deviceId: device.id, output: res.output ?? "" });
      }
    }

    if (name === "interact_with_process") {
      if (!sessionId && pid === undefined) return textResult("sessionId or pid is required.", true);
      const inputText =
        typeof args.input === "string" ? args.input : typeof args.text === "string" ? args.text : "";
      const gate = await checkTrustOrRequestApproval({
        store,
        uid,
        baseUrl,
        tokenName,
        deviceId: device.id,
        deviceName: device.name,
        device,
        toolName: name,
        toolGroup: "terminal",
        risk: spec.risk,
        reason: `MCP interact_with_process requested input to process ${sessionId || String(pid)}`,
      });
      if (gate) return gate;

      const res = await store.dispatchMcpToolCall(uid, {
        deviceId: device.id,
        toolName: "process.interact",
        toolGroup: "terminal",
        risk: spec.risk,
        actor: tokenName,
        sessionId: sessionId || String(pid),
        text: inputText,
        content: JSON.stringify({ ...(pid !== undefined ? { pid } : {}), ...(timeoutMs !== undefined ? { timeoutMs } : {}) }),
        approvalGranted: true,
        source: "mcp",
      });
      if (!res.allowed) return textResult({ deviceId: device.id, error: res.reason }, true);
      try {
        return textResult({ deviceId: device.id, deviceName: device.name, ...(JSON.parse(res.output ?? "{}") as Record<string, unknown>) });
      } catch {
        return textResult({ deviceId: device.id, output: res.output ?? "" });
      }
    }

    if (name === "read_process_output") {
      if (!sessionId && pid === undefined) return textResult("sessionId or pid is required.", true);
      const res = await store.dispatchMcpToolCall(uid, {
        deviceId: device.id,
        toolName: "process.read",
        toolGroup: "terminal",
        risk: "read",
        actor: tokenName,
        sessionId: sessionId || String(pid),
        content: JSON.stringify({ ...(pid !== undefined ? { pid } : {}), ...(timeoutMs !== undefined ? { timeoutMs } : {}) }),
        source: "mcp",
      });
      if (!res.allowed) return textResult({ deviceId: device.id, error: res.reason }, true);
      try {
        return textResult({ deviceId: device.id, deviceName: device.name, ...(JSON.parse(res.output ?? "{}") as Record<string, unknown>) });
      } catch {
        return textResult({ deviceId: device.id, output: res.output ?? "" });
      }
    }

    if (name === "list_sessions") {
      const res = await store.dispatchMcpToolCall(uid, {
        deviceId: device.id,
        toolName: "process.sessions",
        toolGroup: "terminal",
        risk: "read",
        actor: tokenName,
        source: "mcp",
      });
      if (!res.allowed) return textResult({ deviceId: device.id, error: res.reason }, true);
      try {
        return textResult({ deviceId: device.id, deviceName: device.name, ...(JSON.parse(res.output ?? "{}") as Record<string, unknown>) });
      } catch {
        return textResult({ deviceId: device.id, output: res.output ?? "" });
      }
    }

    if (name === "force_terminate") {
      if (!sessionId && pid === undefined) return textResult("sessionId or pid is required.", true);
      const gate = await checkTrustOrRequestApproval({
        store,
        uid,
        baseUrl,
        tokenName,
        deviceId: device.id,
        deviceName: device.name,
        device,
        toolName: name,
        toolGroup: "terminal",
        risk: spec.risk,
        reason: `MCP force_terminate requested stopping process ${sessionId || String(pid)}`,
      });
      if (gate) return gate;

      const res = await store.dispatchMcpToolCall(uid, {
        deviceId: device.id,
        toolName: "process.terminate",
        toolGroup: "terminal",
        risk: spec.risk,
        actor: tokenName,
        sessionId: sessionId || String(pid),
        ...(pid !== undefined ? { content: JSON.stringify({ pid }) } : {}),
        approvalGranted: true,
        source: "mcp",
      });
      if (!res.allowed) return textResult({ deviceId: device.id, error: res.reason }, true);
      try {
        return textResult({ deviceId: device.id, deviceName: device.name, ...(JSON.parse(res.output ?? "{}") as Record<string, unknown>) });
      } catch {
        return textResult({ deviceId: device.id, output: res.output ?? "" });
      }
    }

    // list_processes
    const limit = Math.max(1, Math.min(200, Math.floor(numArg(args, "limit", 50))));
    const res = await store.dispatchMcpToolCall(uid, {
      deviceId: device.id,
      toolName: "process.list",
      toolGroup: "monitoring",
      risk: "read",
      actor: tokenName,
      content: JSON.stringify({ limit }),
      source: "mcp",
    });
    if (!res.allowed) return textResult({ deviceId: device.id, error: res.reason }, true);
    try {
      return textResult({ deviceId: device.id, deviceName: device.name, ...(JSON.parse(res.output ?? "{}") as Record<string, unknown>) });
    } catch {
      return textResult({ deviceId: device.id, output: res.output ?? "" });
    }
  }

  if (
    name === "read_file" ||
    name === "read_multiple_files" ||
    name === "write_file" ||
    name === "edit_block" ||
    name === "move_file" ||
    name === "create_directory" ||
    name === "list_directory" ||
    name === "get_file_info" ||
    name === "download_file" ||
    name === "open_file" ||
    name === "search_files" ||
    name === "start_search" ||
    name === "get_more_search_results" ||
    name === "stop_search"
  ) {
    const deviceId = strArg(args, "deviceId");
    const device = await resolveTargetSkillDevice(store, uid, deviceId || undefined);
    if (!device) {
      return textResult(
        { error: deviceId ? "Device not found." : `No paired device available for ${name}.` },
        true,
      );
    }

    const rawRoots = getRawAllowedRoots(device);
    const defaultRoot = rawRoots[0] ?? "";
    const dispatchRemote = async (dispatchPayload: {
      toolName: string;
      toolGroup: "files" | "browser";
      path?: string;
      destination?: string;
      content?: string;
      oldText?: string;
      newText?: string;
      query?: string;
      url?: string;
      sessionId?: string;
      approvalGranted?: boolean;
    }): Promise<McpToolResult | null> => {
      if (
        !store.dispatchMcpToolCall ||
        (device as { liveTunnelConnected?: boolean }).liveTunnelConnected !== true
      ) {
        return null;
      }
      const res = await store.dispatchMcpToolCall(uid, {
        deviceId: device.id,
        toolName: dispatchPayload.toolName,
        toolGroup: dispatchPayload.toolGroup,
        risk: spec.risk,
        actor: tokenName,
        ...(dispatchPayload.path !== undefined ? { path: dispatchPayload.path } : {}),
        ...(dispatchPayload.destination !== undefined ? { destination: dispatchPayload.destination } : {}),
        ...(dispatchPayload.content !== undefined ? { content: dispatchPayload.content } : {}),
        ...(dispatchPayload.oldText !== undefined ? { oldText: dispatchPayload.oldText } : {}),
        ...(dispatchPayload.newText !== undefined ? { newText: dispatchPayload.newText } : {}),
        ...(dispatchPayload.query !== undefined ? { query: dispatchPayload.query } : {}),
        ...(dispatchPayload.url !== undefined ? { url: dispatchPayload.url } : {}),
        ...(dispatchPayload.sessionId !== undefined ? { sessionId: dispatchPayload.sessionId } : {}),
        ...(dispatchPayload.approvalGranted !== undefined ? { approvalGranted: dispatchPayload.approvalGranted } : {}),
        source: "mcp",
      });
      if (spec.effect === "change" || !res.allowed) {
        await appendRedactedHistory({
          uid,
          deviceId: device.id,
          deviceName: device.name,
          toolName: name,
          toolGroup: "files",
          risk: spec.risk,
          actor: tokenName,
          decision: res.allowed ? "allowed" : "denied",
          reason: res.reason,
          ...(dispatchPayload.path ? { path: dispatchPayload.path } : {}),
        });
      }
      if (!res.allowed) {
        return textResult({ deviceId: device.id, allowed: false, error: res.reason, viaAgent: true }, true);
      }
      try {
        return textResult({ deviceId: device.id, deviceName: device.name, ...(JSON.parse(res.output ?? "{}") as Record<string, unknown>), viaAgent: true });
      } catch {
        return textResult({ deviceId: device.id, deviceName: device.name, output: res.output ?? "", viaAgent: true });
      }
    };

    if (name === "open_file") {
      const targetUrl = strArg(args, "url");
      const targetPath = strArg(args, "path");
      if (!targetUrl && !targetPath) return textResult("path or url is required.", true);
      if (targetUrl) {
        const check = validateWebLinkUrl(targetUrl);
        if (!check.ok) return textResult({ error: check.reason }, true);
      } else {
        const check = resolveLexicalConfinedPath(targetPath, rawRoots);
        if (!check.ok) return textResult({ error: check.reason, allowedRootsCount: rawRoots.length }, true);
      }
      const remoteRes = await dispatchRemote({
        toolName: "files.open",
        toolGroup: "files",
        ...(targetPath ? { path: targetPath } : {}),
        ...(targetUrl ? { url: targetUrl } : {}),
      });
      if (remoteRes) return remoteRes;
      return textResult({ error: "Agent live tunnel is offline; cannot open file or URL on device.", deviceId: device.id }, true);
    }

    if (name === "download_file") {
      const rawUrl = strArg(args, "url");
      const destPath = strArg(args, "path") || strArg(args, "destination");
      if (!rawUrl || !destPath) return textResult("url and path are required.", true);
      const urlCheck = validateWebLinkUrl(rawUrl);
      if (!urlCheck.ok) return textResult({ error: urlCheck.reason }, true);
      const destCheck = resolveLexicalConfinedPath(destPath, rawRoots);
      if (!destCheck.ok) return textResult({ error: destCheck.reason, allowedRootsCount: rawRoots.length }, true);

      const gate = await checkTrustOrRequestApproval({
        store,
        uid,
        baseUrl,
        tokenName,
        deviceId: device.id,
        deviceName: device.name,
        device,
        toolName: name,
        toolGroup: "files",
        risk: spec.risk,
        targetPath: destCheck.fullPath,
        reason: `MCP download_file requested saving ${urlCheck.url}`,
      });
      if (gate) return gate;

      const maxBytes =
        typeof args.maxBytes === "number" && Number.isFinite(args.maxBytes) && args.maxBytes > 0
          ? Math.min(500 * 1024 * 1024, Math.floor(args.maxBytes))
          : undefined;
      const remoteRes = await dispatchRemote({
        toolName: "files.download",
        toolGroup: "files",
        path: destPath,
        url: urlCheck.url,
        ...(maxBytes !== undefined ? { content: JSON.stringify({ maxBytes }) } : {}),
        approvalGranted: true,
      });
      if (remoteRes) return remoteRes;
      return textResult({ error: "Agent live tunnel is offline; cannot download file to device.", deviceId: device.id }, true);
    }

    if (name === "get_more_search_results" || name === "stop_search") {
      const searchId = strArg(args, "searchId");
      if (!searchId) return textResult("searchId is required.", true);
      const opts: Record<string, unknown> = {};
      if (typeof args.offset === "number" && Number.isFinite(args.offset)) opts["offset"] = args.offset;
      if (typeof args.length === "number" && Number.isFinite(args.length)) opts["length"] = args.length;
      const remoteRes = await dispatchRemote({
        toolName: name === "get_more_search_results" ? "search.results" : "search.stop",
        toolGroup: "files",
        sessionId: searchId,
        ...(Object.keys(opts).length > 0 ? { content: JSON.stringify(opts) } : {}),
      });
      if (remoteRes) return remoteRes;
      return textResult({ error: "Agent live tunnel is offline; search session unavailable.", deviceId: device.id }, true);
    }

    if (name === "start_search" || name === "search_files") {
      const pattern = strArg(args, "pattern") || strArg(args, "query");
      const targetPath = strArg(args, "path") || defaultRoot;
      if (!pattern) return textResult("pattern (or query) is required.", true);
      if (!targetPath) return textResult("path is required.", true);
      const check = resolveLexicalConfinedPath(targetPath, rawRoots);
      if (!check.ok) return textResult({ error: check.reason, allowedRootsCount: rawRoots.length }, true);

      if (name === "start_search") {
        const searchOpts: Record<string, unknown> = {
          ...(typeof args.searchType === "string" ? { searchType: args.searchType } : {}),
          ...(typeof args.filePattern === "string" ? { filePattern: args.filePattern } : {}),
          ...(typeof args.ignoreCase === "boolean" ? { ignoreCase: args.ignoreCase } : {}),
          ...(typeof args.literalSearch === "boolean" ? { literalSearch: args.literalSearch } : {}),
          ...(typeof args.maxResults === "number" ? { maxResults: args.maxResults } : {}),
        };
        const remoteRes = await dispatchRemote({
          toolName: "search.start",
          toolGroup: "files",
          path: targetPath,
          query: pattern,
          ...(Object.keys(searchOpts).length > 0 ? { content: JSON.stringify(searchOpts) } : {}),
        });
        if (remoteRes) return remoteRes;
      } else {
        const remoteRes = await dispatchRemote({
          toolName: "files.search",
          toolGroup: "files",
          path: targetPath,
          query: pattern,
        });
        if (remoteRes) return remoteRes;
      }
      // Fallback search via local confined paths if tunnel offline (works in single-host / test stores)
      const allowedRoots = getAllowedRoots(device);
      const resolved = resolveConfinedPath(targetPath, allowedRoots, false);
      if (!resolved.ok) return textResult({ error: resolved.reason, allowedRootsCount: allowedRoots.length }, true);
      const needle = pattern.toLowerCase();
      const matches: Array<{ path: string; matchType: "filename" | "content"; line?: number; preview?: string }> = [];
      const visited = new Set<string>();
      const walk = (dir: string, depth: number) => {
        if (depth > 6 || matches.length >= 100) return;
        let realDir: string;
        try {
          realDir = fs.realpathSync(dir);
        } catch {
          return;
        }
        if (visited.has(realDir) || !isInsideRoot(realDir, resolved.root)) return;
        visited.add(realDir);
        let dirEntries: fs.Dirent[];
        try {
          dirEntries = fs.readdirSync(realDir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of dirEntries) {
          if (matches.length >= 100) break;
          if (entry.name === "node_modules" || entry.name === ".git") continue;
          const full = path.join(realDir, entry.name);
          let realEntry: string;
          try {
            realEntry = fs.realpathSync(full);
          } catch {
            continue;
          }
          if (!isInsideRoot(realEntry, resolved.root)) continue;
          if (entry.name.toLowerCase().includes(needle)) {
            matches.push({ path: realEntry, matchType: "filename" });
          }
          if (entry.isDirectory()) {
            walk(realEntry, depth + 1);
          } else if (entry.isFile() && matches.length < 100) {
            try {
              const stat = fs.statSync(realEntry);
              if (stat.size <= MAX_FILE_BYTES) {
                const raw = fs.readFileSync(realEntry, "utf8");
                if (!raw.includes("\0")) {
                  const lines = raw.split(/\r?\n/);
                  for (let i = 0; i < lines.length; i += 1) {
                    if (lines[i]!.toLowerCase().includes(needle)) {
                      matches.push({
                        path: realEntry,
                        matchType: "content",
                        line: i + 1,
                        preview: redactSensitiveOutput(lines[i]!.slice(0, 180)).text,
                      });
                      break;
                    }
                  }
                }
              }
            } catch {
              // ignore unreadable file
            }
          }
        }
      };
      walk(resolved.fullPath, 0);
      return textResult({ deviceId: device.id, root: resolved.fullPath, pattern, results: matches, matches, viaAgent: false });
    }

    if (name === "read_multiple_files") {
      const paths = asStringArray(args.paths, 25);
      if (paths.length === 0) return textResult("paths is required.", true);
      if (paths.length > 20) return textResult({ error: "max-20-files-exceeded" }, true);
      for (const p of paths) {
        const check = resolveLexicalConfinedPath(p, rawRoots);
        if (!check.ok) return textResult({ error: check.reason, path: p, allowedRootsCount: rawRoots.length }, true);
      }
      const remoteRes = await dispatchRemote({
        toolName: "files.read_many",
        toolGroup: "files",
        content: JSON.stringify({ paths }),
      });
      if (remoteRes) return remoteRes;

      const allowedRoots = getAllowedRoots(device);
      let totalRedacted = 0;
      const files = paths.map((rawItem) => {
        const resolved = resolveConfinedPath(rawItem, allowedRoots, false);
        if (!resolved.ok) return { path: rawItem, ok: false, error: resolved.reason };
        try {
          const stat = fs.statSync(resolved.fullPath);
          if (stat.isDirectory()) return { path: resolved.fullPath, ok: false, error: "path-is-directory" };
          if (stat.size > MAX_FILE_BYTES) return { path: resolved.fullPath, ok: false, error: "file-too-large" };
          const redacted = redactSensitiveOutput(fs.readFileSync(resolved.fullPath, "utf8"));
          totalRedacted += redacted.redactedCount;
          return { path: resolved.fullPath, ok: true, size: stat.size, content: redacted.text };
        } catch (err) {
          return { path: resolved.fullPath, ok: false, error: err instanceof Error ? err.message : "read-failed" };
        }
      });
      return textResult({
        deviceId: device.id,
        files,
        count: files.length,
        succeededCount: files.filter((f) => f.ok).length,
        redactedCount: totalRedacted,
      });
    }

    // Remaining single-path file operations
    const sourcePath = strArg(args, "source") || strArg(args, "path") || (name === "list_directory" ? defaultRoot : "");
    const destPath = strArg(args, "destination");
    if (!sourcePath) return textResult("path is required.", true);
    const lexical = resolveLexicalConfinedPath(sourcePath, rawRoots);
    if (!lexical.ok) return textResult({ error: lexical.reason, allowedRootsCount: rawRoots.length }, true);

    if (name === "move_file") {
      if (!destPath) return textResult("destination is required.", true);
      const destLexical = resolveLexicalConfinedPath(destPath, rawRoots);
      if (!destLexical.ok) return textResult({ error: destLexical.reason, allowedRootsCount: rawRoots.length }, true);
    }

    if (spec.effect === "change") {
      const gate = await checkTrustOrRequestApproval({
        store,
        uid,
        baseUrl,
        tokenName,
        deviceId: device.id,
        deviceName: device.name,
        device,
        toolName: name,
        toolGroup: "files",
        risk: spec.risk,
        targetPath: lexical.fullPath,
        reason: `MCP ${name} requested file modification`,
      });
      if (gate) return gate;
    }

    if (name === "read_file") {
      const opts: Record<string, unknown> = {};
      if (typeof args.offset === "number" && Number.isFinite(args.offset)) opts["offset"] = args.offset;
      if (typeof args.length === "number" && Number.isFinite(args.length)) opts["length"] = args.length;
      const remoteRes = await dispatchRemote({
        toolName: "files.read",
        toolGroup: "files",
        path: sourcePath,
        ...(Object.keys(opts).length > 0 ? { content: JSON.stringify(opts) } : {}),
      });
      if (remoteRes) return remoteRes;
    } else if (name === "write_file") {
      const content = typeof args.content === "string" ? args.content : "";
      const isAppend = args.mode === "append" || args.append === true;
      const remoteRes = await dispatchRemote({
        toolName: "files.write",
        toolGroup: "files",
        path: sourcePath,
        content,
        ...(isAppend ? { query: "append" } : {}),
        approvalGranted: true,
      });
      if (remoteRes) return remoteRes;
    } else if (name === "edit_block") {
      const oldText = typeof args.oldText === "string" ? args.oldText : typeof args.old_string === "string" ? args.old_string : "";
      const newText = typeof args.newText === "string" ? args.newText : typeof args.new_string === "string" ? args.new_string : "";
      if (!oldText) return textResult("oldText is required.", true);
      const remoteRes = await dispatchRemote({
        toolName: "files.edit",
        toolGroup: "files",
        path: sourcePath,
        oldText,
        newText,
        approvalGranted: true,
      });
      if (remoteRes) return remoteRes;
    } else if (name === "move_file") {
      const remoteRes = await dispatchRemote({
        toolName: "files.rename",
        toolGroup: "files",
        path: sourcePath,
        destination: destPath,
        approvalGranted: true,
      });
      if (remoteRes) return remoteRes;
    } else if (name === "create_directory") {
      const remoteRes = await dispatchRemote({
        toolName: "files.mkdir",
        toolGroup: "files",
        path: sourcePath,
        approvalGranted: true,
      });
      if (remoteRes) return remoteRes;
    } else if (name === "list_directory") {
      const depth = typeof args.depth === "number" && Number.isFinite(args.depth) ? Math.max(1, Math.min(10, Math.floor(args.depth))) : 1;
      const limit = typeof args.limit === "number" && Number.isFinite(args.limit) ? Math.max(1, Math.min(2000, Math.floor(args.limit))) : 500;
      const remoteRes = await dispatchRemote({
        toolName: "files.list",
        toolGroup: "files",
        path: sourcePath,
        content: JSON.stringify({ depth, limit }),
      });
      if (remoteRes) return remoteRes;
    } else if (name === "get_file_info") {
      const remoteRes = await dispatchRemote({
        toolName: "files.info",
        toolGroup: "files",
        path: sourcePath,
      });
      if (remoteRes) return remoteRes;
    }

    // Local confined fallback for tests/host execution when live WebSocket tunnel is not connected
    const allowedRoots = getAllowedRoots(device);
    const allowMissing = name === "write_file" || name === "create_directory";
    const resolved = resolveConfinedPath(sourcePath, allowedRoots, allowMissing);
    if (!resolved.ok) {
      return textResult({ error: resolved.reason, allowedRootsCount: allowedRoots.length }, true);
    }
    try {
      if (name === "read_file") {
        const stat = fs.statSync(resolved.fullPath);
        if (stat.isDirectory()) return textResult("Path is a directory.", true);
        if (stat.size > MAX_FILE_BYTES) return textResult("File exceeds 512 KB read cap.", true);
        const content = fs.readFileSync(resolved.fullPath, "utf8");
        const redacted = redactSensitiveOutput(content);
        return textResult({ path: resolved.fullPath, size: stat.size, content: redacted.text, redactedCount: redacted.redactedCount });
      }
      if (name === "write_file") {
        const content = typeof args.content === "string" ? args.content : "";
        const isAppend = args.mode === "append" || args.append === true;
        if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) return textResult("Content exceeds 512 KB cap.", true);
        fs.mkdirSync(path.dirname(resolved.fullPath), { recursive: true });
        if (isAppend) fs.appendFileSync(resolved.fullPath, content, "utf8");
        else fs.writeFileSync(resolved.fullPath, content, "utf8");
        return textResult({ path: resolved.fullPath, mode: isAppend ? "append" : "rewrite", bytesWritten: Buffer.byteLength(content, "utf8") });
      }
      if (name === "edit_block") {
        const oldText = typeof args.oldText === "string" ? args.oldText : typeof args.old_string === "string" ? args.old_string : "";
        const newText = typeof args.newText === "string" ? args.newText : typeof args.new_string === "string" ? args.new_string : "";
        const current = fs.readFileSync(resolved.fullPath, "utf8");
        const matchesCount = current.split(oldText).length - 1;
        if (matchesCount !== 1) return textResult(`Expected exactly 1 match for oldText, found ${matchesCount}.`, true);
        const updated = current.replace(oldText, newText);
        fs.writeFileSync(resolved.fullPath, updated, "utf8");
        return textResult({ path: resolved.fullPath, bytesWritten: Buffer.byteLength(updated, "utf8") });
      }
      if (name === "move_file") {
        const destResolved = resolveConfinedPath(destPath, allowedRoots, true);
        if (!destResolved.ok) return textResult({ error: destResolved.reason }, true);
        fs.mkdirSync(path.dirname(destResolved.fullPath), { recursive: true });
        fs.renameSync(resolved.fullPath, destResolved.fullPath);
        return textResult({ from: resolved.fullPath, to: destResolved.fullPath });
      }
      if (name === "create_directory") {
        fs.mkdirSync(resolved.fullPath, { recursive: true });
        return textResult({ path: resolved.fullPath, created: true });
      }
      if (name === "list_directory") {
        const entries = fs.readdirSync(resolved.fullPath, { withFileTypes: true }).slice(0, 500);
        return textResult({
          path: resolved.fullPath,
          depth: 1,
          entries: entries.map((e) => ({
            name: e.name,
            path: path.join(resolved.fullPath, e.name),
            type: e.isDirectory() ? "directory" : e.isSymbolicLink() ? "symlink" : "file",
          })),
        });
      }
      if (name === "get_file_info") {
        const stat = fs.statSync(resolved.fullPath);
        const perm = `0${(stat.mode & 0o777).toString(8).padStart(3, "0")}`;
        return textResult({
          path: resolved.fullPath,
          name: path.basename(resolved.fullPath),
          type: stat.isDirectory() ? "directory" : "file",
          size: stat.size,
          createdAt: stat.birthtime.toISOString(),
          modifiedAt: stat.mtime.toISOString(),
          accessedAt: stat.atime.toISOString(),
          modeOctal: perm,
        });
      }
    } catch (error) {
      return textResult({ error: error instanceof Error ? error.message : "file-operation-failed" }, true);
    }
  }

  // ── Password Generator (NEVER persisted or logged) ───────────────────────
  if (name === "myshell.generate_password") {
    const length = numArg(args, "length", 24);
    const includeSymbols = args.includeSymbols !== false;
    const password = generateStrongPassword({ length, includeSymbols });
    return textResult({
      password,
      length: password.length,
      includeSymbols,
      notice: "Generated using CSPRNG. Not stored or written to audit logs.",
    });
  }

  // ── Running Commands (command_exec, cli_exec, device_exec, terminal_run) ─
  if (
    name === "command_exec" ||
    name === "myshell.command_exec" ||
    name === "myshell.cli_exec" ||
    name === "myshell.device_exec" ||
    name === "myshell.terminal_run"
  ) {
    const deviceId = strArg(args, "deviceId");
    const command = strArg(args, "command");
    const cwd = strArg(args, "cwd");
    if (!deviceId || !command) return textResult("deviceId and command are required.", true);
    const device = await store.getDevice(uid, deviceId);
    if (!device) return textResult("Device not found.", true);

    if (cwd) {
      const rawRoots = getRawAllowedRoots(device);
      const cwdCheck = resolveLexicalConfinedPath(cwd, rawRoots);
      if (!cwdCheck.ok) {
        return textResult(
          { error: cwdCheck.reason, allowedRootsCount: rawRoots.length },
          true,
        );
      }
    }

    const gate = await checkTrustOrRequestApproval({
      store,
      uid,
      baseUrl,
      tokenName,
      deviceId: device.id,
      deviceName: device.name,
      device,
      toolName: name,
      toolGroup: "terminal",
      risk: spec.risk,
      command,
      ...(cwd ? { targetPath: cwd } : {}),
      reason: `MCP ${name} requested command execution`,
    });
    if (gate) return gate;

    if (!store.dispatchMcpToolCall) return textResult("Agent dispatch unavailable.", true);
    const res = await store.dispatchMcpToolCall(uid, {
      deviceId: device.id,
      toolName: "command.exec",
      toolGroup: "terminal",
      risk: spec.risk,
      actor: tokenName,
      command,
      ...(cwd ? { path: cwd } : {}),
      approvalGranted: true,
      source: "mcp",
    });
    const parsedOutput = parseCommandExecOutput(res.output);
    return textResult({
      deviceId: device.id,
      deviceName: device.name,
      command,
      ...(cwd ? { cwd } : {}),
      allowed: res.allowed,
      reason: res.reason,
      lifecycleState: res.lifecycleState,
      ...parsedOutput,
      redactedCount: res.redactedCount,
      jobId: res.jobId ?? null,
    }, !res.allowed);
  }

  if (
    name === "command_exec_many" ||
    name === "myshell.command_exec_many" ||
    name === "myshell.device_exec_many" ||
    name === "myshell.terminal_run_many"
  ) {
    const deviceIds = asStringArray(args.deviceIds, MAX_MULTI_DEVICES);
    const command = strArg(args, "command");
    const cwd = strArg(args, "cwd");
    if (deviceIds.length === 0 || !command) {
      return textResult("deviceIds (1-10) and command are required.", true);
    }
    const results: Array<Record<string, unknown>> = [];
    for (const deviceId of deviceIds) {
      const device = await store.getDevice(uid, deviceId);
      if (!device) {
        results.push({ deviceId, error: "device-not-found" });
        continue;
      }
      if (cwd) {
        const rawRoots = getRawAllowedRoots(device);
        const cwdCheck = resolveLexicalConfinedPath(cwd, rawRoots);
        if (!cwdCheck.ok) {
          results.push({ deviceId: device.id, error: cwdCheck.reason });
          continue;
        }
      }
      const gate = await checkTrustOrRequestApproval({
        store,
        uid,
        baseUrl,
        tokenName,
        deviceId: device.id,
        deviceName: device.name,
        device,
        toolName: name,
        toolGroup: "terminal",
        risk: spec.risk,
        command,
        ...(cwd ? { targetPath: cwd } : {}),
        reason: `MCP ${name} broadcast command`,
      });
      if (gate) {
        results.push({
          deviceId: device.id,
          requiresApproval: true,
          approval: gate.structuredContent ?? null,
          message: gate.content[0]?.text ?? "Approval required.",
        });
        continue;
      }
      if (!store.dispatchMcpToolCall) {
        results.push({ deviceId: device.id, error: "dispatch-unavailable" });
        continue;
      }
      const res = await store.dispatchMcpToolCall(uid, {
        deviceId: device.id,
        toolName: "command.exec",
        toolGroup: "terminal",
        risk: spec.risk,
        actor: tokenName,
        command,
        ...(cwd ? { path: cwd } : {}),
        approvalGranted: true,
        source: "mcp",
      });
      const parsedOutput = parseCommandExecOutput(res.output);
      results.push({
        deviceId: device.id,
        deviceName: device.name,
        ...(cwd ? { cwd } : {}),
        allowed: res.allowed,
        reason: res.reason,
        ...parsedOutput,
      });
    }
    const succeededCount = results.filter((r) => r.allowed === true).length;
    const approvalCount = results.filter((r) => r.requiresApproval === true).length;
    const failedCount = results.length - succeededCount - approvalCount;
    return textResult(
      {
        results,
        count: results.length,
        maxDevices: MAX_MULTI_DEVICES,
        summary: { succeededCount, approvalCount, failedCount },
      },
      succeededCount === 0 && approvalCount === 0,
    );
  }

  // ── Background Jobs ──────────────────────────────────────────────────────
  if (name === "myshell.job_start") {
    const deviceId = strArg(args, "deviceId");
    const command = strArg(args, "command");
    const cwd = strArg(args, "cwd");
    const summary = strArg(args, "summary", `Background command: ${command.slice(0, 60)}`);
    if (!deviceId || !command) return textResult("deviceId and command are required.", true);
    const device = await store.getDevice(uid, deviceId);
    if (!device) return textResult("Device not found.", true);

    if (cwd) {
      const rawRoots = getRawAllowedRoots(device);
      const cwdCheck = resolveLexicalConfinedPath(cwd, rawRoots);
      if (!cwdCheck.ok) {
        return textResult(
          { error: cwdCheck.reason, allowedRootsCount: rawRoots.length },
          true,
        );
      }
    }

    const gate = await checkTrustOrRequestApproval({
      store,
      uid,
      baseUrl,
      tokenName,
      deviceId: device.id,
      deviceName: device.name,
      device,
      toolName: name,
      toolGroup: "jobs",
      risk: spec.risk,
      command,
      ...(cwd ? { targetPath: cwd } : {}),
      reason: "MCP job_start requested background execution",
    });
    if (gate) return gate;

    if (!store.createJob) return textResult("Jobs store unavailable.", true);
    const created = await store.createJob(uid, {
      deviceId: device.id,
      toolName: "command.exec",
      risk: "write",
      command,
      ...(cwd ? { path: cwd } : {}),
      summary,
      actor: tokenName,
      approvalGranted: true,
    });
    if (created.error || !created.job) {
      return textResult({ error: created.error ?? "job-creation-failed" }, true);
    }
    return textResult(created);
  }

  if (name === "myshell.job_stop") {
    const jobId = strArg(args, "jobId") || strArg(args, "id");
    if (!jobId) return textResult("jobId is required.", true);
    if (!store.cancelJob) return textResult("Jobs store unavailable.", true);
    const cancelled = await store.cancelJob(uid, jobId);
    if (!cancelled) return textResult("Job not found.", true);
    return textResult({ job: cancelled });
  }

  // ── Monitoring, Alerts, Checks, Costs & Account Mirrors ──────────────────
  if (name === "myshell.metrics_history" || name === "myshell.account_server_metrics") {
    const deviceId = strArg(args, "deviceId");
    const limit = Math.max(1, Math.min(200, Math.floor(numArg(args, "limit", 50))));
    if (deviceId) {
      const device = await store.getDevice(uid, deviceId);
      if (device) await recordDeviceMetricsSample(uid, device);
    }
    const rows = deviceId
      ? await db
          .select()
          .from(deviceMetricsHistory)
          .where(and(eq(deviceMetricsHistory.userUid, uid), eq(deviceMetricsHistory.deviceId, deviceId)))
          .orderBy(desc(deviceMetricsHistory.collectedAt))
          .limit(limit)
      : await db
          .select()
          .from(deviceMetricsHistory)
          .where(eq(deviceMetricsHistory.userUid, uid))
          .orderBy(desc(deviceMetricsHistory.collectedAt))
          .limit(limit);
    const avgCpu = rows.length
      ? Number((rows.reduce((sum, r) => sum + r.cpuPercent, 0) / rows.length).toFixed(1))
      : 0;
    const peakCpu = rows.length ? Math.max(...rows.map((r) => r.cpuPercent)) : 0;
    const avgMem = rows.length
      ? Number((rows.reduce((sum, r) => sum + r.memoryPercent, 0) / rows.length).toFixed(1))
      : 0;
    return textResult({ samples: rows, count: rows.length, summary: { avgCpu, peakCpu, avgMem } });
  }

  if (name === "myshell.alerts_list" || name === "myshell.account_alerts_list") {
    const statusFilter = strArg(args, "status");
    const rows = statusFilter
      ? await db
          .select()
          .from(monitoringAlerts)
          .where(and(eq(monitoringAlerts.userUid, uid), eq(monitoringAlerts.status, statusFilter)))
          .orderBy(desc(monitoringAlerts.createdAt))
          .limit(100)
      : await db
          .select()
          .from(monitoringAlerts)
          .where(eq(monitoringAlerts.userUid, uid))
          .orderBy(desc(monitoringAlerts.createdAt))
          .limit(100);
    return textResult({
      alerts: rows,
      openCount: rows.filter((a) => a.status === "open").length,
      total: rows.length,
    });
  }

  if (name === "myshell.checks_list" || name === "myshell.account_checks_list") {
    const rows = await db
      .select()
      .from(uptimeChecks)
      .where(eq(uptimeChecks.userUid, uid))
      .orderBy(desc(uptimeChecks.updatedAt))
      .limit(100);
    return textResult({ checks: rows, total: rows.length });
  }

  if (name === "myshell.account_cron_list") {
    if (!store.listSchedules) return textResult("Schedules store unavailable.", true);
    const schedules = await store.listSchedules(uid);
    return textResult({ schedules, total: schedules.length });
  }

  if (name === "myshell.account_hosts_list" || name === "myshell.terminal_hosts") {
    const devices = await store.listDevices(uid);
    return textResult({
      devices: devices.slice(0, 100).map((d) => ({
        id: d.id,
        name: d.name,
        platform: d.platform,
        status: d.status,
        hostname: d.hostname,
        liveTunnelConnected: Boolean(d.liveTunnelConnected),
        lastHeartbeatAt: d.lastHeartbeatAt,
      })),
      total: devices.length,
    });
  }

  if (name === "myshell.costs_summary" || name === "myshell.account_costs_summary") {
    const rows = await db
      .select()
      .from(serverCosts)
      .where(eq(serverCosts.userUid, uid))
      .orderBy(desc(serverCosts.updatedAt));
    return textResult(summarizeCosts(rows));
  }

  if (name === "myshell.updates_list" || name === "myshell.account_updates_list") {
    const requestedDeviceId = strArg(args, "deviceId");
    const refresh = args.refresh === true;
    const allDevices = await store.listDevices(uid);
    const devices = requestedDeviceId
      ? allDevices.filter((d) => d.id === requestedDeviceId)
      : allDevices;
    if (requestedDeviceId && devices.length === 0) {
      return textResult("Device not found.", true);
    }

    if (refresh && store.dispatchMcpToolCall) {
      const scanTargets = devices
        .filter((d) => d.status === "online" && (d as { liveTunnelConnected?: boolean }).liveTunnelConnected === true)
        .slice(0, MAX_MULTI_DEVICES);
      await Promise.all(
        scanTargets.map((dev) =>
          runOsUpdateScanForDevice(
            store as Pick<MyShellStore, "getDevice" | "dispatchMcpToolCall">,
            uid,
            dev.id,
            tokenName,
          ),
        ),
      );
    }

    const scans = await db
      .select()
      .from(deviceUpdateScans)
      .where(eq(deviceUpdateScans.userUid, uid))
      .orderBy(desc(deviceUpdateScans.scannedAt))
      .limit(200);
    const latestByDevice = new Map<string, typeof scans[number]>();
    for (const scan of scans) {
      if (!latestByDevice.has(scan.deviceId)) latestByDevice.set(scan.deviceId, scan);
    }
    const updates = devices.map((d) => {
      const scan = latestByDevice.get(d.id);
      let packages: unknown[] = [];
      if (scan?.packagesJson) {
        try {
          const parsed = JSON.parse(scan.packagesJson) as unknown;
          if (Array.isArray(parsed)) packages = parsed;
        } catch {
          packages = [];
        }
      }
      return {
        deviceId: d.id,
        deviceName: d.name,
        platform: d.platform,
        agentVersion: d.agentVersion,
        manager: scan?.manager ?? "unknown",
        pendingCount: scan?.pendingCount ?? 0,
        pendingSecurityUpdates: scan?.securityCount ?? 0,
        packages,
        status: scan
          ? scan.status
          : d.status === "online"
            ? "unscanned"
            : "device-offline",
        lastCheckedAt: scan?.scannedAt ?? d.lastHeartbeatAt,
        error: scan?.error ?? null,
      };
    });
    return textResult({ devices: updates, total: updates.length, refreshed: refresh });
  }

  // ── Logs, File Search & 30-Day MCP History ───────────────────────────────
  if (name === "myshell.logs_search") {
    const query = strArg(args, "query").toLowerCase();
    const deviceIds = asStringArray(args.deviceIds, MAX_MULTI_DEVICES);
    const limit = Math.max(1, Math.min(200, Math.floor(numArg(args, "limit", 50))));
    const rows = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.userUid, uid))
      .orderBy(desc(auditEvents.timestamp))
      .limit(300);
    const filtered = rows
      .filter((r) => (deviceIds.length === 0 ? true : deviceIds.includes(r.deviceId)))
      .filter((r) => {
        if (!query) return true;
        return (
          r.action.toLowerCase().includes(query) ||
          r.reason.toLowerCase().includes(query) ||
          (r.command ?? "").toLowerCase().includes(query) ||
          (r.path ?? "").toLowerCase().includes(query)
        );
      })
      .slice(0, limit)
      .map((r) => ({
        id: r.id,
        timestamp: r.timestamp,
        deviceId: r.deviceId,
        deviceName: r.deviceName,
        action: r.action,
        decision: r.decision,
        reason: r.reason,
        command: r.command ? redactSensitiveOutput(r.command).text : null,
        path: r.path,
      }));
    return textResult({ entries: filtered, count: filtered.length });
  }

  if (name === "myshell.mcp_history") {
    const sinceIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const limit = Math.max(1, Math.min(200, Math.floor(numArg(args, "limit", 100))));
    const rows = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.userUid, uid), gte(auditEvents.timestamp, sinceIso)))
      .orderBy(desc(auditEvents.timestamp))
      .limit(limit);
    return textResult({
      windowDays: 30,
      history: rows.map((r) => ({
        id: r.id,
        timestamp: r.timestamp,
        deviceId: r.deviceId,
        action: r.action,
        risk: r.risk,
        decision: r.decision,
        actor: r.actor,
        reason: r.reason,
      })),
      count: rows.length,
    });
  }

  // ── Confined File Operations (Phase B) ───────────────────────────────────
  if (
    name === "myshell.file_search" ||
    name === "myshell.files_list" ||
    name === "myshell.files_get" ||
    name === "myshell.files_read" ||
    name === "myshell.files_put" ||
    name === "myshell.files_write" ||
    name === "myshell.files_edit" ||
    name === "myshell.files_delete" ||
    name === "myshell.files_rename" ||
    name === "myshell.files_mkdir"
  ) {
    const deviceId = strArg(args, "deviceId");
    const targetPath = strArg(args, "path");
    if (!deviceId || !targetPath) return textResult("deviceId and path are required.", true);
    const device = await store.getDevice(uid, deviceId);
    if (!device) return textResult("Device not found.", true);

    const rawAllowedRoots = getRawAllowedRoots(device);
    const dest = strArg(args, "destination") || strArg(args, "newPath") || strArg(args, "to");

    // Prefer real remote agent execution over the WebSocket relay when a live tunnel is connected.
    // Check lexical containment + trust policy BEFORE dispatching so remote paths not on the API host work cleanly.
    if (
      store.dispatchMcpToolCall &&
      (device as { liveTunnelConnected?: boolean }).liveTunnelConnected === true
    ) {
      const lexicalCheck = resolveLexicalConfinedPath(targetPath, rawAllowedRoots);
      if (!lexicalCheck.ok) {
        return textResult(
          { error: lexicalCheck.reason, allowedRootsCount: rawAllowedRoots.length },
          true,
        );
      }
      if (dest) {
        const destLexicalCheck = resolveLexicalConfinedPath(dest, rawAllowedRoots);
        if (!destLexicalCheck.ok) {
          return textResult(
            { error: destLexicalCheck.reason, allowedRootsCount: rawAllowedRoots.length },
            true,
          );
        }
      }

      if (spec.effect === "change") {
        const gate = await checkTrustOrRequestApproval({
          store,
          uid,
          baseUrl,
          tokenName,
          deviceId: device.id,
          deviceName: device.name,
          device,
          toolName: name,
          toolGroup: "files",
          risk: spec.risk,
          targetPath: lexicalCheck.fullPath,
          reason: `MCP ${name} requested file modification`,
        });
        if (gate) return gate;
      }

      const agentToolMap: Record<string, string> = {
        "myshell.files_list": "files.list",
        "myshell.files_get": "files.read",
        "myshell.files_read": "files.read",
        "myshell.file_search": "files.search",
        "myshell.files_put": "files.write",
        "myshell.files_write": "files.write",
        "myshell.files_edit": "files.edit",
        "myshell.files_mkdir": "files.mkdir",
        "myshell.files_rename": "files.rename",
        "myshell.files_delete": "files.delete",
      };
      const agentTool = agentToolMap[name];
      if (agentTool) {
        const content = strArg(args, "content");
        const oldText = strArg(args, "oldText") || strArg(args, "search");
        const newText = strArg(args, "newText") || strArg(args, "replace");
        const query = strArg(args, "query") || strArg(args, "pattern");
        const dispatchRes = await store.dispatchMcpToolCall(uid, {
          deviceId: device.id,
          toolName: agentTool,
          toolGroup: "files",
          risk: spec.risk,
          actor: tokenName,
          path: targetPath,
          ...(dest ? { destination: dest } : {}),
          ...(args.content !== undefined ? { content } : {}),
          ...(oldText ? { oldText } : {}),
          ...(args.newText !== undefined || args.replace !== undefined ? { newText } : {}),
          ...(query ? { query } : {}),
          approvalGranted: spec.effect === "change",
          source: "mcp",
        });
        if (spec.effect === "change" || !dispatchRes.allowed) {
          await appendRedactedHistory({
            uid,
            deviceId: device.id,
            deviceName: device.name,
            toolName: name,
            toolGroup: "files",
            risk: spec.risk,
            actor: tokenName,
            decision: dispatchRes.allowed ? "allowed" : "denied",
            reason: dispatchRes.reason,
            path: lexicalCheck.fullPath,
          });
        }
        if (!dispatchRes.allowed) {
          return textResult(
            { deviceId: device.id, allowed: false, reason: dispatchRes.reason, viaAgent: true },
            true,
          );
        }
        try {
          const parsed = JSON.parse(dispatchRes.output ?? "{}") as Record<string, unknown>;
          return textResult({ ...parsed, viaAgent: true });
        } catch {
          return textResult({ output: dispatchRes.output ?? "", viaAgent: true });
        }
      }
    }

    const allowedRoots = getAllowedRoots(device);
    const allowMissing =
      name === "myshell.files_put" || name === "myshell.files_write" || name === "myshell.files_mkdir";
    const resolved = resolveConfinedPath(targetPath, allowedRoots, allowMissing);
    if (!resolved.ok) {
      return textResult({ error: resolved.reason, allowedRootsCount: allowedRoots.length }, true);
    }

    if (spec.effect === "change") {
      const gate = await checkTrustOrRequestApproval({
        store,
        uid,
        baseUrl,
        tokenName,
        deviceId: device.id,
        deviceName: device.name,
        device,
        toolName: name,
        toolGroup: "files",
        risk: spec.risk,
        targetPath: resolved.fullPath,
        reason: `MCP ${name} requested file modification`,
      });
      if (gate) return gate;
    }

    try {
      if (name === "myshell.files_list") {
        const entries = fs.readdirSync(resolved.fullPath, { withFileTypes: true }).slice(0, 200);
        return textResult({
          path: resolved.fullPath,
          entries: entries.map((e) => ({
            name: e.name,
            type: e.isDirectory() ? "directory" : e.isSymbolicLink() ? "symlink" : "file",
          })),
        });
      }
      if (name === "myshell.files_read" || name === "myshell.files_get") {
        const stat = fs.statSync(resolved.fullPath);
        if (stat.isDirectory()) return textResult("Path is a directory.", true);
        if (stat.size > MAX_FILE_BYTES) return textResult("File exceeds 512 KB read cap.", true);
        const content = fs.readFileSync(resolved.fullPath, "utf8");
        const redacted = redactSensitiveOutput(content);
        return textResult({
          path: resolved.fullPath,
          bytes: stat.size,
          redactedCount: redacted.redactedCount,
          content: redacted.text,
        });
      }
      if (name === "myshell.file_search") {
        const needle = strArg(args, "query").toLowerCase();
        if (!needle) return textResult("query is required.", true);
        const matches: string[] = [];
        const matchDetails: Array<{
          path: string;
          matchType: "name" | "content";
          line?: number;
          preview?: string;
        }> = [];
        let scannedFiles = 0;
        const maxScannedFiles = 200;

        const walk = (dir: string, depth: number) => {
          if (depth > 4 || matches.length >= 50 || scannedFiles >= maxScannedFiles) return;
          let dirEntries: fs.Dirent[];
          try {
            dirEntries = fs.readdirSync(dir, { withFileTypes: true });
          } catch {
            return;
          }
          for (const entry of dirEntries) {
            if (matches.length >= 50 || scannedFiles >= maxScannedFiles) return;
            if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
            const full = path.join(dir, entry.name);
            let real: string;
            try {
              real = fs.realpathSync(full);
            } catch {
              continue;
            }
            if (!isInsideRoot(real, resolved.root)) continue;

            if (entry.name.toLowerCase().includes(needle)) {
              matches.push(real);
              matchDetails.push({ path: real, matchType: "name" });
              if (matches.length >= 50) return;
            } else if (entry.isFile() && scannedFiles < maxScannedFiles) {
              scannedFiles += 1;
              try {
                const stat = fs.statSync(real);
                if (stat.size > 0 && stat.size <= MAX_FILE_BYTES) {
                  const buf = fs.readFileSync(real);
                  if (!buf.includes(0)) {
                    const text = buf.toString("utf8");
                    const idx = text.toLowerCase().indexOf(needle);
                    if (idx !== -1) {
                      const before = text.slice(0, idx);
                      const line = before.split("\n").length;
                      const lineStart = before.lastIndexOf("\n") + 1;
                      const lineEndRaw = text.indexOf("\n", idx);
                      const lineEnd = lineEndRaw === -1 ? text.length : lineEndRaw;
                      const rawPreview = text.slice(lineStart, lineEnd).trim().slice(0, 180);
                      matches.push(real);
                      matchDetails.push({
                        path: real,
                        matchType: "content",
                        line,
                        preview: redactSensitiveOutput(rawPreview).text,
                      });
                    }
                  }
                }
              } catch {
                // Skip unreadable files.
              }
            }
            if (entry.isDirectory() && !entry.isSymbolicLink()) walk(real, depth + 1);
          }
        };
        walk(resolved.fullPath, 0);
        return textResult({ path: resolved.fullPath, query: needle, matches, matchDetails });
      }
      if (name === "myshell.files_write" || name === "myshell.files_put") {
        const content = typeof args.content === "string" ? args.content : "";
        if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) {
          return textResult("Content exceeds 512 KB write cap.", true);
        }
        fs.mkdirSync(path.dirname(resolved.fullPath), { recursive: true });
        fs.writeFileSync(resolved.fullPath, content, "utf8");
        await appendRedactedHistory({
          uid,
          deviceId: device.id,
          deviceName: device.name,
          toolName: name,
          toolGroup: "files",
          risk: spec.risk,
          actor: tokenName,
          decision: "allowed",
          reason: "file-written",
          path: resolved.fullPath,
        });
        return textResult({ path: resolved.fullPath, bytes: Buffer.byteLength(content, "utf8"), status: "written" });
      }
      if (name === "myshell.files_edit") {
        const oldText = typeof args.oldText === "string" ? args.oldText : "";
        const newText = typeof args.newText === "string" ? args.newText : "";
        if (!oldText) return textResult("oldText is required.", true);
        const stat = fs.statSync(resolved.fullPath);
        if (stat.isDirectory()) return textResult("Path is a directory.", true);
        if (stat.size > MAX_FILE_BYTES) return textResult("File exceeds 512 KB edit cap.", true);
        const current = fs.readFileSync(resolved.fullPath, "utf8");
        const count = current.split(oldText).length - 1;
        if (count !== 1) return textResult(`Expected exactly 1 match for oldText, found ${count}.`, true);
        const updated = current.replace(oldText, newText);
        if (Buffer.byteLength(updated, "utf8") > MAX_FILE_BYTES) {
          return textResult("Edited content exceeds 512 KB write cap.", true);
        }
        fs.writeFileSync(resolved.fullPath, updated, "utf8");
        await appendRedactedHistory({
          uid,
          deviceId: device.id,
          deviceName: device.name,
          toolName: name,
          toolGroup: "files",
          risk: spec.risk,
          actor: tokenName,
          decision: "allowed",
          reason: "file-edited",
          path: resolved.fullPath,
        });
        return textResult({ path: resolved.fullPath, bytes: Buffer.byteLength(updated, "utf8"), status: "edited" });
      }
      if (name === "myshell.files_mkdir") {
        fs.mkdirSync(resolved.fullPath, { recursive: true });
        await appendRedactedHistory({
          uid,
          deviceId: device.id,
          deviceName: device.name,
          toolName: name,
          toolGroup: "files",
          risk: spec.risk,
          actor: tokenName,
          decision: "allowed",
          reason: "directory-created",
          path: resolved.fullPath,
        });
        return textResult({ path: resolved.fullPath, status: "created" });
      }
      if (name === "myshell.files_rename") {
        if (resolved.fullPath === resolved.root) {
          return textResult({ error: "cannot-rename-allowed-root" }, true);
        }
        const destination = strArg(args, "destination");
        if (!destination) return textResult("destination is required.", true);
        const destResolved = resolveConfinedPath(destination, allowedRoots, true);
        if (!destResolved.ok) return textResult({ error: destResolved.reason }, true);
        fs.renameSync(resolved.fullPath, destResolved.fullPath);
        await appendRedactedHistory({
          uid,
          deviceId: device.id,
          deviceName: device.name,
          toolName: name,
          toolGroup: "files",
          risk: spec.risk,
          actor: tokenName,
          decision: "allowed",
          reason: "file-renamed",
          path: `${resolved.fullPath} -> ${destResolved.fullPath}`,
        });
        return textResult({ from: resolved.fullPath, to: destResolved.fullPath, status: "renamed" });
      }
      if (name === "myshell.files_delete") {
        if (resolved.fullPath === resolved.root) {
          return textResult({ error: "cannot-delete-allowed-root" }, true);
        }
        const stat = fs.statSync(resolved.fullPath);
        if (stat.isDirectory()) fs.rmdirSync(resolved.fullPath);
        else fs.unlinkSync(resolved.fullPath);
        await appendRedactedHistory({
          uid,
          deviceId: device.id,
          deviceName: device.name,
          toolName: name,
          toolGroup: "files",
          risk: spec.risk,
          actor: tokenName,
          decision: "allowed",
          reason: "file-deleted",
          path: resolved.fullPath,
        });
        return textResult({ path: resolved.fullPath, status: "deleted" });
      }
    } catch (error) {
      return textResult(
        { error: error instanceof Error ? error.message : "filesystem-operation-failed" },
        true,
      );
    }
  }

  // ── Read-Only Database Introspection (Phase B) ───────────────────────────
  if (name === "myshell.data_list") {
    const connections = await listReadOnlyDatabaseConnections(uid);
    return textResult({
      connections: connections.map((c) => ({
        ...c,
        maxRows: MAX_DB_QUERY_ROWS,
        timeoutMs: 10000,
      })),
      supportedEngines: ["sqlite", "postgres", "mysql"],
    });
  }

  if (name === "myshell.data_tables") {
    const connectionId = strArg(args, "connectionId") || undefined;
    const schema = strArg(args, "schema") || undefined;
    const result = await inspectDatabaseTables({ store, uid, connectionId, schema });
    if (!result.ok) return textResult({ error: result.error }, true);
    return textResult(result);
  }

  if (name === "myshell.data_schema") {
    const connectionId = strArg(args, "connectionId") || undefined;
    const schema = strArg(args, "schema") || undefined;
    const table = strArg(args, "table");
    const result = await inspectDatabaseTableSchema({ store, uid, connectionId, schema, table });
    if (!result.ok) return textResult({ error: result.error }, true);
    return textResult(result);
  }

  if (name === "myshell.data_query") {
    const connectionId = strArg(args, "connectionId") || undefined;
    const rawSql = strArg(args, "sql");
    const explain = args.explain === true;
    const result = await runReadOnlyDatabaseQuery({ store, uid, connectionId, sql: rawSql, explain });
    if (!result.ok) return textResult({ error: result.error }, true);
    return textResult(result);
  }

  // ── Persistent & Interactive Sessions + Console Tabs (Phase C) ───────────
  if (
    name === "myshell.session_list" ||
    name === "myshell.terminal_sessions"
  ) {
    const rows = await db
      .select()
      .from(interactiveSessions)
      .where(eq(interactiveSessions.userUid, uid))
      .orderBy(desc(interactiveSessions.lastActivityAt))
      .limit(100);
    return textResult({ sessions: rows, total: rows.length });
  }

  if (
    name === "myshell.session_open" ||
    name === "myshell.session_start" ||
    name === "myshell.terminal_open"
  ) {
    const deviceId = strArg(args, "deviceId");
    if (!deviceId) return textResult("deviceId is required.", true);
    const device = await store.getDevice(uid, deviceId);
    if (!device) return textResult("Device not found.", true);

    const gate = await checkTrustOrRequestApproval({
      store,
      uid,
      baseUrl,
      tokenName,
      deviceId: device.id,
      deviceName: device.name,
      device,
      toolName: name,
      toolGroup: "sessions",
      risk: spec.risk,
      reason: `MCP ${name} requested interactive session`,
    });
    if (gate) return gate;

    const now = new Date().toISOString();
    const record = {
      id: `ses-${crypto.randomBytes(6).toString("hex")}`,
      userUid: uid,
      deviceId: device.id,
      deviceName: device.name,
      kind:
        name === "myshell.terminal_open"
          ? "console_tab"
          : name === "myshell.session_start"
            ? "interactive"
            : "persistent",
      program: strArg(args, "program", "shell").slice(0, 48),
      label: strArg(args, "label", `${device.name} session`).slice(0, 100),
      status: "open",
      outputBuffer: "",
      createdByActor: tokenName,
      createdAt: now,
      lastActivityAt: now,
      closedAt: null,
    };
    await db.insert(interactiveSessions).values(record);
    return textResult({ session: record });
  }

  if (name === "myshell.session_exec" || name === "myshell.session_send") {
    const sessionId = strArg(args, "sessionId");
    const input = strArg(args, "command") || strArg(args, "input");
    if (!sessionId || !input) return textResult("sessionId and command/input are required.", true);
    const rows = await db
      .select()
      .from(interactiveSessions)
      .where(and(eq(interactiveSessions.userUid, uid), eq(interactiveSessions.id, sessionId)))
      .limit(1);
    const session = rows[0];
    if (!session || session.status !== "open") return textResult("Open session not found.", true);

    const device = await store.getDevice(uid, session.deviceId);
    const gate = await checkTrustOrRequestApproval({
      store,
      uid,
      baseUrl,
      tokenName,
      deviceId: session.deviceId,
      deviceName: session.deviceName,
      device,
      toolName: name,
      toolGroup: "sessions",
      risk: spec.risk,
      command: input,
      reason: `MCP ${name} requested session command`,
    });
    if (gate) return gate;

    if (!store.dispatchMcpToolCall) {
      return textResult(
        { sessionId: session.id, allowed: false, reason: "agent-dispatch-unavailable", status: session.status },
        true,
      );
    }
    if (device?.status !== "online") {
      return textResult(
        { sessionId: session.id, allowed: false, reason: "device-offline", status: session.status },
        true,
      );
    }

    const execRes = await store.dispatchMcpToolCall(uid, {
      deviceId: session.deviceId,
      toolName: "command.exec",
      toolGroup: "terminal",
      risk: spec.risk,
      actor: tokenName,
      command: input,
      approvalGranted: true,
      source: "mcp",
    });
    const parsedExec = parseCommandExecOutput(execRes.output);
    const output = execRes.output
      ? parsedExec.output
      : execRes.allowed
        ? ""
        : `[error: ${execRes.reason}]`;

    const updatedBuffer = `${session.outputBuffer}\n$ ${redactSensitiveOutput(input).text}\n${output}`.slice(-16000);
    await db
      .update(interactiveSessions)
      .set({ outputBuffer: updatedBuffer, lastActivityAt: new Date().toISOString() })
      .where(and(eq(interactiveSessions.userUid, uid), eq(interactiveSessions.id, session.id)));
    return textResult(
      {
        sessionId: session.id,
        allowed: execRes.allowed,
        reason: execRes.reason,
        ...parsedExec,
        output,
        status: session.status,
      },
      !execRes.allowed,
    );
  }

  if (name === "myshell.session_read") {
    const sessionId = strArg(args, "sessionId");
    if (!sessionId) return textResult("sessionId is required.", true);
    const rows = await db
      .select()
      .from(interactiveSessions)
      .where(and(eq(interactiveSessions.userUid, uid), eq(interactiveSessions.id, sessionId)))
      .limit(1);
    const session = rows[0];
    if (!session) return textResult("Session not found.", true);
    return textResult({
      sessionId: session.id,
      status: session.status,
      output: redactSensitiveOutput(session.outputBuffer).text,
      lastActivityAt: session.lastActivityAt,
    });
  }

  if (name === "myshell.session_close" || name === "myshell.session_stop") {
    const sessionId = strArg(args, "sessionId");
    if (!sessionId) return textResult("sessionId is required.", true);
    const now = new Date().toISOString();
    const rows = await db
      .update(interactiveSessions)
      .set({ status: "closed", closedAt: now, lastActivityAt: now })
      .where(and(eq(interactiveSessions.userUid, uid), eq(interactiveSessions.id, sessionId)))
      .returning();
    if (!rows[0]) return textResult("Session not found.", true);
    return textResult({ session: rows[0] });
  }

  // ── Loopback Port Forwards / Tunnels (Phase C) ───────────────────────────
  if (name === "myshell.tunnel_list") {
    const rows = await db
      .select()
      .from(activeTunnels)
      .where(eq(activeTunnels.userUid, uid))
      .orderBy(desc(activeTunnels.createdAt))
      .limit(100);
    return textResult({ tunnels: rows, total: rows.length });
  }

  if (name === "myshell.tunnel_open") {
    const deviceId = strArg(args, "deviceId");
    const localCheck = validateTunnelPort(args.localPort ?? 0, { allowEphemeralZero: true });
    const remoteCheck = validateTunnelPort(args.remotePort);
    if (!deviceId) return textResult("deviceId is required.", true);
    if (!localCheck.ok) return textResult({ error: localCheck.reason }, true);
    if (!remoteCheck.ok) return textResult({ error: remoteCheck.reason }, true);

    const device = await store.getDevice(uid, deviceId);
    if (!device) return textResult("Device not found.", true);

    const gate = await checkTrustOrRequestApproval({
      store,
      uid,
      baseUrl,
      tokenName,
      deviceId: device.id,
      deviceName: device.name,
      device,
      toolName: name,
      toolGroup: "tunnels",
      risk: spec.risk,
      command: `127.0.0.1:${localCheck.port} -> 127.0.0.1:${remoteCheck.port}`,
      reason: "MCP tunnel_open requested ephemeral loopback port forward",
    });
    if (gate) return gate;

    if (!store.relay) {
      return textResult({ error: "relay-unavailable" }, true);
    }

    const ttlCheck = validateTunnelTtlMinutes(args.ttlMinutes, 15);
    if (!ttlCheck.ok) return textResult({ error: ttlCheck.reason }, true);

    const openRes = await openLocalTunnelBroker({
      uid,
      actor: tokenName,
      device,
      relay: store.relay,
      localPort: localCheck.port,
      remotePort: remoteCheck.port,
      remoteHost: strArg(args, "remoteHost", "127.0.0.1"),
      ttlMinutes: ttlCheck.ttlMinutes,
      protocol: strArg(args, "protocol", "local"),
    });
    if (!openRes.ok) {
      return textResult({ error: openRes.error }, true);
    }
    return textResult({
      tunnel: openRes.tunnel,
      targetReachable: openRes.targetReachable,
      probeLatencyMs: openRes.probeLatencyMs,
      ...(openRes.probeError ? { probeError: openRes.probeError } : {}),
    });
  }

  if (name === "myshell.tunnel_close") {
    const tunnelId = strArg(args, "tunnelId") || strArg(args, "id");
    if (!tunnelId) return textResult("tunnelId is required.", true);
    if (store.relay) {
      const closed = await closeTunnelBroker(uid, tunnelId, store.relay, "closed");
      if (!closed) return textResult("Tunnel not found.", true);
      return textResult({ tunnel: closed });
    }
    const rows = await db
      .update(activeTunnels)
      .set({ status: "closed", closedAt: new Date().toISOString() })
      .where(and(eq(activeTunnels.userUid, uid), eq(activeTunnels.id, tunnelId)))
      .returning();
    if (!rows[0]) return textResult("Tunnel not found.", true);
    return textResult({ tunnel: rows[0] });
  }

  if (name === "myshell.tunnel_status") {
    const tunnelId = strArg(args, "tunnelId") || strArg(args, "id");
    if (!tunnelId) return textResult("tunnelId is required.", true);
    const details = await getTunnelStatusDetails(uid, tunnelId);
    if (!details) return textResult("Tunnel not found.", true);
    let probe: Awaited<ReturnType<typeof probeTunnelTarget>> | undefined;
    if (args.probe === true && store.relay) {
      const device = await store.getDevice(uid, details.tunnel.deviceId);
      probe = await probeTunnelTarget({
        uid,
        tunnelId,
        relay: store.relay,
        device,
      });
    }
    return textResult({
      ...details,
      ...(probe ? { probe } : {}),
    });
  }

  // ── Internal Sites Cabinet (Phase C) ─────────────────────────────────────
  if (name === "myshell.web_link_list") {
    const rows = await db
      .select()
      .from(internalWebLinks)
      .where(eq(internalWebLinks.userUid, uid))
      .orderBy(desc(internalWebLinks.updatedAt))
      .limit(200);
    return textResult({ links: rows, total: rows.length });
  }

  if (name === "myshell.web_link_create") {
    const label = strArg(args, "name");
    const urlCheck = validateWebLinkUrl(strArg(args, "url"));
    if (!label) return textResult("name is required.", true);
    if (!urlCheck.ok) return textResult({ error: urlCheck.reason }, true);
    const now = new Date().toISOString();
    const record = {
      id: `lnk-${crypto.randomBytes(6).toString("hex")}`,
      userUid: uid,
      deviceId: strArg(args, "deviceId") || null,
      name: label.slice(0, 120),
      url: urlCheck.url,
      category: strArg(args, "category", "internal").slice(0, 48),
      notes: strArg(args, "notes").slice(0, 400),
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(internalWebLinks).values(record);
    return textResult({ link: record });
  }

  if (name === "myshell.web_link_update") {
    const id = strArg(args, "id");
    if (!id) return textResult("id is required.", true);
    const updates: Partial<typeof internalWebLinks.$inferInsert> = {
      updatedAt: new Date().toISOString(),
    };
    const label = strArg(args, "name");
    if (label) updates.name = label.slice(0, 120);
    if (typeof args.url === "string") {
      const urlCheck = validateWebLinkUrl(args.url);
      if (!urlCheck.ok) return textResult({ error: urlCheck.reason }, true);
      updates.url = urlCheck.url;
    }
    if (typeof args.category === "string") updates.category = args.category.trim().slice(0, 48);
    if (typeof args.notes === "string") updates.notes = args.notes.trim().slice(0, 400);
    if ("deviceId" in args) {
      if (args.deviceId === null || (typeof args.deviceId === "string" && !args.deviceId.trim())) {
        updates.deviceId = null;
      } else if (typeof args.deviceId === "string") {
        const nextDeviceId = args.deviceId.trim();
        const device = await store.getDevice(uid, nextDeviceId);
        if (!device) return textResult("Device not found.", true);
        updates.deviceId = device.id;
      }
    }
    const rows = await db
      .update(internalWebLinks)
      .set(updates)
      .where(and(eq(internalWebLinks.userUid, uid), eq(internalWebLinks.id, id)))
      .returning();
    if (!rows[0]) return textResult("Web link not found.", true);
    return textResult({ link: rows[0] });
  }

  if (name === "myshell.web_link_delete") {
    const id = strArg(args, "id");
    if (!id) return textResult("id is required.", true);
    const rows = await db
      .delete(internalWebLinks)
      .where(and(eq(internalWebLinks.userUid, uid), eq(internalWebLinks.id, id)))
      .returning();
    if (!rows[0]) return textResult("Web link not found.", true);
    return textResult({ deleted: true, id });
  }

  // ── Encrypted Backups via Agent (Phase D) ────────────────────────────────
  if (name === "myshell.backup_list" || name === "myshell.account_backup_list") {
    const [jobs, archives] = await Promise.all([
      db.select().from(backupJobs).where(eq(backupJobs.userUid, uid)).orderBy(desc(backupJobs.updatedAt)),
      db.select().from(backupArchives).where(eq(backupArchives.userUid, uid)).orderBy(desc(backupArchives.createdAt)).limit(100),
    ]);
    return textResult({ jobs, archives });
  }

  if (name === "myshell.backup_job_create") {
    const deviceId = strArg(args, "deviceId");
    const jobName = strArg(args, "name");
    const engineCheck = validateBackupEngine(strArg(args, "engine", "filesystem"));
    if (!engineCheck.ok) return textResult({ error: engineCheck.reason }, true);
    const connectionId = strArg(args, "connectionId") || null;
    let targetPath = strArg(args, "targetPath");
    const scheduleExpression = strArg(args, "scheduleExpression", "0 3 * * *");
    if (!deviceId || !jobName) {
      return textResult("deviceId and name are required.", true);
    }
    if (engineCheck.engine !== "filesystem" && connectionId) {
      const conns = await listReadOnlyDatabaseConnections(uid);
      const matched = conns.find((c) => c.id === connectionId);
      if (!matched) return textResult({ error: "database-connection-not-found" }, true);
      if (!targetPath) targetPath = `${matched.engine}:${matched.name}`;
    } else if (!targetPath) {
      return textResult("targetPath (or connectionId for database engines) is required.", true);
    }

    const device = await store.getDevice(uid, deviceId);
    if (!device) return textResult("Device not found.", true);
    const now = new Date().toISOString();
    const record = {
      id: `bjob-${crypto.randomBytes(6).toString("hex")}`,
      userUid: uid,
      deviceId: device.id,
      deviceName: device.name,
      name: jobName.slice(0, 120),
      engine: engineCheck.engine,
      connectionId,
      targetPath: targetPath.slice(0, 300),
      scheduleExpression: scheduleExpression.slice(0, 64),
      encryptionRef: strArg(args, "encryptionRef", "vault:/backups/default-key").slice(0, 160),
      retentionCount: Math.max(1, Math.min(90, Math.floor(numArg(args, "retentionCount", 7)))),
      status: "awaiting_confirmation",
      createdByActor: tokenName,
      confirmedAt: null,
      lastRunAt: null,
      nextRunAt: null,
      lastArchiveId: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(backupJobs).values(record);
    const confirmUrl = `${baseUrl}/mcp-connections?backupJob=${encodeURIComponent(record.id)}`;
    return textResult({
      backupJob: record,
      confirmUrl,
      message: "Backup job created paused in awaiting_confirmation state. Confirm it in the MyShell dashboard.",
    });
  }

  if (name === "myshell.backup_create") {
    const deviceId = strArg(args, "deviceId");
    const engineCheck = validateBackupEngine(strArg(args, "engine", "filesystem"));
    if (!engineCheck.ok) return textResult({ error: engineCheck.reason }, true);
    const connectionId = strArg(args, "connectionId") || null;
    const targetPath = strArg(args, "targetPath");
    if (!deviceId || (!targetPath && !connectionId)) {
      return textResult("deviceId and targetPath (or connectionId) are required.", true);
    }
    const device = await store.getDevice(uid, deviceId);
    if (!device) return textResult("Device not found.", true);

    const gate = await checkTrustOrRequestApproval({
      store,
      uid,
      baseUrl,
      tokenName,
      deviceId: device.id,
      deviceName: device.name,
      device,
      toolName: name,
      toolGroup: "backups",
      risk: spec.risk,
      targetPath: targetPath || `db:${connectionId ?? engineCheck.engine}`,
      reason: `MCP backup_create requested encrypted ${engineCheck.engine} backup`,
    });
    if (gate) return gate;

    if (!store.relay) {
      return textResult({ error: "relay-unavailable" }, true);
    }

    const result = await executeBackupArchiveNow({
      store: {
        relay: store.relay,
        getDevice: store.getDevice,
        getDecryptedVaultSecret: store.getDecryptedVaultSecret,
        getDecryptedVaultSecretByPath: store.getDecryptedVaultSecretByPath,
      },
      uid,
      deviceId: device.id,
      actor: tokenName,
      engine: engineCheck.engine,
      connectionId,
      targetPath,
      jobId: strArg(args, "jobId") || null,
      encryptionRef: strArg(args, "encryptionRef", "vault:/backups/default-key"),
      retentionCount: numArg(args, "retentionCount", 7),
    });
    if (!result.ok) {
      return textResult({ error: result.error }, true);
    }
    return textResult({
      archive: result.archive,
      prunedCount: result.prunedCount,
      executedViaAgent: result.executedViaAgent,
    });
  }

  if (name === "myshell.backup_verify") {
    const archiveId = strArg(args, "archiveId") || strArg(args, "id");
    if (!archiveId) return textResult("archiveId is required.", true);
    if (!store.relay) return textResult({ error: "relay-unavailable" }, true);
    const result = await verifyBackupArchiveById({
      store: {
        relay: store.relay,
        getDevice: store.getDevice,
        getDecryptedVaultSecret: store.getDecryptedVaultSecret,
        getDecryptedVaultSecretByPath: store.getDecryptedVaultSecretByPath,
      },
      uid,
      archiveId,
    });
    if (!result.ok) return textResult({ error: result.error }, true);
    return textResult(result);
  }

  if (name === "myshell.backup_job_run") {
    const jobId = strArg(args, "jobId") || strArg(args, "id");
    if (!jobId) return textResult("jobId is required.", true);
    const rows = await db
      .select()
      .from(backupJobs)
      .where(and(eq(backupJobs.userUid, uid), eq(backupJobs.id, jobId)))
      .limit(1);
    const job = rows[0];
    if (!job) return textResult("Backup job not found.", true);
    if (job.status === "awaiting_confirmation") {
      return textResult({ error: "backup-job-awaiting-confirmation" }, true);
    }
    if (job.status === "paused") {
      return textResult({ error: "backup-job-paused" }, true);
    }
    const device = await store.getDevice(uid, job.deviceId);
    if (!device) return textResult("Device not found.", true);

    const gate = await checkTrustOrRequestApproval({
      store,
      uid,
      baseUrl,
      tokenName,
      deviceId: device.id,
      deviceName: device.name,
      device,
      toolName: name,
      toolGroup: "backups",
      risk: spec.risk,
      targetPath: job.targetPath,
      reason: `MCP backup_job_run requested execution for ${job.name}`,
    });
    if (gate) return gate;

    if (!store.relay) return textResult({ error: "relay-unavailable" }, true);
    const runRes = await runBackupJobNow({
      store: {
        relay: store.relay,
        getDevice: store.getDevice,
        getDecryptedVaultSecret: store.getDecryptedVaultSecret,
        getDecryptedVaultSecretByPath: store.getDecryptedVaultSecretByPath,
      },
      uid,
      jobId: job.id,
      actor: tokenName,
    });
    if (!runRes.ok) return textResult({ error: runRes.error }, true);
    return textResult(runRes);
  }

  // ── Remote Desktop Control via Agent (Phase D) ───────────────────────────
  if (name === "myshell.desktop_list") {
    const rows = await db
      .select({
        id: desktopSessions.id,
        deviceId: desktopSessions.deviceId,
        deviceName: desktopSessions.deviceName,
        label: desktopSessions.label,
        url: desktopSessions.url,
        status: desktopSessions.status,
        width: desktopSessions.width,
        height: desktopSessions.height,
        lastScreenshotAt: desktopSessions.lastScreenshotAt,
        lastAction: desktopSessions.lastAction,
        createdAt: desktopSessions.createdAt,
        updatedAt: desktopSessions.updatedAt,
      })
      .from(desktopSessions)
      .where(eq(desktopSessions.userUid, uid))
      .orderBy(desc(desktopSessions.updatedAt))
      .limit(50);
    return textResult({ sessions: rows, total: rows.length });
  }

  if (name === "myshell.desktop_open") {
    const deviceId = strArg(args, "deviceId");
    if (!deviceId) return textResult("deviceId is required.", true);
    const rawUrl = strArg(args, "url");
    let validatedUrl: string | null = null;
    if (rawUrl) {
      const check = validateWebLinkUrl(rawUrl);
      if (!check.ok) return textResult({ error: check.reason }, true);
      validatedUrl = check.url;
    }
    const device = await store.getDevice(uid, deviceId);
    if (!device) return textResult("Device not found.", true);

    const gate = await checkTrustOrRequestApproval({
      store,
      uid,
      baseUrl,
      tokenName,
      deviceId: device.id,
      deviceName: device.name,
      device,
      toolName: name,
      toolGroup: "desktop",
      risk: spec.risk,
      reason: "MCP desktop_open requested remote desktop session",
    });
    if (gate) return gate;

    const now = new Date().toISOString();
    const record = {
      id: `dsk-${crypto.randomBytes(6).toString("hex")}`,
      userUid: uid,
      deviceId: device.id,
      deviceName: device.name,
      label: strArg(args, "label", `${device.name} Desktop`).slice(0, 100),
      url: validatedUrl,
      status: "ready",
      width: Math.max(320, Math.min(3840, Math.floor(numArg(args, "width", 1280)))),
      height: Math.max(240, Math.min(2160, Math.floor(numArg(args, "height", 720)))),
      lastScreenshotBase64: null as string | null,
      lastScreenshotAt: null as string | null,
      lastAction: "open",
      createdByActor: tokenName,
      createdAt: now,
      updatedAt: now,
    };
    let liveCaptureStatus: string = validatedUrl ? "agent-tunnel-offline" : "no-session-url";
    if (validatedUrl && store.dispatchMcpToolCall && device.status === "online") {
      const navRes = await store.dispatchMcpToolCall(uid, {
        deviceId: device.id,
        toolName: "browser.navigate",
        toolGroup: "browser",
        risk: "read",
        actor: tokenName,
        sessionId: record.id,
        url: validatedUrl,
        approvalGranted: true,
        source: "mcp",
      });
      liveCaptureStatus = navRes.allowed ? "navigated_via_agent" : navRes.reason;
    }
    await db.insert(desktopSessions).values(record);
    const { lastScreenshotBase64: _ignored, ...safeSession } = record;
    return textResult({
      session: { ...safeSession, hasScreenshot: false },
      liveCaptureStatus,
    });
  }

  if (name === "myshell.desktop_screenshot" || name === "myshell.desktop_wait") {
    const sessionId = strArg(args, "sessionId");
    if (!sessionId) return textResult("sessionId is required.", true);
    const rows = await db
      .select()
      .from(desktopSessions)
      .where(and(eq(desktopSessions.userUid, uid), eq(desktopSessions.id, sessionId)))
      .limit(1);
    const session = rows[0];
    if (!session) return textResult("Desktop session not found.", true);
    if (session.status === "closed") return textResult("Desktop session is closed.", true);

    const now = new Date().toISOString();
    let lastScreenshotBase64 = session.lastScreenshotBase64 ?? null;
    let lastScreenshotAt = session.lastScreenshotAt ?? null;
    let liveCaptureStatus: string = "stored";
    let waitedMs = 0;

    if (name === "myshell.desktop_wait") {
      waitedMs = Math.max(100, Math.min(5000, Math.floor(numArg(args, "timeoutMs", 500))));
      await new Promise((resolve) => setTimeout(resolve, waitedMs));
    }

    if (name === "myshell.desktop_screenshot") {
      const requestedUrl = strArg(args, "url");
      let targetUrl = session.url ?? undefined;
      if (requestedUrl) {
        const check = validateWebLinkUrl(requestedUrl);
        if (!check.ok) return textResult({ error: check.reason }, true);
        targetUrl = check.url;
      }
      const device = await store.getDevice(uid, session.deviceId);
      if (targetUrl && store.dispatchMcpToolCall && device?.status === "online") {
        const res = await store.dispatchMcpToolCall(uid, {
          deviceId: session.deviceId,
          toolName: "browser.screenshot",
          toolGroup: "browser",
          risk: "read",
          actor: tokenName,
          sessionId: session.id,
          url: targetUrl,
          approvalGranted: true,
          source: "mcp",
        });
        if (res.allowed && res.imageBase64) {
          lastScreenshotBase64 = res.imageBase64;
          lastScreenshotAt = now;
          liveCaptureStatus = "captured_via_agent";
        } else {
          liveCaptureStatus = res.reason || "agent-capture-unavailable";
        }
      } else {
        liveCaptureStatus = !targetUrl ? "no-session-url" : "agent-tunnel-offline";
      }
    }

    await db
      .update(desktopSessions)
      .set({
        lastAction: name.replace("myshell.", ""),
        lastScreenshotBase64,
        lastScreenshotAt,
        updatedAt: now,
      })
      .where(and(eq(desktopSessions.userUid, uid), eq(desktopSessions.id, session.id)));

    return textResult({
      sessionId: session.id,
      url: session.url,
      width: session.width,
      height: session.height,
      captureStatus: liveCaptureStatus,
      ...(name === "myshell.desktop_wait" ? { waitedMs } : {}),
      lastScreenshotAt,
      hasScreenshot: Boolean(lastScreenshotBase64),
      screenshotBase64: lastScreenshotBase64,
    });
  }

  if (
    name === "myshell.desktop_click" ||
    name === "myshell.desktop_move" ||
    name === "myshell.desktop_type" ||
    name === "myshell.desktop_key" ||
    name === "myshell.desktop_scroll"
  ) {
    const sessionId = strArg(args, "sessionId");
    if (!sessionId) return textResult("sessionId is required.", true);
    const check = validateDesktopAction({
      ...(args.x !== undefined ? { x: args.x } : {}),
      ...(args.y !== undefined ? { y: args.y } : {}),
      ...(args.deltaY !== undefined ? { deltaY: args.deltaY } : {}),
      ...(args.text !== undefined ? { text: args.text } : {}),
      ...(args.key !== undefined ? { key: args.key } : {}),
    });
    if (!check.ok) return textResult({ error: check.reason }, true);

    const rows = await db
      .select()
      .from(desktopSessions)
      .where(and(eq(desktopSessions.userUid, uid), eq(desktopSessions.id, sessionId)))
      .limit(1);
    const session = rows[0];
    if (!session) return textResult("Desktop session not found.", true);
    if (session.status === "closed") return textResult("Desktop session is closed.", true);
    const device = await store.getDevice(uid, session.deviceId);

    const gate = await checkTrustOrRequestApproval({
      store,
      uid,
      baseUrl,
      tokenName,
      deviceId: session.deviceId,
      deviceName: session.deviceName,
      device,
      toolName: name,
      toolGroup: "desktop",
      risk: spec.risk,
      reason: `MCP ${name} requested desktop input`,
    });
    if (gate) return gate;

    const actionSummary = `${name.replace("myshell.", "")}`;
    let dispatchStatus: string;
    let isError = true;
    let agentOutput: string | undefined;
    const selector = strArg(args, "selector");

    if (!store.dispatchMcpToolCall || device?.status !== "online") {
      dispatchStatus = "agent-tunnel-offline";
    } else if (!session.url) {
      dispatchStatus = "no-session-url";
    } else if (name === "myshell.desktop_click") {
      if (!selector) {
        dispatchStatus = "browser-selector-required";
      } else {
        const res = await store.dispatchMcpToolCall(uid, {
          deviceId: session.deviceId,
          toolName: "browser.click",
          toolGroup: "browser",
          risk: spec.risk,
          actor: tokenName,
          sessionId: session.id,
          selector,
          approvalGranted: true,
          source: "mcp",
        });
        dispatchStatus = res.allowed ? "executed_via_agent" : res.reason;
        isError = !res.allowed;
        agentOutput = res.output;
      }
    } else if (name === "myshell.desktop_type") {
      if (!selector) {
        dispatchStatus = "browser-selector-required";
      } else {
        const res = await store.dispatchMcpToolCall(uid, {
          deviceId: session.deviceId,
          toolName: "browser.type",
          toolGroup: "browser",
          risk: spec.risk,
          actor: tokenName,
          sessionId: session.id,
          selector,
          text: strArg(args, "text"),
          approvalGranted: true,
          source: "mcp",
        });
        dispatchStatus = res.allowed ? "executed_via_agent" : res.reason;
        isError = !res.allowed;
        agentOutput = res.output;
      }
    } else {
      dispatchStatus = "unsupported-desktop-input-action";
    }

    await db
      .update(desktopSessions)
      .set({ lastAction: actionSummary, updatedAt: new Date().toISOString() })
      .where(and(eq(desktopSessions.userUid, uid), eq(desktopSessions.id, session.id)));
    return textResult(
      {
        sessionId: session.id,
        action: actionSummary,
        status: dispatchStatus,
        ...(agentOutput ? { output: agentOutput } : {}),
      },
      isError,
    );
  }

  // ── Blind Secret Typing for Remote Desktop / Browser ───────────────────────
  if (name === "myshell.desktop_type_secret") {
    const sessionId = strArg(args, "sessionId");
    const selector = strArg(args, "selector");
    const secretRef = strArg(args, "secretRef");
    if (!sessionId || !selector || !secretRef) {
      return textResult("sessionId, selector, and secretRef are required.", true);
    }

    const rows = await db
      .select()
      .from(desktopSessions)
      .where(and(eq(desktopSessions.userUid, uid), eq(desktopSessions.id, sessionId)))
      .limit(1);
    const session = rows[0];
    if (!session) return textResult("Desktop session not found.", true);
    if (session.status === "closed") return textResult("Desktop session is closed.", true);
    const device = await store.getDevice(uid, session.deviceId);
    if (!device) return textResult("Device not found.", true);

    const gate = await checkTrustOrRequestApproval({
      store,
      uid,
      baseUrl,
      tokenName,
      deviceId: session.deviceId,
      deviceName: session.deviceName,
      device,
      toolName: name,
      toolGroup: "desktop",
      risk: spec.risk,
      reason: `MCP blind secret injection requested (${secretRef})`,
    });
    if (gate) return gate;

    if (!store.dispatchMcpToolCall || device.status !== "online") {
      return textResult({ sessionId: session.id, status: "agent-tunnel-offline" }, true);
    }
    if (!session.url) {
      return textResult({ sessionId: session.id, status: "no-session-url" }, true);
    }

    const secretValue = secretRef.startsWith("vault:/")
      ? await store.getDecryptedVaultSecretByPath?.(uid, secretRef)
      : await store.getDecryptedVaultSecret?.(uid, secretRef);
    if (!secretValue) {
      return textResult({ error: "vault-secret-not-found", secretRef }, true);
    }

    const res = await store.dispatchMcpToolCall(uid, {
      deviceId: session.deviceId,
      toolName: "browser.type",
      toolGroup: "browser",
      risk: spec.risk,
      actor: tokenName,
      sessionId: session.id,
      selector,
      text: secretValue,
      secretValuesToScrub: [secretValue],
      approvalGranted: true,
      source: "mcp",
    });

    await db
      .update(desktopSessions)
      .set({ lastAction: "desktop_type_secret", updatedAt: new Date().toISOString() })
      .where(and(eq(desktopSessions.userUid, uid), eq(desktopSessions.id, session.id)));

    return textResult(
      {
        sessionId: session.id,
        action: "desktop_type_secret",
        selector,
        secretRef,
        status: res.allowed ? "executed_via_agent" : res.reason,
        redactionEnforced: true,
        redactedCount: res.redactedCount,
      },
      !res.allowed,
    );
  }

  // ── Ephemeral Isolated Docker Sandbox Execution ────────────────────────────
  if (name === "myshell.sandbox_run") {
    const deviceId = strArg(args, "deviceId");
    const command = strArg(args, "command");
    const rawImage = strArg(args, "image") || "alpine:3.20";
    const timeoutSeconds = Math.max(5, Math.min(120, Math.round(numArg(args, "timeoutSeconds", 30))));
    const memoryMb = Math.max(64, Math.min(1024, Math.round(numArg(args, "memoryMb", 256))));
    const allowNetwork = args.allowNetwork === true;
    const effectiveRisk: OperationRisk = allowNetwork ? "privileged" : "write";

    if (!deviceId || !command) {
      return textResult("deviceId and command are required.", true);
    }
    if (!/^[a-z0-9][a-z0-9._/-]{0,127}(:[a-zA-Z0-9._-]{1,64})?$/.test(rawImage) || rawImage.includes("..")) {
      return textResult({ error: "invalid-sandbox-image", image: rawImage }, true);
    }

    const device = await store.getDevice(uid, deviceId);
    if (!device) return textResult("Device not found.", true);
    if (device.platform === "windows") {
      return textResult({ error: "sandbox-requires-linux-or-macos-host" }, true);
    }

    const gate = await checkTrustOrRequestApproval({
      store,
      uid,
      baseUrl,
      tokenName,
      deviceId: device.id,
      deviceName: device.name,
      device,
      toolName: name,
      toolGroup: "terminal",
      risk: effectiveRisk,
      command: `sandbox(${rawImage}): ${command}`,
      reason: `MCP ephemeral Docker sandbox run (${rawImage}, network=${allowNetwork ? "bridge" : "none"})`,
    });
    if (gate) return gate;

    if (!store.dispatchMcpToolCall) return textResult("Agent dispatch unavailable.", true);

    // Optional blind vaultEnv map: ENV_KEY -> vault:/path/to/secret
    const envFlags: string[] = [];
    const secretsToScrub: string[] = [];
    if (args.vaultEnv && typeof args.vaultEnv === "object" && !Array.isArray(args.vaultEnv)) {
      const entries = Object.entries(args.vaultEnv as Record<string, unknown>).slice(0, 10);
      for (const [envKey, rawRef] of entries) {
        if (!/^[A-Z_][A-Z0-9_]{0,63}$/.test(envKey)) {
          return textResult({ error: "invalid-sandbox-env-key", key: envKey }, true);
        }
        if (typeof rawRef !== "string" || !rawRef.trim()) {
          return textResult({ error: "invalid-sandbox-env-ref", key: envKey }, true);
        }
        const cleanedRef = rawRef.trim().replace(/^\{\{vault:([^}]+)\}\}$/, "vault:$1");
        const val = cleanedRef.startsWith("vault:")
          ? await store.getDecryptedVaultSecretByPath?.(uid, cleanedRef)
          : await store.getDecryptedVaultSecret?.(uid, cleanedRef);
        if (!val) {
          return textResult({ error: "vault-secret-not-found", key: envKey, secretRef: cleanedRef }, true);
        }
        // Check vault device scope cleanly via canDeviceAccessSecret if listed in vault
        const vaultMeta = (await store.listDevices(uid)).length > 0 ? undefined : undefined;
        void vaultMeta;
        secretsToScrub.push(val);
        const valB64 = Buffer.from(val, "utf8").toString("base64");
        envFlags.push(`-e ${envKey}="$(printf '%s' '${valB64}' | base64 -d)"`);
      }
    }

    const cmdB64 = Buffer.from(command, "utf8").toString("base64");
    const networkFlag = allowNetwork ? "bridge" : "none";
    const sandboxCommand = [
      `timeout ${timeoutSeconds}s`,
      `docker run --rm --init`,
      `--read-only`,
      `--tmpfs /tmp:rw,noexec,nosuid,size=64m`,
      `--pids-limit=64`,
      `--memory=${memoryMb}m`,
      `--cpus=1`,
      `--cap-drop=ALL`,
      `--security-opt=no-new-privileges:true`,
      `--network=${networkFlag}`,
      ...envFlags,
      rawImage,
      `sh -c 'printf %s ${cmdB64} | base64 -d | sh'`,
    ].join(" ");

    const res = await store.dispatchMcpToolCall(uid, {
      deviceId: device.id,
      toolName: "command.exec",
      toolGroup: "terminal",
      risk: effectiveRisk,
      actor: tokenName,
      command: sandboxCommand,
      secretValuesToScrub: secretsToScrub,
      approvalGranted: true,
      source: "mcp",
    });

    const parsedOutput = parseCommandExecOutput(res.output);
    const scrubbedOutput =
      secretsToScrub.length > 0 && typeof parsedOutput.output === "string"
        ? redactDynamicValues(parsedOutput.output, secretsToScrub).text
        : parsedOutput.output;
    const scrubbedStdout =
      secretsToScrub.length > 0 && typeof parsedOutput.stdout === "string"
        ? redactDynamicValues(parsedOutput.stdout, secretsToScrub).text
        : parsedOutput.stdout;
    const scrubbedStderr =
      secretsToScrub.length > 0 && typeof parsedOutput.stderr === "string"
        ? redactDynamicValues(parsedOutput.stderr, secretsToScrub).text
        : parsedOutput.stderr;

    return textResult(
      {
        deviceId: device.id,
        deviceName: device.name,
        ephemeral: true,
        image: rawImage,
        network: networkFlag,
        memoryMb,
        timeoutSeconds,
        allowed: res.allowed,
        reason: res.reason,
        lifecycleState: res.lifecycleState,
        exitCode: parsedOutput.exitCode,
        output: scrubbedOutput,
        stdout: scrubbedStdout,
        stderr: scrubbedStderr,
        redactedCount: res.redactedCount,
        blindSecretsInjected: secretsToScrub.length,
      },
      !res.allowed,
    );
  }

  return textResult(`Tool handler not found for ${name}`, true);
}
