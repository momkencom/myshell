import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import type { DevicePolicyConfig, DeviceUpdatePackage, OperationRisk } from "@myshell/contracts";
import {
  evaluateDevicePolicy,
  hasWildcardAllowedRoot,
  isAllowedRootsWildcard,
  redactSensitiveOutput,
} from "@myshell/security";

const execFileAsync = promisify(execFile);

const MAX_FILE_BYTES = 512 * 1024;
const MAX_OUTPUT_BYTES = 128 * 1024;
const MAX_SEARCH_RESULTS = 100;
const MAX_DOWNLOAD_BYTES = 500 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const COMMAND_TIMEOUT_MS = 15_000;
const SHELL_META_REGEX = /[;&|`$<>()\n\r\0]/;

export const DEFAULT_ALLOWED_COMMANDS = [
  "uptime",
  "uname",
  "hostname",
  "whoami",
  "date",
  "df",
  "free",
  "ls",
  "pwd",
  "id",
  "ps",
  "git status",
  "git log",
  "git branch",
  "node -v",
  "npm -v",
];

export interface AgentOpResult {
  allowed: boolean;
  reason: string;
  output?: string;
  redactedCount: number;
  truncated: boolean;
}

export function tokenizeSimpleCommand(raw: string): string[] | null {
  const trimmed = raw.trim();
  if (!trimmed || SHELL_META_REGEX.test(trimmed)) return null;
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (quote !== null) return null;
  if (current.length > 0) tokens.push(current);
  return tokens.length > 0 ? tokens : null;
}

export function redactAndBoundOutput(raw: string): {
  text: string;
  redactedCount: number;
  truncated: boolean;
} {
  const truncated = Buffer.byteLength(raw, "utf8") > MAX_OUTPUT_BYTES;
  const sliced = truncated ? raw.slice(0, MAX_OUTPUT_BYTES) : raw;
  const redacted = redactSensitiveOutput(sliced);
  return {
    text: redacted.text,
    redactedCount: redacted.redactedCount,
    truncated,
  };
}

export function buildEffectiveCommandPolicy(policy: DevicePolicyConfig): DevicePolicyConfig {
  const { allowedCommands: configuredAllowlist, ...restPolicy } = policy;
  const explicitAllowlist =
    Array.isArray(configuredAllowlist) && configuredAllowlist.length > 0
      ? configuredAllowlist
      : undefined;
  return {
    ...restPolicy,
    ...(policy.mode === "full"
      ? explicitAllowlist !== undefined
        ? { allowedCommands: explicitAllowlist }
        : {}
      : { allowedCommands: explicitAllowlist ?? DEFAULT_ALLOWED_COMMANDS }),
  };
}

export function isWithinRealRoot(target: string, root: string): boolean {
  if (root === path.sep) return target.startsWith(path.sep);
  return target === root || target.startsWith(root + path.sep);
}

function resolveAllowedRoots(policy: DevicePolicyConfig): string[] {
  if (hasWildcardAllowedRoot(policy.allowedPaths)) {
    const wildcardRoots = new Set<string>();
    for (const entry of policy.allowedPaths) {
      const trimmed = entry.trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (lower === "/" || lower === "*" || lower === "all" || lower === "root") {
        wildcardRoots.add(path.parse(process.cwd()).root);
      } else if (isAllowedRootsWildcard(trimmed)) {
        wildcardRoots.add(path.resolve(trimmed));
      }
    }
    if (wildcardRoots.size > 0) return [...wildcardRoots];
  }
  const roots: string[] = [];
  for (const entry of policy.allowedPaths) {
    const trimmed = entry.trim();
    if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) continue;
    const resolved = path.resolve(trimmed);
    try {
      roots.push(fs.realpathSync(resolved));
    } catch {
      roots.push(resolved);
    }
  }
  return [...new Set(roots)];
}

function resolveNearestExistingRealPath(target: string): string {
  const abs = path.resolve(target);
  const tail: string[] = [];
  let cursor = abs;
  while (true) {
    try {
      const real = fs.realpathSync(cursor);
      return tail.length > 0 ? path.join(real, ...tail.reverse()) : real;
    } catch {
      const parent = path.dirname(cursor);
      if (parent === cursor) return abs;
      tail.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

export function resolveConfinedPath(
  policy: DevicePolicyConfig,
  rawPath: string | undefined,
): { ok: true; resolved: string; roots: string[] } | { ok: false; reason: string } {
  const roots = resolveAllowedRoots(policy);
  if (roots.length === 0) return { ok: false, reason: "path-outside-allowlist" };

  const candidate = rawPath?.trim() ? rawPath.trim() : roots[0]!;
  if (candidate.length > 512 || /[\x00-\x1f\x7f]/.test(candidate)) {
    return { ok: false, reason: "path-outside-allowlist" };
  }
  const resolved = path.resolve(candidate);
  const realCandidate = resolveNearestExistingRealPath(resolved);

  const inAllowedRoot = roots.some((root) => isWithinRealRoot(realCandidate, root));
  if (!inAllowedRoot) return { ok: false, reason: "path-outside-allowlist" };

  return { ok: true, resolved: realCandidate, roots };
}

function parseJsonOptions(raw: string | undefined): Record<string, unknown> {
  if (!raw || !raw.trim().startsWith("{")) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function formatPermissionsMode(mode: number): { octal: string; rwx: string } {
  const perm = mode & 0o777;
  const octal = `0${perm.toString(8).padStart(3, "0")}`;
  const bits = [0o400, 0o200, 0o100, 0o040, 0o020, 0o010, 0o004, 0o002, 0o001];
  const chars = ["r", "w", "x", "r", "w", "x", "r", "w", "x"];
  const rwx = bits.map((b, idx) => ((perm & b) !== 0 ? chars[idx]! : "-")).join("");
  return { octal, rwx };
}

export function isBlockedDownloadIp(rawIp: string): boolean {
  const cleaned = rawIp.trim().toLowerCase();
  if (!cleaned) return true;
  if (cleaned.startsWith("::ffff:")) {
    return isBlockedDownloadIp(cleaned.slice(7));
  }
  const ipVersion = net.isIP(cleaned);
  if (ipVersion === 4) {
    const parts = cleaned.split(".").map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (ipVersion === 6) {
    if (cleaned === "::" || cleaned === "::1") return true;
    if (cleaned.startsWith("fc") || cleaned.startsWith("fd")) return true; // Unique local fc00::/7
    if (
      cleaned.startsWith("fe8") ||
      cleaned.startsWith("fe9") ||
      cleaned.startsWith("fea") ||
      cleaned.startsWith("feb")
    ) {
      return true; // Link-local fe80::/10
    }
    if (cleaned.startsWith("ff")) return true; // Multicast
    return false;
  }
  return true;
}

export async function validateDownloadTargetUrl(
  rawUrl: string,
): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: "invalid-download-url" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "unsupported-url-scheme" };
  }
  const host = parsed.hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return { ok: false, reason: "ssrf-host-blocked" };
  }
  if (net.isIP(host)) {
    if (isBlockedDownloadIp(host)) {
      return { ok: false, reason: "ssrf-ip-blocked" };
    }
    return { ok: true, url: parsed };
  }
  try {
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0) {
      return { ok: false, reason: "dns-resolution-failed" };
    }
    for (const rec of records) {
      if (isBlockedDownloadIp(rec.address)) {
        return { ok: false, reason: "ssrf-resolved-ip-blocked" };
      }
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, reason: "dns-resolution-failed" };
  }
}

/**
 * Execute a strictly allowlist-gated command using execFile with no shell interpolation.
 */
export async function executeAllowlistedCommand(input: {
  command: string;
  risk: OperationRisk;
  policy: DevicePolicyConfig;
  approvalGranted?: boolean;
  cwd?: string;
}): Promise<AgentOpResult> {
  const effectivePolicy = buildEffectiveCommandPolicy(input.policy);

  const decision = evaluateDevicePolicy(effectivePolicy, {
    risk: input.risk,
    command: input.command,
    ...(input.approvalGranted !== undefined ? { approvalGranted: input.approvalGranted } : {}),
  });
  if (!decision.allowed) {
    return {
      allowed: false,
      reason: decision.reason,
      redactedCount: 0,
      truncated: false,
    };
  }

  const tokens = tokenizeSimpleCommand(input.command);
  if (!tokens) {
    return {
      allowed: false,
      reason: "blocked-command",
      redactedCount: 0,
      truncated: false,
    };
  }

  const [binary, ...args] = tokens;
  let cwd: string | undefined;
  if (input.cwd !== undefined) {
    const confinedCwd = resolveConfinedPath(input.policy, input.cwd);
    if (!confinedCwd.ok) {
      return { allowed: false, reason: confinedCwd.reason, redactedCount: 0, truncated: false };
    }
    cwd = confinedCwd.resolved;
  }

  try {
    const { stdout, stderr } = await execFileAsync(binary!, args, {
      ...(cwd ? { cwd } : {}),
      timeout: COMMAND_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES * 2,
      shell: false,
      windowsHide: true,
    });
    const out = redactAndBoundOutput(stdout ?? "");
    const err = redactAndBoundOutput(stderr ?? "");
    return {
      allowed: true,
      reason: "permitted",
      output: JSON.stringify({
        exitCode: 0,
        stdout: out.text,
        stderr: err.text,
      }),
      redactedCount: out.redactedCount + err.redactedCount,
      truncated: out.truncated || err.truncated,
    };
  } catch (error) {
    const errObj = error as { code?: number | string; stdout?: string; stderr?: string; message?: string };
    const exitCode = typeof errObj.code === "number" ? errObj.code : 1;
    const out = redactAndBoundOutput(typeof errObj.stdout === "string" ? errObj.stdout : "");
    const errText = redactAndBoundOutput(
      typeof errObj.stderr === "string" && errObj.stderr.length > 0
        ? errObj.stderr
        : (errObj.message ?? "command-failed"),
    );
    return {
      allowed: true,
      reason: "command-exited-nonzero",
      output: JSON.stringify({
        exitCode,
        stdout: out.text,
        stderr: errText.text,
      }),
      redactedCount: out.redactedCount + errText.redactedCount,
      truncated: out.truncated || errText.truncated,
    };
  }
}

export interface RemoteFileInput {
  toolName: string;
  risk: OperationRisk;
  policy: DevicePolicyConfig;
  path?: string;
  destination?: string;
  content?: string;
  oldText?: string;
  newText?: string;
  query?: string;
  url?: string;
  approvalGranted?: boolean;
}

function readConfinedTextFile(
  target: string,
  options?: { offset?: number; length?: number },
): {
  ok: true;
  payload: Record<string, unknown>;
  redactedCount: number;
  truncated: boolean;
} | { ok: false; reason: string } {
  const stat = fs.statSync(target);
  if (stat.isDirectory()) {
    return { ok: false, reason: "path-is-directory" };
  }

  let rawText: string;
  let byteTruncated = false;
  if (stat.size > MAX_FILE_BYTES) {
    const fd = fs.openSync(target, "r");
    try {
      const buf = Buffer.alloc(MAX_FILE_BYTES);
      const bytesRead = fs.readSync(fd, buf, 0, MAX_FILE_BYTES, 0);
      rawText = buf.subarray(0, bytesRead).toString("utf8");
      byteTruncated = true;
    } finally {
      fs.closeSync(fd);
    }
  } else {
    rawText = fs.readFileSync(target, "utf8");
  }

  const hasSliceOptions =
    typeof options?.offset === "number" || typeof options?.length === "number";
  if (hasSliceOptions) {
    const lines = rawText.split(/\r?\n/);
    const totalLines = lines.length;
    const rawOffset = typeof options?.offset === "number" && Number.isFinite(options.offset)
      ? Math.trunc(options.offset)
      : 0;
    const startLine = rawOffset < 0 ? Math.max(0, totalLines + rawOffset) : Math.min(totalLines, rawOffset);
    const maxLines =
      typeof options?.length === "number" && Number.isFinite(options.length) && options.length > 0
        ? Math.min(2000, Math.floor(options.length))
        : totalLines - startLine;
    const selectedLines = lines.slice(startLine, startLine + maxLines);
    const redacted = redactSensitiveOutput(selectedLines.join("\n"));
    const lineTruncated = startLine + selectedLines.length < totalLines || byteTruncated;
    return {
      ok: true,
      payload: {
        path: target,
        size: stat.size,
        content: redacted.text,
        totalLines,
        offset: startLine,
        linesReturned: selectedLines.length,
        truncated: lineTruncated,
      },
      redactedCount: redacted.redactedCount,
      truncated: lineTruncated,
    };
  }

  const redacted = redactSensitiveOutput(rawText);
  return {
    ok: true,
    payload: {
      path: target,
      size: stat.size,
      content: redacted.text,
      truncated: byteTruncated,
    },
    redactedCount: redacted.redactedCount,
    truncated: byteTruncated,
  };
}

/**
 * Execute confined filesystem operations strictly inside policy.allowedPaths
 * with realpath symlink-escape protection.
 */
export async function executeConfinedFileOperation(input: RemoteFileInput): Promise<AgentOpResult> {
  // Handle files.open explicitly first so HTTP/HTTPS URLs do not require a local path.
  if (input.toolName === "files.open") {
    const rawTarget = (input.url ?? input.path ?? "").trim();
    if (!rawTarget) {
      return { allowed: false, reason: "path-or-url-required", redactedCount: 0, truncated: false };
    }

    let targetToOpen: string;
    let kind: "url" | "file" | "directory";
    if (/^https?:\/\//i.test(rawTarget)) {
      let parsed: URL;
      try {
        parsed = new URL(rawTarget);
      } catch {
        return { allowed: false, reason: "invalid-url", redactedCount: 0, truncated: false };
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return { allowed: false, reason: "unsupported-url-scheme", redactedCount: 0, truncated: false };
      }
      const decision = evaluateDevicePolicy(input.policy, {
        risk: input.risk,
        ...(input.approvalGranted !== undefined ? { approvalGranted: input.approvalGranted } : {}),
      });
      if (!decision.allowed) {
        return { allowed: false, reason: decision.reason, redactedCount: 0, truncated: false };
      }
      targetToOpen = parsed.toString();
      kind = "url";
    } else {
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawTarget) && !/^[a-zA-Z]:[\\/]/.test(rawTarget)) {
        return { allowed: false, reason: "unsupported-url-scheme", redactedCount: 0, truncated: false };
      }
      const checked = resolveConfinedPath(input.policy, rawTarget);
      if (!checked.ok) {
        return { allowed: false, reason: checked.reason, redactedCount: 0, truncated: false };
      }
      const decision = evaluateDevicePolicy(input.policy, {
        risk: input.risk,
        path: checked.resolved,
        ...(input.approvalGranted !== undefined ? { approvalGranted: input.approvalGranted } : {}),
      });
      if (!decision.allowed) {
        return { allowed: false, reason: decision.reason, redactedCount: 0, truncated: false };
      }
      if (!fs.existsSync(checked.resolved)) {
        return { allowed: false, reason: "path-not-found", redactedCount: 0, truncated: false };
      }
      const stat = fs.statSync(checked.resolved);
      targetToOpen = checked.resolved;
      kind = stat.isDirectory() ? "directory" : "file";
    }

    const launcher =
      process.platform === "darwin"
        ? { bin: "open", args: [targetToOpen] }
        : process.platform === "win32"
          ? { bin: "rundll32", args: ["url.dll,FileProtocolHandler", targetToOpen] }
          : { bin: "xdg-open", args: [targetToOpen] };

    try {
      const child = spawn(launcher.bin, launcher.args, {
        shell: false,
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      });
      child.unref();
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify({
          opened: true,
          kind,
          target: targetToOpen,
          launcher: launcher.bin,
        }),
        redactedCount: 0,
        truncated: false,
      };
    } catch (error) {
      return {
        allowed: false,
        reason: error instanceof Error ? error.message.slice(0, 160) : "open-file-failed",
        redactedCount: 0,
        truncated: false,
      };
    }
  }

  // Handle files.read_many (up to 20 confined paths)
  if (input.toolName === "files.read_many") {
    const opts = parseJsonOptions(input.content);
    const rawPaths = Array.isArray(opts["paths"])
      ? opts["paths"].filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
    if (rawPaths.length === 0) {
      return { allowed: false, reason: "paths-required", redactedCount: 0, truncated: false };
    }
    if (rawPaths.length > 20) {
      return { allowed: false, reason: "max-20-files-exceeded", redactedCount: 0, truncated: false };
    }

    const decision = evaluateDevicePolicy(input.policy, {
      risk: input.risk,
      ...(input.approvalGranted !== undefined ? { approvalGranted: input.approvalGranted } : {}),
    });
    if (!decision.allowed) {
      return { allowed: false, reason: decision.reason, redactedCount: 0, truncated: false };
    }

    let totalRedacted = 0;
    let anyTruncated = false;
    const files: Array<Record<string, unknown>> = [];

    for (const rawItem of rawPaths) {
      const checked = resolveConfinedPath(input.policy, rawItem);
      if (!checked.ok) {
        files.push({ path: rawItem, ok: false, error: checked.reason });
        continue;
      }
      try {
        const readRes = readConfinedTextFile(checked.resolved);
        if (!readRes.ok) {
          files.push({ path: checked.resolved, ok: false, error: readRes.reason });
          continue;
        }
        totalRedacted += readRes.redactedCount;
        if (readRes.truncated) anyTruncated = true;
        files.push({ ok: true, ...readRes.payload });
      } catch (error) {
        files.push({
          path: checked.resolved,
          ok: false,
          error: error instanceof Error ? error.message.slice(0, 120) : "read-failed",
        });
      }
    }

    return {
      allowed: true,
      reason: "permitted",
      output: JSON.stringify({
        files,
        count: files.length,
        succeededCount: files.filter((f) => f["ok"] === true).length,
      }),
      redactedCount: totalRedacted,
      truncated: anyTruncated,
    };
  }

  const checked = resolveConfinedPath(input.policy, input.path);
  if (!checked.ok) {
    return { allowed: false, reason: checked.reason, redactedCount: 0, truncated: false };
  }

  const decision = evaluateDevicePolicy(input.policy, {
    risk: input.risk,
    path: checked.resolved,
    ...(input.approvalGranted !== undefined ? { approvalGranted: input.approvalGranted } : {}),
  });
  if (!decision.allowed) {
    return { allowed: false, reason: decision.reason, redactedCount: 0, truncated: false };
  }

  const target = checked.resolved;
  const isAllowedRoot = checked.roots.some((root) => root === target);

  try {
    if (input.toolName === "files.list") {
      const opts = parseJsonOptions(input.content);
      const maxDepth = Math.max(
        1,
        Math.min(10, Math.floor(typeof opts["depth"] === "number" ? opts["depth"] : 1)),
      );
      const maxEntries = Math.max(
        1,
        Math.min(2000, Math.floor(typeof opts["limit"] === "number" ? opts["limit"] : 500)),
      );

      const items: Array<{
        name: string;
        path: string;
        relativePath: string;
        type: "directory" | "symlink" | "file";
        depth: number;
        size: number;
        mtime: string;
      }> = [];
      const visitedRealDirs = new Set<string>();
      let truncated = false;

      const walkDir = (currentDir: string, depth: number) => {
        if (items.length >= maxEntries) {
          truncated = true;
          return;
        }
        let realDir: string;
        try {
          realDir = fs.realpathSync(currentDir);
        } catch {
          return;
        }
        if (
          visitedRealDirs.has(realDir) ||
          !checked.roots.some((root) => isWithinRealRoot(realDir, root))
        ) {
          return;
        }
        visitedRealDirs.add(realDir);

        const entries = fs.readdirSync(realDir, { withFileTypes: true });
        for (const entry of entries) {
          if (items.length >= maxEntries) {
            truncated = true;
            return;
          }
          const entryPath = path.join(realDir, entry.name);
          const relPath = path.relative(target, entryPath) || entry.name;
          let size = 0;
          let mtime = "";
          try {
            const stat = fs.lstatSync(entryPath);
            size = stat.size;
            mtime = stat.mtime.toISOString();
          } catch {
            // ignore unreadable metadata
          }
          const type = entry.isDirectory()
            ? "directory"
            : entry.isSymbolicLink()
              ? "symlink"
              : "file";
          items.push({
            name: entry.name,
            path: entryPath,
            relativePath: relPath,
            type,
            depth,
            size,
            mtime,
          });
          if (entry.isDirectory() && depth < maxDepth) {
            walkDir(entryPath, depth + 1);
          }
        }
      };

      walkDir(target, 1);
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify({ path: target, depth: maxDepth, entries: items }),
        redactedCount: 0,
        truncated,
      };
    }

    if (input.toolName === "files.info") {
      const lstat = fs.lstatSync(target);
      const isSymlink = lstat.isSymbolicLink();
      const stat = isSymlink ? fs.statSync(target) : lstat;
      const perms = formatPermissionsMode(stat.mode);
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify({
          path: target,
          name: path.basename(target),
          type: stat.isDirectory() ? "directory" : stat.isFile() ? "file" : "other",
          isSymlink,
          size: stat.size,
          createdAt: stat.birthtime.toISOString(),
          modifiedAt: stat.mtime.toISOString(),
          accessedAt: stat.atime.toISOString(),
          modeOctal: perms.octal,
          permissions: perms.rwx,
          uid: stat.uid,
          gid: stat.gid,
        }),
        redactedCount: 0,
        truncated: false,
      };
    }

    if (input.toolName === "files.read") {
      const opts = parseJsonOptions(input.content);
      const sliceOpts: { offset?: number; length?: number } = {};
      if (typeof opts["offset"] === "number" && Number.isFinite(opts["offset"])) {
        sliceOpts.offset = opts["offset"];
      }
      if (typeof opts["length"] === "number" && Number.isFinite(opts["length"])) {
        sliceOpts.length = opts["length"];
      }
      const readRes = readConfinedTextFile(target, sliceOpts);
      if (!readRes.ok) {
        return { allowed: false, reason: readRes.reason, redactedCount: 0, truncated: false };
      }
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify(readRes.payload),
        redactedCount: readRes.redactedCount,
        truncated: readRes.truncated,
      };
    }

    if (input.toolName === "files.download") {
      const rawUrl = (input.url ?? "").trim();
      if (!rawUrl) {
        return { allowed: false, reason: "url-required", redactedCount: 0, truncated: false };
      }
      if (isAllowedRoot || (fs.existsSync(target) && fs.statSync(target).isDirectory())) {
        return { allowed: false, reason: "destination-file-path-required", redactedCount: 0, truncated: false };
      }

      const opts = parseJsonOptions(input.content);
      const requestedMax =
        typeof opts["maxBytes"] === "number" && Number.isFinite(opts["maxBytes"]) && opts["maxBytes"] > 0
          ? Math.floor(opts["maxBytes"])
          : MAX_DOWNLOAD_BYTES;
      const maxBytes = Math.min(MAX_DOWNLOAD_BYTES, requestedMax);

      let currentUrl = rawUrl;
      let response: Response | null = null;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
      timeout.unref();

      try {
        for (let hop = 0; hop <= 5; hop += 1) {
          const urlCheck = await validateDownloadTargetUrl(currentUrl);
          if (!urlCheck.ok) {
            return { allowed: false, reason: urlCheck.reason, redactedCount: 0, truncated: false };
          }
          const res = await fetch(urlCheck.url.toString(), {
            method: "GET",
            redirect: "manual",
            signal: controller.signal,
            headers: { "User-Agent": "MyShell-Agent/0.5" },
          });
          if (res.status >= 300 && res.status < 400) {
            const loc = res.headers.get("location");
            await res.body?.cancel().catch(() => undefined);
            if (!loc || hop === 5) {
              return { allowed: false, reason: "too-many-redirects", redactedCount: 0, truncated: false };
            }
            currentUrl = new URL(loc, urlCheck.url).toString();
            continue;
          }
          response = res;
          break;
        }

        if (!response) {
          return { allowed: false, reason: "download-failed", redactedCount: 0, truncated: false };
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          return {
            allowed: false,
            reason: `download-http-${response.status}`,
            redactedCount: 0,
            truncated: false,
          };
        }

        const contentLenHeader = response.headers.get("content-length");
        if (contentLenHeader) {
          const declaredSize = Number(contentLenHeader);
          if (Number.isFinite(declaredSize) && declaredSize > maxBytes) {
            await response.body?.cancel().catch(() => undefined);
            return {
              allowed: false,
              reason: "download-exceeds-500mb-limit",
              redactedCount: 0,
              truncated: false,
            };
          }
        }

        fs.mkdirSync(path.dirname(target), { recursive: true });
        const tmpPath = `${target}.${process.pid}.${crypto.randomUUID()}.part`;
        let fd: number | undefined;
        let bytesDownloaded = 0;
        try {
          fd = fs.openSync(tmpPath, "wx", 0o644);
          if (response.body) {
            const reader = response.body.getReader();
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (!value || value.byteLength === 0) continue;
              bytesDownloaded += value.byteLength;
              if (bytesDownloaded > maxBytes) {
                await reader.cancel().catch(() => undefined);
                throw new Error("download-exceeds-500mb-limit");
              }
              fs.writeSync(fd, value);
            }
          }
          fs.fsyncSync(fd);
          fs.closeSync(fd);
          fd = undefined;
          fs.renameSync(tmpPath, target);
        } catch (err) {
          if (fd !== undefined) {
            try {
              fs.closeSync(fd);
            } catch {
              // ignore
            }
          }
          try {
            fs.unlinkSync(tmpPath);
          } catch {
            // ignore
          }
          throw err;
        }

        return {
          allowed: true,
          reason: "permitted",
          output: JSON.stringify({
            path: target,
            url: currentUrl,
            bytesDownloaded,
            contentType: response.headers.get("content-type") ?? "application/octet-stream",
            maxBytesLimit: maxBytes,
          }),
          redactedCount: 0,
          truncated: false,
        };
      } finally {
        clearTimeout(timeout);
      }
    }

    if (input.toolName === "files.search") {
      const q = (input.query ?? "").trim().toLowerCase();
      if (!q) {
        return { allowed: false, reason: "query-required", redactedCount: 0, truncated: false };
      }
      const matches: Array<{ path: string; matchType: "filename" | "content"; line?: number; preview?: string }> = [];
      const visited = new Set<string>();
      const walk = (dir: string, depth: number) => {
        if (depth > 6 || matches.length >= MAX_SEARCH_RESULTS) return;
        let realDir: string;
        try {
          realDir = fs.realpathSync(dir);
        } catch {
          return;
        }
        if (visited.has(realDir) || !checked.roots.some((root) => isWithinRealRoot(realDir, root))) return;
        visited.add(realDir);
        let entries: fs.Dirent[];
        try {
          entries = fs.readdirSync(realDir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          if (matches.length >= MAX_SEARCH_RESULTS) break;
          if (entry.name === "node_modules" || entry.name === ".git") continue;
          const full = path.join(realDir, entry.name);
          if (entry.isSymbolicLink()) {
            try {
              const linkReal = fs.realpathSync(full);
              if (!checked.roots.some((root) => isWithinRealRoot(linkReal, root))) continue;
            } catch {
              continue;
            }
          }
          if (entry.name.toLowerCase().includes(q)) {
            matches.push({ path: full, matchType: "filename" });
          }
          if (entry.isDirectory()) {
            walk(full, depth + 1);
          } else if (entry.isFile() && matches.length < MAX_SEARCH_RESULTS) {
            try {
              const stat = fs.statSync(full);
              if (stat.size <= MAX_FILE_BYTES) {
                const content = fs.readFileSync(full, "utf8");
                if (!content.includes("\0")) {
                  const lines = content.split(/\r?\n/);
                  for (let i = 0; i < lines.length; i += 1) {
                    if (lines[i]!.toLowerCase().includes(q)) {
                      matches.push({
                        path: full,
                        matchType: "content",
                        line: i + 1,
                        preview: redactSensitiveOutput(lines[i]!.slice(0, 200)).text,
                      });
                      break;
                    }
                  }
                }
              }
            } catch {
              // skip unreadable files
            }
          }
        }
      };
      walk(target, 0);
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify({ root: target, query: input.query, matches }),
        redactedCount: 0,
        truncated: matches.length >= MAX_SEARCH_RESULTS,
      };
    }

    if (input.toolName === "files.write") {
      const content = input.content ?? "";
      const isAppend = input.query === "append" || input.query === "mode=append";
      const byteSize = Buffer.byteLength(content, "utf8");
      if (byteSize > MAX_FILE_BYTES) {
        return { allowed: false, reason: "file-too-large", redactedCount: 0, truncated: false };
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (isAppend) {
        const existingBytes = fs.existsSync(target) ? fs.statSync(target).size : 0;
        if (existingBytes + byteSize > MAX_FILE_BYTES) {
          return { allowed: false, reason: "file-too-large", redactedCount: 0, truncated: false };
        }
        fs.appendFileSync(target, content, "utf8");
      } else {
        fs.writeFileSync(target, content, "utf8");
      }
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify({
          path: target,
          mode: isAppend ? "append" : "rewrite",
          bytesWritten: byteSize,
        }),
        redactedCount: 0,
        truncated: false,
      };
    }

    if (input.toolName === "files.edit") {
      const oldText = input.oldText ?? "";
      const newText = input.newText ?? "";
      if (!oldText) {
        return { allowed: false, reason: "old-text-required", redactedCount: 0, truncated: false };
      }
      const stat = fs.statSync(target);
      if (stat.size > MAX_FILE_BYTES) {
        return { allowed: false, reason: "file-too-large", redactedCount: 0, truncated: false };
      }
      const existing = fs.readFileSync(target, "utf8");
      const firstIndex = existing.indexOf(oldText);
      if (firstIndex === -1) {
        return { allowed: false, reason: "edit-match-not-found", redactedCount: 0, truncated: false };
      }
      if (existing.indexOf(oldText, firstIndex + oldText.length) !== -1) {
        return { allowed: false, reason: "edit-match-not-unique", redactedCount: 0, truncated: false };
      }
      const updated = existing.slice(0, firstIndex) + newText + existing.slice(firstIndex + oldText.length);
      if (Buffer.byteLength(updated, "utf8") > MAX_FILE_BYTES) {
        return { allowed: false, reason: "file-too-large", redactedCount: 0, truncated: false };
      }
      fs.writeFileSync(target, updated, "utf8");
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify({ path: target, bytesWritten: Buffer.byteLength(updated, "utf8") }),
        redactedCount: 0,
        truncated: false,
      };
    }

    if (input.toolName === "files.mkdir") {
      fs.mkdirSync(target, { recursive: true });
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify({ path: target, created: true }),
        redactedCount: 0,
        truncated: false,
      };
    }

    if (input.toolName === "files.rename") {
      if (isAllowedRoot) {
        return { allowed: false, reason: "cannot-rename-allowed-root", redactedCount: 0, truncated: false };
      }
      if (!input.destination?.trim()) {
        return { allowed: false, reason: "destination-required", redactedCount: 0, truncated: false };
      }
      const destChecked = resolveConfinedPath(input.policy, input.destination);
      if (!destChecked.ok) {
        return { allowed: false, reason: destChecked.reason, redactedCount: 0, truncated: false };
      }
      fs.mkdirSync(path.dirname(destChecked.resolved), { recursive: true });
      fs.renameSync(target, destChecked.resolved);
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify({ from: target, to: destChecked.resolved }),
        redactedCount: 0,
        truncated: false,
      };
    }

    if (input.toolName === "files.delete") {
      if (isAllowedRoot) {
        return { allowed: false, reason: "cannot-delete-allowed-root", redactedCount: 0, truncated: false };
      }
      fs.rmSync(target, { recursive: true, force: false });
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify({ path: target, deleted: true }),
        redactedCount: 0,
        truncated: false,
      };
    }

    return { allowed: false, reason: "unsupported-agent-tool", redactedCount: 0, truncated: false };
  } catch (error) {
    return {
      allowed: false,
      reason: error instanceof Error ? error.message.slice(0, 160) : "file-operation-failed",
      redactedCount: 0,
      truncated: false,
    };
  }
}

export interface OsUpdateScanPayload {
  manager: string;
  pendingCount: number;
  securityCount: number;
  packages: DeviceUpdatePackage[];
  status: "ok" | "unavailable" | "error";
  error?: string;
}

export function parseAptListOutput(stdout: string): OsUpdateScanPayload {
  const packages: DeviceUpdatePackage[] = [];
  let securityCount = 0;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("Listing...")) continue;
    const match = line.match(/^([^/\s]+)\/(\S+)\s+(\S+)(?:.*\[upgradable from:\s*([^\]]+)\])?/i);
    if (!match) continue;
    const isSecurity = /security/i.test(match[2] ?? "");
    if (isSecurity) securityCount += 1;
    packages.push({
      name: match[1]!,
      availableVersion: match[3]!,
      ...(match[4] ? { currentVersion: match[4].trim() } : {}),
      security: isSecurity,
    });
  }
  return {
    manager: "apt",
    pendingCount: packages.length,
    securityCount,
    packages: packages.slice(0, 100),
    status: "ok",
  };
}

export function parseDnfCheckOutput(stdout: string): OsUpdateScanPayload {
  const packages: DeviceUpdatePackage[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("Last metadata") || line.startsWith("Security:")) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 3 || !parts[0]!.includes(".")) continue;
    packages.push({
      name: parts[0]!,
      availableVersion: parts[1]!,
      security: false,
    });
  }
  return {
    manager: "dnf",
    pendingCount: packages.length,
    securityCount: 0,
    packages: packages.slice(0, 100),
    status: "ok",
  };
}

export function parseBrewOutdatedOutput(stdout: string): OsUpdateScanPayload {
  const packages: DeviceUpdatePackage[] = [];
  const parsed = JSON.parse(stdout) as {
    formulae?: Array<{ name?: string; installed_versions?: string[]; current_version?: string }>;
    casks?: Array<{ name?: string; installed_versions?: string[]; current_version?: string }>;
  };
  for (const item of [...(parsed.formulae ?? []), ...(parsed.casks ?? [])]) {
    if (!item.name) continue;
    const currentVersion = item.installed_versions?.[0];
    packages.push({
      name: item.name,
      ...(currentVersion ? { currentVersion } : {}),
      ...(item.current_version ? { availableVersion: item.current_version } : {}),
      security: false,
    });
  }
  return {
    manager: "brew",
    pendingCount: packages.length,
    securityCount: 0,
    packages: packages.slice(0, 100),
    status: "ok",
  };
}

/**
 * Safely scans pending OS package updates using execFile with no shell interpolation.
 */
export async function executeOsUpdateScan(): Promise<AgentOpResult> {
  const candidates: Array<{
    bin: string;
    args: string[];
    parse: (stdout: string) => OsUpdateScanPayload;
    acceptExitCodes: number[];
  }> = [
    { bin: "apt", args: ["list", "--upgradable"], parse: parseAptListOutput, acceptExitCodes: [0] },
    { bin: "dnf", args: ["check-update", "-q"], parse: parseDnfCheckOutput, acceptExitCodes: [0, 100] },
    { bin: "brew", args: ["outdated", "--json=v2"], parse: parseBrewOutdatedOutput, acceptExitCodes: [0] },
  ];

  for (const candidate of candidates) {
    try {
      const { stdout } = await execFileAsync(candidate.bin, candidate.args, {
        timeout: COMMAND_TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT_BYTES * 2,
        shell: false,
      });
      const payload = candidate.parse(stdout ?? "");
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify(payload),
        redactedCount: 0,
        truncated: false,
      };
    } catch (error) {
      const errObj = error as { code?: number | string; stdout?: string };
      if (errObj.code === "ENOENT") continue;
      if (typeof errObj.code === "number" && candidate.acceptExitCodes.includes(errObj.code)) {
        const payload = candidate.parse(typeof errObj.stdout === "string" ? errObj.stdout : "");
        return {
          allowed: true,
          reason: "permitted",
          output: JSON.stringify(payload),
          redactedCount: 0,
          truncated: false,
        };
      }
      return {
        allowed: true,
        reason: "update-scan-error",
        output: JSON.stringify({
          manager: candidate.bin,
          pendingCount: 0,
          securityCount: 0,
          packages: [],
          status: "error",
          error: error instanceof Error ? error.message.slice(0, 160) : "scan-failed",
        } satisfies OsUpdateScanPayload),
        redactedCount: 0,
        truncated: false,
      };
    }
  }

  return {
    allowed: true,
    reason: "permitted",
    output: JSON.stringify({
      manager: "none",
      pendingCount: 0,
      securityCount: 0,
      packages: [],
      status: "unavailable",
      error: "No supported package manager (apt, dnf, brew) detected on host.",
    } satisfies OsUpdateScanPayload),
    redactedCount: 0,
    truncated: false,
  };
}
