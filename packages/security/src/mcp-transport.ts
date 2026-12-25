import path from "node:path";

export const MCP_SUPPORTED_PROTOCOL_VERSIONS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;

export const MCP_SUPPORTED_PROTOCOL_VERSION_SET = new Set<string>(
  MCP_SUPPORTED_PROTOCOL_VERSIONS,
);

export const DEFAULT_ALLOWED_STDIO_COMMANDS = [
  "node",
  "npx",
  "python3",
  "python",
  "uvx",
  "deno",
  "bun",
  "tsx",
] as const;

const CONTROL_CHAR_PATTERN = /[\x00-\x1f\x7f]/;
const SHELL_META_PATTERN = /[;&|`$<>()]/;
const WINDOWS_ABS_PATTERN = /^[a-zA-Z]:[\\/]/;
const SAFE_COMMAND_NAME_PATTERN = /^[a-zA-Z0-9._-]+$/;

const SAFE_STDIO_ENV_KEYS = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "TMPDIR",
  "TEMP",
  "TMP",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "NODE_ENV",
  "NO_COLOR",
  "SYSTEMROOT",
  "PATHEXT",
  "COMSPEC",
  "XDG_CACHE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
]);

export const MAX_STDIO_ARGS = 32;
export const MAX_STDIO_ARG_LENGTH = 512;
export const MAX_STDIO_COMMAND_LENGTH = 256;

export interface StdioServerConfig {
  command: string;
  args: string[];
  cwd?: string;
}

export function getAllowedStdioCommands(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const allowed = new Set<string>(DEFAULT_ALLOWED_STDIO_COMMANDS);
  const raw = env["MYSHELL_ALLOWED_STDIO_COMMANDS"];
  if (typeof raw === "string" && raw.trim()) {
    for (const part of raw.split(",")) {
      const cleaned = part.trim().toLowerCase().replace(/\.exe$/, "");
      if (cleaned && SAFE_COMMAND_NAME_PATTERN.test(cleaned)) {
        allowed.add(cleaned);
      }
    }
  }
  return allowed;
}

function normalizeExecutableName(command: string): string {
  const base = path.basename(command.replaceAll("\\", "/")).toLowerCase();
  return base.endsWith(".exe") ? base.slice(0, -4) : base;
}

/**
 * Validates stdio MCP server launch parameters without allowing shell interpolation,
 * control characters, traversal cwd segments, or unapproved executables.
 */
export function validateStdioServerConfig(input: {
  command?: unknown;
  args?: unknown;
  cwd?: unknown;
  allowlist?: Iterable<string>;
}): { ok: true; config: StdioServerConfig } | { ok: false; error: string } {
  if (typeof input.command !== "string") {
    return { ok: false, error: "stdio-command-required" };
  }
  const command = input.command.trim();
  if (!command || command.length > MAX_STDIO_COMMAND_LENGTH) {
    return { ok: false, error: "invalid-stdio-command" };
  }
  if (
    CONTROL_CHAR_PATTERN.test(command) ||
    SHELL_META_PATTERN.test(command) ||
    /\s/.test(command) ||
    command.includes("/") ||
    command.includes("\\")
  ) {
    return { ok: false, error: "invalid-stdio-command" };
  }

  const allowlist = input.allowlist
    ? new Set([...input.allowlist].map((item) => item.trim().toLowerCase().replace(/\.exe$/, "")))
    : getAllowedStdioCommands();
  const exeName = normalizeExecutableName(command);
  if (!allowlist.has(exeName)) {
    return { ok: false, error: "stdio-command-not-allowlisted" };
  }

  const rawArgs = input.args ?? [];
  if (!Array.isArray(rawArgs)) {
    return { ok: false, error: "stdio-args-must-be-array" };
  }
  if (rawArgs.length > MAX_STDIO_ARGS) {
    return { ok: false, error: "too-many-stdio-args" };
  }
  const args: string[] = [];
  for (const item of rawArgs) {
    if (typeof item !== "string") {
      return { ok: false, error: "invalid-stdio-arg" };
    }
    if (item.length > MAX_STDIO_ARG_LENGTH || CONTROL_CHAR_PATTERN.test(item)) {
      return { ok: false, error: "invalid-stdio-arg" };
    }
    args.push(item);
  }

  let cwd: string | undefined;
  if (input.cwd !== undefined && input.cwd !== null && input.cwd !== "") {
    if (typeof input.cwd !== "string") {
      return { ok: false, error: "invalid-stdio-cwd" };
    }
    const trimmedCwd = input.cwd.trim();
    if (trimmedCwd) {
      if (trimmedCwd.length > 512 || CONTROL_CHAR_PATTERN.test(trimmedCwd)) {
        return { ok: false, error: "invalid-stdio-cwd" };
      }
      if (!trimmedCwd.startsWith("/") && !WINDOWS_ABS_PATTERN.test(trimmedCwd)) {
        return { ok: false, error: "stdio-cwd-must-be-absolute" };
      }
      if (trimmedCwd.split(/[\\/]/).includes("..")) {
        return { ok: false, error: "stdio-cwd-traversal-not-permitted" };
      }
      cwd = trimmedCwd;
    }
  }

  return {
    ok: true,
    config: {
      command,
      args,
      ...(cwd ? { cwd } : {}),
    },
  };
}

/**
 * Returns a minimal sanitized environment dictionary for spawning stdio MCP processes,
 * stripping application secrets, database URLs, OAuth keys, and API tokens.
 */
export function buildSanitizedStdioEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (typeof value !== "string") continue;
    if (SAFE_STDIO_ENV_KEYS.has(key.toUpperCase()) || SAFE_STDIO_ENV_KEYS.has(key)) {
      safe[key] = value;
    }
  }
  return safe;
}

/**
 * Extracts JSON-RPC payloads from an HTTP `text/event-stream` response body.
 * Handles single-line and multi-line `data:` events and skips SSE comments / `[DONE]`.
 */
export function parseSseJsonRpcPayloads(rawText: string): Array<Record<string, unknown>> {
  const payloads: Array<Record<string, unknown>> = [];
  const normalized = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const blocks = normalized.split("\n\n");

  for (const block of blocks) {
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith(":") || !line.startsWith("data:")) continue;
      dataLines.push(line.slice(5).replace(/^ /, ""));
    }
    if (dataLines.length === 0) continue;
    const joined = dataLines.join("\n").trim();
    if (!joined || joined === "[DONE]") continue;
    try {
      const parsed: unknown = JSON.parse(joined);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        payloads.push(parsed as Record<string, unknown>);
      }
    } catch {
      // Ignore non-JSON SSE control/keepalive events.
    }
  }
  return payloads;
}

/**
 * Negotiates the MCP protocol version against supported protocol versions.
 */
export function negotiateMcpProtocolVersion(requested?: unknown): string {
  if (typeof requested === "string" && MCP_SUPPORTED_PROTOCOL_VERSION_SET.has(requested)) {
    return requested;
  }
  return MCP_SUPPORTED_PROTOCOL_VERSIONS[0];
}
