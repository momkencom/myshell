import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { DevicePolicyConfig, DeviceUpdatePackage, OperationRisk } from "@myshell/contracts";
import { evaluateDevicePolicy, redactSensitiveOutput } from "@myshell/security";

const execFileAsync = promisify(execFile);

const MAX_FILE_BYTES = 512 * 1024;
const MAX_OUTPUT_BYTES = 128 * 1024;
const MAX_SEARCH_RESULTS = 100;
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

function tokenizeSimpleCommand(raw: string): string[] | null {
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

function redactAndBound(raw: string): { text: string; redactedCount: number; truncated: boolean } {
  const truncated = Buffer.byteLength(raw, "utf8") > MAX_OUTPUT_BYTES;
  const sliced = truncated ? raw.slice(0, MAX_OUTPUT_BYTES) : raw;
  const redacted = redactSensitiveOutput(sliced);
  return {
    text: redacted.text,
    redactedCount: redacted.redactedCount,
    truncated,
  };
}

function isWithinRealRoot(target: string, root: string): boolean {
  if (root === path.sep) return target.startsWith(path.sep);
  return target === root || target.startsWith(root + path.sep);
}

function resolveAllowedRoots(policy: DevicePolicyConfig): string[] {
  const roots: string[] = [];
  for (const entry of policy.allowedPaths) {
    const resolved = path.resolve(entry);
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
  if (candidate.includes("\0")) return { ok: false, reason: "path-outside-allowlist" };
  const resolved = path.resolve(candidate);
  const realCandidate = resolveNearestExistingRealPath(resolved);

  const inAllowedRoot = roots.some((root) => isWithinRealRoot(realCandidate, root));
  if (!inAllowedRoot) return { ok: false, reason: "path-outside-allowlist" };

  return { ok: true, resolved: realCandidate, roots };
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
  const { allowedCommands: configuredAllowlist, ...restPolicy } = input.policy;
  const explicitAllowlist =
    Array.isArray(configuredAllowlist) && configuredAllowlist.length > 0
      ? configuredAllowlist
      : undefined;
  const effectivePolicy: DevicePolicyConfig = {
    ...restPolicy,
    ...(input.policy.mode === "full"
      ? explicitAllowlist !== undefined
        ? { allowedCommands: explicitAllowlist }
        : {}
      : { allowedCommands: explicitAllowlist ?? DEFAULT_ALLOWED_COMMANDS }),
  };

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
    const out = redactAndBound(stdout ?? "");
    const err = redactAndBound(stderr ?? "");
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
    const out = redactAndBound(typeof errObj.stdout === "string" ? errObj.stdout : "");
    const errText = redactAndBound(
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
  approvalGranted?: boolean;
}

/**
 * Execute confined filesystem operations strictly inside policy.allowedPaths
 * with realpath symlink-escape protection.
 */
export async function executeConfinedFileOperation(input: RemoteFileInput): Promise<AgentOpResult> {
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
      const entries = fs.readdirSync(target, { withFileTypes: true }).slice(0, 500);
      const items = entries.map((entry) => {
        const entryPath = path.join(target, entry.name);
        let size = 0;
        let mtime = "";
        try {
          const stat = fs.lstatSync(entryPath);
          size = stat.size;
          mtime = stat.mtime.toISOString();
        } catch {
          // ignore unreadable metadata
        }
        return {
          name: entry.name,
          path: entryPath,
          type: entry.isDirectory() ? "directory" : entry.isSymbolicLink() ? "symlink" : "file",
          size,
          mtime,
        };
      });
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify({ path: target, entries: items }),
        redactedCount: 0,
        truncated: entries.length >= 500,
      };
    }

    if (input.toolName === "files.read") {
      const stat = fs.statSync(target);
      if (stat.isDirectory()) {
        return { allowed: false, reason: "path-is-directory", redactedCount: 0, truncated: false };
      }
      if (stat.size > MAX_FILE_BYTES) {
        const fd = fs.openSync(target, "r");
        try {
          const buf = Buffer.alloc(MAX_FILE_BYTES);
          const bytesRead = fs.readSync(fd, buf, 0, MAX_FILE_BYTES, 0);
          const redacted = redactSensitiveOutput(buf.subarray(0, bytesRead).toString("utf8"));
          return {
            allowed: true,
            reason: "permitted",
            output: JSON.stringify({ path: target, size: stat.size, content: redacted.text, truncated: true }),
            redactedCount: redacted.redactedCount,
            truncated: true,
          };
        } finally {
          fs.closeSync(fd);
        }
      }
      const raw = fs.readFileSync(target, "utf8");
      const redacted = redactSensitiveOutput(raw);
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify({ path: target, size: stat.size, content: redacted.text, truncated: false }),
        redactedCount: redacted.redactedCount,
        truncated: false,
      };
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
      if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) {
        return { allowed: false, reason: "file-too-large", redactedCount: 0, truncated: false };
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content, "utf8");
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify({ path: target, bytesWritten: Buffer.byteLength(content, "utf8") }),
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
