import { isIP } from "node:net";
import type {
  EnvVariableRecord,
  ServiceAuthType,
  ServiceTransport,
} from "@myshell/contracts";

function isPrivateOrLoopbackIpV4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4 || parts.some((p) => !/^\d+$/.test(p) || Number(p) > 255)) {
    return false;
  }
  const a = Number(parts[0]);
  const b = Number(parts[1]);
  if (a === 127 || a === 0) return true;
  if (a === 10) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

export function isPrivateOrLoopbackHost(rawTarget: string): boolean {
  if (!rawTarget || typeof rawTarget !== "string") return false;
  let host = rawTarget.trim();
  try {
    const parsed = new URL(rawTarget.includes("://") ? rawTarget : `http://${rawTarget}`);
    host = parsed.hostname;
  } catch {}
  host = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".local") || host === "::1") return true;
  if (isIP(host) === 6) {
    return host === "::1" || host.startsWith("fd") || host.startsWith("fc") || host.startsWith("fe80");
  }
  return isPrivateOrLoopbackIpV4(host);
}

/**
 * Validates proxy service URLs against SSRF:
 * - Always rejects non-http/https schemes and cloud metadata IPs (169.254.169.254 / metadata.google.internal).
 * - For `direct-http` (cloud backend fetches directly), rejects loopback & private RFC1918 addresses.
 * - For `device-tunnel` (executed inside a paired device's local tunnel), allows localhost/private LAN services on that host.
 */
export function validateServiceEndpointUrl(
  rawUrl: string,
  transport: ServiceTransport,
): { ok: true; url: URL } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: "invalid-endpoint-url" };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "unsupported-url-scheme" };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) {
    return { ok: false, error: "missing-endpoint-host" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "endpoint-credentials-not-allowed" };
  }

  if (
    host === "169.254.169.254" ||
    host === "metadata.google.internal" ||
    host.endsWith(".internal")
  ) {
    return { ok: false, error: "metadata-host-blocked" };
  }

  if (transport === "direct-http" || transport === "streamable-http") {
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      isPrivateOrLoopbackIpV4(host)
    ) {
      return { ok: false, error: "private-host-requires-device-tunnel" };
    }
    // Until the direct transport can pin and validate IPv6 destinations, fail closed
    // for IPv6 literals rather than allowing loopback, ULA, or link-local targets.
    if (isIP(host) === 6) {
      return { ok: false, error: "ipv6-direct-host-not-supported" };
    }
  }

  return { ok: true, url: parsed };
}


/** Reads at most maxBytes from an upstream response, cancelling the stream on overflow. */
export async function readResponseTextLimited(
  response: Response,
  maxBytes = 64 * 1024,
): Promise<{ text: string; truncated: boolean }> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError("invalid-response-size-limit");
  }
  if (!response.body) return { text: "", truncated: false };

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let remaining = maxBytes;
  let text = "";
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > remaining) {
        if (remaining > 0) text += decoder.decode(value.subarray(0, remaining), { stream: true });
        truncated = true;
        await reader.cancel();
        break;
      }
      text += decoder.decode(value, { stream: true });
      remaining -= value.byteLength;
    }
    if (!truncated) text += decoder.decode();
    return { text, truncated };
  } finally {
    reader.releaseLock();
  }
}

/** Resolves a service-relative path without allowing it to replace the configured origin. */
export function resolveServiceTargetUrl(
  base: URL,
  rawPath?: string,
): { ok: true; url: URL } | { ok: false; error: string } {
  const path = rawPath?.trim();
  if (!path) return { ok: true, url: new URL(base.toString()) };
  if (/[\u0000-\u001f\u007f\\]/.test(path)) {
    return { ok: false, error: "invalid-service-path" };
  }

  try {
    const baseHref = base.pathname.endsWith("/") ? `${base.origin}${base.pathname}` : `${base.origin}${base.pathname}/`;
    const target = new URL(path, baseHref);
    if (target.origin !== base.origin || target.username || target.password) {
      return { ok: false, error: "cross-origin-service-path-blocked" };
    }
    return { ok: true, url: target };
  } catch {
    return { ok: false, error: "invalid-service-path" };
  }
}

export function buildAuthHeadersForService(
  authType: ServiceAuthType,
  token: string | undefined,
  authHeaderName?: string,
): Record<string, string> {
  if (!token || authType === "none") return {};
  if (authType === "bearer") {
    return { Authorization: `Bearer ${token}` };
  }
  if (authType === "basic") {
    const encoded = token.includes(":")
      ? Buffer.from(token, "utf8").toString("base64")
      : token;
    return { Authorization: `Basic ${encoded}` };
  }
  const headerName =
    authHeaderName && /^[a-zA-Z0-9-]+$/.test(authHeaderName.trim())
      ? authHeaderName.trim()
      : "X-API-Key";
  return { [headerName]: token };
}

export interface PullEnvEntry {
  key: string;
  value: string;
}

export interface MergedEnvPlan {
  toPush: Array<{ id: string; key: string; value: string }>;
  toUpsertFromDevice: Array<{ key: string; value: string }>;
  conflicts: Array<{ key: string; cloudValue: string; deviceValue: string }>;
}

/**
 * Pure two-way environment synchronization planner between MyShell cloud records
 * and a paired device's local .myshell/env.json entries.
 */
export function planTwoWayEnvSync(
  cloudEntries: Array<{
    id: string;
    key: string;
    value: string;
    isSecret: boolean;
    syncDirection: "two-way" | "push-only" | "pull-only";
    syncStatus: string;
  }>,
  deviceEntries: PullEnvEntry[],
  mode: "push" | "pull" | "two-way",
): MergedEnvPlan {
  const deviceMap = new Map<string, string>();
  for (const item of deviceEntries) {
    const cleanKey = item.key.trim().toUpperCase();
    if (cleanKey) deviceMap.set(cleanKey, item.value);
  }

  const cloudByKey = new Map(cloudEntries.map((entry) => [entry.key, entry]));
  const toPush: MergedEnvPlan["toPush"] = [];
  const toUpsertFromDevice: MergedEnvPlan["toUpsertFromDevice"] = [];
  const conflicts: MergedEnvPlan["conflicts"] = [];

  for (const entry of cloudEntries) {
    const remoteVal = deviceMap.get(entry.key);
    if (mode === "push") {
      if (entry.syncDirection !== "pull-only") {
        toPush.push({ id: entry.id, key: entry.key, value: entry.value });
      }
      continue;
    }
    if (mode === "pull") {
      if (
        remoteVal !== undefined &&
        entry.syncDirection !== "push-only" &&
        !entry.isSecret &&
        remoteVal !== entry.value
      ) {
        toUpsertFromDevice.push({ key: entry.key, value: remoteVal });
      }
      continue;
    }
    // two-way merge
    if (remoteVal === undefined) {
      if (entry.syncDirection !== "pull-only") {
        toPush.push({ id: entry.id, key: entry.key, value: entry.value });
      }
    } else if (remoteVal !== entry.value) {
      if (entry.syncDirection === "push-only") {
        toPush.push({ id: entry.id, key: entry.key, value: entry.value });
      } else if (entry.syncDirection === "pull-only" && !entry.isSecret) {
        toUpsertFromDevice.push({ key: entry.key, value: remoteVal });
      } else if (entry.syncStatus === "pending-push") {
        toPush.push({ id: entry.id, key: entry.key, value: entry.value });
      } else if (!entry.isSecret) {
        conflicts.push({
          key: entry.key,
          cloudValue: entry.value,
          deviceValue: remoteVal,
        });
        // Keep authoritative cloud push unless pulled explicitly
        toPush.push({ id: entry.id, key: entry.key, value: entry.value });
      }
    }
  }

  if (mode === "pull" || mode === "two-way") {
    for (const [key, val] of deviceMap) {
      if (!cloudByKey.has(key)) {
        toUpsertFromDevice.push({ key, value: val });
      }
    }
  }

  return { toPush, toUpsertFromDevice, conflicts };
}

export function filterAiReadableEnv(vars: EnvVariableRecord[]): Array<{
  key: string;
  value: string;
  scope: string;
  targetId?: string;
  isSecret: boolean;
}> {
  return vars
    .filter((item) => item.scope === "ai-readable" || (!item.isSecret && item.scope === "service"))
    .map((item) => {
      const out: {
        key: string;
        value: string;
        scope: string;
        targetId?: string;
        isSecret: boolean;
      } = {
        key: item.key,
        value: item.isSecret ? "[SECRET_REDACTED]" : item.value,
        scope: item.scope,
        isSecret: item.isSecret,
      };
      if (item.targetId) out.targetId = item.targetId;
      return out;
    });
}
