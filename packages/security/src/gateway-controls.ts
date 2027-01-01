import type { DevicePolicy, OperationRisk } from "./policy.js";

export type GatewayTrustLevel = 1 | 2 | 3 | 4 | 5;
export type GatewayApprovalDuration = "once" | "for_1h" | "always";
export type GatewayScheduleKind = "cron" | "interval";
export type GatewayScheduleStatus = "awaiting_confirmation" | "active" | "paused";

export const ONE_TIME_SECRET_TTL_MS = 24 * 60 * 60 * 1000;
export const APPROVAL_ONE_HOUR_MS = 60 * 60 * 1000;
export const SCHEDULE_MISSED_RUN_CUTOFF_MS = 5 * 60 * 1000;

const PATH_SEGMENT_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export function normalizeVaultPath(rawPath?: string | null, fallbackName?: string): string {
  const candidate = (rawPath && rawPath.trim().length > 0 ? rawPath : fallbackName ?? "").trim();
  if (!candidate) throw new Error("vault-path-required");
  const stripped = candidate.replace(/^vault:/i, "").trim().replace(/\\/g, "/");
  const segments = stripped.split("/").filter(Boolean);
  if (segments.length === 0) throw new Error("vault-path-required");
  const cleaned: string[] = [];
  for (const segment of segments) {
    if (segment === "." || segment === "..") {
      throw new Error("invalid-vault-path-traversal");
    }
    const normalized = rawPath && rawPath.trim().length > 0
      ? segment
      : segment.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
    if (!normalized || !PATH_SEGMENT_RE.test(normalized)) {
      throw new Error(`invalid-vault-path-segment:${segment}`);
    }
    cleaned.push(normalized);
  }
  return `/${cleaned.join("/")}`;
}

export function extractEnvironmentPrefix(normalizedPath: string): string {
  const clean = normalizeVaultPath(normalizedPath);
  const parts = clean.split("/").filter(Boolean);
  if (parts.length <= 1) return "/";
  return `/${parts[0]}`;
}

export function parseSecretRef(ref: string): { path: string } | null {
  const trimmed = ref.trim();
  if (!trimmed.toLowerCase().startsWith("vault:/")) return null;
  try {
    return { path: normalizeVaultPath(trimmed) };
  } catch {
    return null;
  }
}

export function matchesVaultPrefix(secretPath: string, prefix?: string | null): boolean {
  if (!prefix || prefix.trim() === "" || prefix.trim() === "/") return true;
  let normalizedPrefix: string;
  try {
    normalizedPrefix = normalizeVaultPath(prefix);
  } catch {
    return false;
  }
  return secretPath === normalizedPrefix || secretPath.startsWith(`${normalizedPrefix}/`);
}

export interface SecretAccessCandidate {
  path: string;
  scope: string;
  deviceId?: string | null;
  allowedDeviceIds?: string[];
  isOneTime?: boolean;
  consumedAt?: string | null;
  expiresAt?: string | null;
}

export function canDeviceAccessSecret(
  secret: SecretAccessCandidate,
  deviceId: string,
  nowMs = Date.now(),
): { allowed: boolean; reason: string } {
  if (secret.isOneTime && secret.consumedAt) {
    return { allowed: false, reason: "secret-already-consumed" };
  }
  if (secret.expiresAt) {
    const exp = Date.parse(secret.expiresAt);
    if (Number.isFinite(exp) && exp <= nowMs) {
      return { allowed: false, reason: "secret-expired" };
    }
  }
  const allowlist = (secret.allowedDeviceIds ?? []).filter(Boolean);
  if (allowlist.length > 0) {
    return allowlist.includes(deviceId)
      ? { allowed: true, reason: "permitted" }
      : { allowed: false, reason: "device-not-in-secret-allowlist" };
  }
  if (secret.scope === "device" && secret.deviceId) {
    return secret.deviceId === deviceId
      ? { allowed: true, reason: "permitted" }
      : { allowed: false, reason: "secret-scoped-to-other-device" };
  }
  return { allowed: true, reason: "permitted" };
}

export function isValidTrustLevel(value: unknown): value is GatewayTrustLevel {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5;
}

export interface TrustLevelPreset {
  level: GatewayTrustLevel;
  mode: DevicePolicy["mode"];
  shellEnabled: boolean;
  requireApprovalFor: OperationRisk[];
  labelEn: string;
  labelAr: string;
  summaryEn: string;
  summaryAr: string;
}

export const TRUST_LEVEL_PRESETS: Record<GatewayTrustLevel, TrustLevelPreset> = {
  1: {
    level: 1,
    mode: "read-only",
    shellEnabled: false,
    requireApprovalFor: ["read", "write", "destructive", "privileged"],
    labelEn: "Check with me first",
    labelAr: "استأذني أولاً",
    summaryEn: "Read-only ceiling; every action asks for human approval.",
    summaryAr: "سقف قراءة فقط؛ كل عملية تتطلب موافقة بشرية.",
  },
  2: {
    level: 2,
    mode: "restricted",
    shellEnabled: false,
    requireApprovalFor: ["write", "destructive", "privileged"],
    labelEn: "Ask about bigger changes",
    labelAr: "اسأل عن التغييرات الكبيرة",
    summaryEn: "Reads run directly; writes, deletes, and privileged actions require approval.",
    summaryAr: "القراءة تعمل مباشرة؛ الكتابة والحذف والصلاحيات العالية تتطلب موافقة.",
  },
  3: {
    level: 3,
    mode: "restricted",
    shellEnabled: true,
    requireApprovalFor: ["destructive", "privileged"],
    labelEn: "Routine work",
    labelAr: "عمل روتيني",
    summaryEn: "Balanced default: reads and routine writes run; destructive and privileged actions ask.",
    summaryAr: "الافتراضي المتوازن: القراءة والكتابة الروتينية تعملان؛ الحذف والصلاحيات العالية تتطلب موافقة.",
  },
  4: {
    level: 4,
    mode: "full",
    shellEnabled: true,
    requireApprovalFor: ["privileged"],
    labelEn: "Confident",
    labelAr: "ثقة عالية",
    summaryEn: "Most operations execute automatically; only privileged actions pause for approval.",
    summaryAr: "معظم العمليات تنفذ تلقائياً؛ الصلاحيات العالية فقط تنتظر الموافقة.",
  },
  5: {
    level: 5,
    mode: "full",
    shellEnabled: true,
    requireApprovalFor: [],
    labelEn: "Fully trust",
    labelAr: "ثقة كاملة",
    summaryEn: "Autonomous execution inside allowed paths and device-local safety ceiling.",
    summaryAr: "تنفيذ ذاتي داخل المسارات المسموحة وسقف الأمان المحلي للجهاز.",
  },
};

export function resolveEffectiveTrustLevel(
  deviceOverride: GatewayTrustLevel | null | undefined,
  workspaceDefault: GatewayTrustLevel = 5,
): GatewayTrustLevel {
  return isValidTrustLevel(deviceOverride) ? deviceOverride : workspaceDefault;
}

export function applyTrustLevelToPolicy(
  level: GatewayTrustLevel,
  base: DevicePolicy,
): DevicePolicy {
  const preset = TRUST_LEVEL_PRESETS[level];
  return {
    mode: preset.mode,
    shellEnabled: preset.shellEnabled,
    allowedPaths: [...base.allowedPaths],
    blockedCommands: [...base.blockedCommands],
    requireApprovalFor: [...preset.requireApprovalFor],
  };
}

export function computeApprovalGrantExpiry(
  duration: GatewayApprovalDuration,
  nowMs = Date.now(),
): string | undefined {
  if (duration === "for_1h") {
    return new Date(nowMs + APPROVAL_ONE_HOUR_MS).toISOString();
  }
  return undefined;
}

import { validateCommandPattern, suggestCommandPattern } from "@myshell/contracts";
export { validateCommandPattern, suggestCommandPattern };

const PATTERN_CONTROL_OR_CHAIN_RE = /[\x00-\x1f\x7f;&|`<>()$\n\r]/;

export function matchesCommandPattern(pattern: string, command: string): boolean {
  const checked = validateCommandPattern(pattern);
  if (!checked.ok) return false;
  const cmd = command.trim().replace(/\s+/g, " ");
  if (!cmd || PATTERN_CONTROL_OR_CHAIN_RE.test(cmd)) return false;

  const patternTokens = checked.pattern.split(" ");
  const cmdTokens = cmd.split(" ");

  for (let i = 0; i < patternTokens.length; i += 1) {
    const pt = patternTokens[i]!;
    if (pt === "*" && i === patternTokens.length - 1) {
      // Trailing `cmd *` matches zero or more remaining arguments on the same command.
      return true;
    }
    const ct = cmdTokens[i];
    if (ct === undefined) return false;
    if (pt === "*") continue;
    if (pt.includes("*")) {
      const escaped = pt.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
      if (!new RegExp(`^${escaped}$`).test(ct)) return false;
    } else if (pt !== ct) {
      return false;
    }
  }
  return cmdTokens.length === patternTokens.length;
}

export interface ApprovalGrantCandidate {
  deviceId: string;
  toolName: string;
  risk: OperationRisk;
  duration: Exclude<GatewayApprovalDuration, "once">;
  status: "active" | "expired" | "revoked";
  commandPattern?: string | null;
  expiresAt?: string | null;
  revokedAt?: string | null;
}

export function isApprovalGrantActive(
  grant: ApprovalGrantCandidate,
  request: { deviceId: string; toolName: string; risk: OperationRisk; command?: string },
  nowMs = Date.now(),
): boolean {
  if (grant.status !== "active" || grant.revokedAt) return false;
  if (grant.deviceId !== request.deviceId) return false;
  if (grant.duration === "for_1h") {
    if (!grant.expiresAt) return false;
    const exp = Date.parse(grant.expiresAt);
    if (!Number.isFinite(exp) || exp <= nowMs) return false;
  } else if (grant.expiresAt) {
    const exp = Date.parse(grant.expiresAt);
    if (Number.isFinite(exp) && exp <= nowMs) return false;
  }
  const toolMatch = grant.toolName === "*" || grant.toolName === request.toolName;
  const riskMatch = grant.risk === request.risk;
  if (!toolMatch || !riskMatch) return false;

  if (grant.commandPattern && grant.commandPattern.trim().length > 0) {
    if (!request.command) return false;
    return matchesCommandPattern(grant.commandPattern, request.command);
  }
  return true;
}

export function parseIntervalExpressionMs(expression: string): number | null {
  const match = /^(\d{1,5})\s*(s|m|h|d)$/i.exec(expression.trim());
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2]!.toLowerCase();
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const multiplier =
    unit === "s" ? 1_000 : unit === "m" ? 60_000 : unit === "h" ? 3_600_000 : 86_400_000;
  const ms = amount * multiplier;
  if (ms < 60_000 || ms > 30 * 86_400_000) return null;
  return ms;
}

function parseCronField(field: string, min: number, max: number): Set<number> | null {
  const values = new Set<number>();
  const parts = field.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  for (const part of parts) {
    const [rangePart, stepPart] = part.split("/");
    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart)) return null;
      step = Number(stepPart);
      if (step < 1 || step > max - min + 1) return null;
    }
    let start = min;
    let end = max;
    if (rangePart === "*") {
      start = min;
      end = max;
    } else if (rangePart && rangePart.includes("-")) {
      const [aStr, bStr] = rangePart.split("-");
      if (!aStr || !bStr || !/^\d+$/.test(aStr) || !/^\d+$/.test(bStr)) return null;
      start = Number(aStr);
      end = Number(bStr);
      if (start < min || end > max || start > end) return null;
    } else if (rangePart && /^\d+$/.test(rangePart)) {
      start = Number(rangePart);
      end = stepPart !== undefined ? max : start;
      if (start < min || start > max) return null;
    } else {
      return null;
    }
    for (let v = start; v <= end; v += step) {
      values.add(v);
    }
  }
  return values.size > 0 ? values : null;
}

export interface ParsedCron {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  domWildcard: boolean;
  dowWildcard: boolean;
}

export function parseCronExpression(expression: string): ParsedCron | null {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const minutes = parseCronField(fields[0]!, 0, 59);
  const hours = parseCronField(fields[1]!, 0, 23);
  const daysOfMonth = parseCronField(fields[2]!, 1, 31);
  const months = parseCronField(fields[3]!, 1, 12);
  const rawDow = fields[4]!.replace(/\b7\b/g, "0");
  const daysOfWeek = parseCronField(rawDow, 0, 6);
  if (!minutes || !hours || !daysOfMonth || !months || !daysOfWeek) return null;
  return {
    minutes,
    hours,
    daysOfMonth,
    months,
    daysOfWeek,
    domWildcard: fields[2] === "*",
    dowWildcard: fields[4] === "*",
  };
}

export function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function validateScheduleExpression(
  kind: GatewayScheduleKind,
  expression: string,
  timezone = "UTC",
): { valid: boolean; reason?: string; intervalMs?: number } {
  if (!isValidTimezone(timezone)) {
    return { valid: false, reason: "invalid-timezone" };
  }
  if (kind === "interval") {
    const ms = parseIntervalExpressionMs(expression);
    if (ms === null) return { valid: false, reason: "invalid-interval-expression" };
    return { valid: true, intervalMs: ms };
  }
  if (!parseCronExpression(expression)) {
    return { valid: false, reason: "invalid-cron-expression" };
  }
  return { valid: true };
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function getZonedParts(dateMs: number, formatter: Intl.DateTimeFormat) {
  const parts = formatter.formatToParts(new Date(dateMs));
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let weekday = 0;
  for (const part of parts) {
    if (part.type === "month") month = Number(part.value);
    else if (part.type === "day") day = Number(part.value);
    else if (part.type === "hour") hour = Number(part.value) % 24;
    else if (part.type === "minute") minute = Number(part.value);
    else if (part.type === "weekday") weekday = WEEKDAY_MAP[part.value] ?? 0;
  }
  return { month, day, hour, minute, weekday };
}

export function computeNextScheduleRun(
  kind: GatewayScheduleKind,
  expression: string,
  timezone = "UTC",
  fromMs = Date.now(),
): string | null {
  if (kind === "interval") {
    const ms = parseIntervalExpressionMs(expression);
    if (ms === null) return null;
    return new Date(fromMs + ms).toISOString();
  }
  const cron = parseCronExpression(expression);
  if (!cron || !isValidTimezone(timezone)) return null;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
    hour12: false,
  });

  // Start at the next whole minute boundary
  let cursor = Math.floor(fromMs / 60_000) * 60_000 + 60_000;
  const maxMs = cursor + 366 * 24 * 60 * 60_000;
  while (cursor <= maxMs) {
    const p = getZonedParts(cursor, formatter);
    if (!cron.months.has(p.month)) {
      cursor += 24 * 60 * 60_000;
      continue;
    }
    const domMatch = cron.daysOfMonth.has(p.day);
    const dowMatch = cron.daysOfWeek.has(p.weekday);
    const dayMatches =
      cron.domWildcard && cron.dowWildcard
        ? true
        : cron.domWildcard
          ? dowMatch
          : cron.dowWildcard
            ? domMatch
            : domMatch || dowMatch;
    if (!dayMatches) {
      cursor += 60 * 60_000;
      continue;
    }
    if (!cron.hours.has(p.hour)) {
      cursor += (60 - p.minute) * 60_000;
      continue;
    }
    if (cron.minutes.has(p.minute)) {
      return new Date(cursor).toISOString();
    }
    cursor += 60_000;
  }
  return null;
}

export type ScheduleTickDecision =
  | { action: "skip-inactive" }
  | { action: "not-due" }
  | { action: "missed-cutoff"; nextRunAt: string | null }
  | { action: "skipped-overlap"; nextRunAt: string | null }
  | { action: "run"; nextRunAt: string | null };

export function evaluateScheduleTick(
  schedule: {
    status: GatewayScheduleStatus;
    kind: GatewayScheduleKind;
    expression: string;
    timezone: string;
    nextRunAt?: string | null;
  },
  nowMs = Date.now(),
  hasActiveOverlap = false,
): ScheduleTickDecision {
  if (schedule.status !== "active") return { action: "skip-inactive" };
  if (!schedule.nextRunAt) return { action: "not-due" };
  const dueMs = Date.parse(schedule.nextRunAt);
  if (!Number.isFinite(dueMs) || dueMs > nowMs) return { action: "not-due" };

  const nextRunAt = computeNextScheduleRun(
    schedule.kind,
    schedule.expression,
    schedule.timezone,
    nowMs,
  );
  if (nowMs - dueMs > SCHEDULE_MISSED_RUN_CUTOFF_MS) {
    return { action: "missed-cutoff", nextRunAt };
  }
  if (hasActiveOverlap) {
    return { action: "skipped-overlap", nextRunAt };
  }
  return { action: "run", nextRunAt };
}
