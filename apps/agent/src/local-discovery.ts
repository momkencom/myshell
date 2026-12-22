import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  DeviceLocalDiscoveryReport,
  DevicePluginAuthMode,
  DevicePluginPrerequisiteCheckItem,
  DevicePluginTransport,
  DiscoveredLocalService,
} from "@myshell/contracts";

const MAX_CONFIG_BYTES = 512 * 1024;
const MAX_PROBE_BODY_BYTES = 4096;
const PROBE_TIMEOUT_MS = 350;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const SAFE_BINARY_NAME = /^[a-zA-Z0-9._+-]{1,64}$/;
const SAFE_ENV_KEY = /^[A-Z_][A-Z0-9_]{0,63}$/i;
const SAFE_HEADER_NAME = /^[A-Za-z0-9-]+$/;

export const KNOWN_LOCAL_RUNTIMES = [
  "node",
  "npx",
  "uvx",
  "uv",
  "python3",
  "python",
  "docker",
  "podman",
  "ollama",
  "git",
  "nmap",
  "nuclei",
  "ffuf",
  "gobuster",
  "sqlmap",
  "subfinder",
  "whatweb",
] as const;

export interface LoopbackProbeTarget {
  port: number;
  label: string;
  slug: string;
  paths: string[];
  matchedRecipeId?: string;
  defaultTransport: DevicePluginTransport;
  mcpEndpointPath?: string;
  healthPath?: string;
}

export const DEFAULT_LOOPBACK_PROBE_TARGETS: LoopbackProbeTarget[] = [
  {
    port: 8888,
    label: "HexStrike-AI",
    slug: "hexstrike-ai",
    paths: ["/health", "/"],
    matchedRecipeId: "hexstrike-ai",
    defaultTransport: "dual-http-mcp",
    healthPath: "/health",
  },
  {
    port: 11434,
    label: "Ollama",
    slug: "ollama",
    paths: ["/api/version", "/api/tags", "/"],
    defaultTransport: "local-http",
    healthPath: "/api/version",
  },
  {
    port: 1234,
    label: "LM Studio",
    slug: "lm-studio",
    paths: ["/v1/models", "/"],
    defaultTransport: "local-http",
    healthPath: "/v1/models",
  },
  {
    port: 3001,
    label: "Local MCP / HTTP (:3001)",
    slug: "local-service-3001",
    paths: ["/health", "/mcp"],
    defaultTransport: "http-mcp",
    healthPath: "/health",
    mcpEndpointPath: "/mcp",
  },
  {
    port: 3002,
    label: "Local MCP / HTTP (:3002)",
    slug: "local-service-3002",
    paths: ["/health", "/mcp"],
    defaultTransport: "http-mcp",
    healthPath: "/health",
    mcpEndpointPath: "/mcp",
  },
  {
    port: 5000,
    label: "Local HTTP Service (:5000)",
    slug: "local-service-5000",
    paths: ["/health", "/mcp"],
    defaultTransport: "local-http",
    healthPath: "/health",
  },
  {
    port: 5001,
    label: "Local HTTP Service (:5001)",
    slug: "local-service-5001",
    paths: ["/health", "/mcp"],
    defaultTransport: "local-http",
    healthPath: "/health",
  },
  {
    port: 7860,
    label: "Local Web/API Service (:7860)",
    slug: "local-service-7860",
    paths: ["/health", "/"],
    defaultTransport: "local-http",
    healthPath: "/health",
  },
  {
    port: 8000,
    label: "Local MCP / API (:8000)",
    slug: "local-service-8000",
    paths: ["/health", "/mcp"],
    defaultTransport: "http-mcp",
    healthPath: "/health",
    mcpEndpointPath: "/mcp",
  },
  {
    port: 8080,
    label: "Local HTTP / MCP (:8080)",
    slug: "local-service-8080",
    paths: ["/health", "/mcp"],
    defaultTransport: "local-http",
    healthPath: "/health",
  },
  {
    port: 8081,
    label: "Local HTTP / MCP (:8081)",
    slug: "local-service-8081",
    paths: ["/health", "/mcp"],
    defaultTransport: "local-http",
    healthPath: "/health",
  },
  {
    port: 8765,
    label: "Local MCP Server (:8765)",
    slug: "local-mcp-8765",
    paths: ["/health", "/mcp", "/sse"],
    defaultTransport: "http-mcp",
    healthPath: "/health",
    mcpEndpointPath: "/mcp",
  },
  {
    port: 9000,
    label: "Local HTTP Service (:9000)",
    slug: "local-service-9000",
    paths: ["/health", "/mcp"],
    defaultTransport: "local-http",
    healthPath: "/health",
  },
];

export interface McpConfigCandidate {
  label: string;
  path: string;
}

function normalizeDiscoverySlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned || "local-plugin";
}

function inferRecipeId(name: string, command?: string, args: string[] = [], port?: number): string | undefined {
  const haystack = `${name} ${command ?? ""} ${args.join(" ")}`.toLowerCase();
  if (haystack.includes("hexstrike") || port === 8888) return "hexstrike-ai";
  return undefined;
}

function detectAuthFromHeaders(headersObj: unknown): {
  mode: DevicePluginAuthMode;
  headerNames: string[];
} {
  if (!headersObj || typeof headersObj !== "object" || Array.isArray(headersObj)) {
    return { mode: "none", headerNames: [] };
  }
  const headerNames: string[] = [];
  let hasBearer = false;
  let hasApiKey = false;
  for (const [rawKey, rawVal] of Object.entries(headersObj as Record<string, unknown>)) {
    const key = rawKey.trim();
    if (!key || !SAFE_HEADER_NAME.test(key) || key.length > 64) continue;
    headerNames.push(key);
    const lower = key.toLowerCase();
    const valStr = typeof rawVal === "string" ? rawVal.trim() : "";
    if (lower === "authorization" && /^bearer\s+/i.test(valStr)) hasBearer = true;
    else if (lower === "x-api-key" || lower === "api-key") hasApiKey = true;
  }
  if (hasBearer) return { mode: "bearer", headerNames };
  if (hasApiKey) return { mode: "api-key", headerNames };
  if (headerNames.length > 0) return { mode: "custom-headers", headerNames };
  return { mode: "none", headerNames: [] };
}

function extractEnvKeys(envObj: unknown): string[] {
  if (!envObj || typeof envObj !== "object" || Array.isArray(envObj)) return [];
  const keys: string[] = [];
  for (const rawKey of Object.keys(envObj as Record<string, unknown>)) {
    const key = rawKey.trim();
    if (SAFE_ENV_KEY.test(key)) keys.push(key);
  }
  return Array.from(new Set(keys)).slice(0, 32);
}

const SCRIPT_EXT_RE = /\.(?:py|js|mjs|cjs|ts|mts|cts|sh|rb|go|pl|jar)$/i;
const VENV_DIR_RE = /^(?:[a-z0-9._-]+[-_.])?(?:v?env|conda)$/i;
const URL_FLAG_NAMES = new Set(["--server", "--url", "--base-url", "--endpoint", "--http-url"]);
const HOST_FLAG_NAMES = new Set(["--host"]);
const PORT_FLAG_NAMES = new Set(["--port", "-p"]);

function isAbsoluteAnyPlatform(value: string): boolean {
  return path.isAbsolute(value) || /^[A-Za-z]:[\\/]/.test(value);
}

function normalizeLoopbackHost(hostname: string): string | null {
  const cleaned = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!LOOPBACK_HOSTS.has(cleaned)) return null;
  return cleaned;
}

export function inferLocalPathFromCommandAndArgs(
  command?: string,
  args: string[] = [],
  explicitCwd?: string,
): string | undefined {
  if (explicitCwd && !/[\r\n\0]/.test(explicitCwd)) {
    const trimmed = explicitCwd.trim();
    if (trimmed && isAbsoluteAnyPlatform(trimmed)) {
      return trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, "") : trimmed;
    }
  }

  for (const arg of args) {
    const trimmed = arg.trim();
    if (!trimmed || trimmed.startsWith("-") || /[\r\n\0]/.test(trimmed)) continue;
    if (isAbsoluteAnyPlatform(trimmed) && SCRIPT_EXT_RE.test(trimmed)) {
      return path.dirname(trimmed);
    }
  }

  if (command && !/[\r\n\0]/.test(command)) {
    const trimmedCmd = command.trim();
    if (isAbsoluteAnyPlatform(trimmedCmd)) {
      const binDir = path.dirname(trimmedCmd);
      const binName = path.basename(binDir).toLowerCase();
      if (binName === "bin" || binName === "scripts") {
        const envDir = path.dirname(binDir);
        const envName = path.basename(envDir);
        if (VENV_DIR_RE.test(envName)) {
          const projectDir = path.dirname(envDir);
          if (projectDir && projectDir !== envDir) {
            return projectDir;
          }
        }
      }
    }
  }

  return undefined;
}

export interface ExtractedLoopbackEndpoint {
  httpHost: string;
  httpPort: number;
  mcpEndpointPath?: string;
}

export function extractLoopbackServerFromArgs(args: string[]): ExtractedLoopbackEndpoint | null {
  let explicitHost: string | null = null;
  let explicitPort: number | null = null;
  let rejectedNonLoopback = false;

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]?.trim();
    if (!token) continue;

    let flag = token;
    let value: string | undefined;
    const eqIdx = token.indexOf("=");
    if (eqIdx > 0) {
      flag = token.slice(0, eqIdx);
      value = token.slice(eqIdx + 1).trim();
    }

    if (URL_FLAG_NAMES.has(flag)) {
      const urlCandidate = value ?? args[i + 1]?.trim();
      if (!urlCandidate) continue;
      if (value === undefined) i += 1;
      let parsed: URL | null = null;
      try {
        parsed = new URL(urlCandidate);
      } catch {
        parsed = null;
      }
      if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) continue;
      const loopbackHost = normalizeLoopbackHost(parsed.hostname);
      if (!loopbackHost) {
        rejectedNonLoopback = true;
        continue;
      }
      const httpPort = parsed.port
        ? Number(parsed.port)
        : parsed.protocol === "https:"
          ? 443
          : 80;
      if (!Number.isInteger(httpPort) || httpPort < 1 || httpPort > 65535) continue;
      const mcpEndpointPath =
        parsed.pathname && parsed.pathname !== "/" ? parsed.pathname : undefined;
      return {
        httpHost: loopbackHost,
        httpPort,
        ...(mcpEndpointPath ? { mcpEndpointPath } : {}),
      };
    }

    if (HOST_FLAG_NAMES.has(flag)) {
      const hostCandidate = value ?? args[i + 1]?.trim();
      if (!hostCandidate) continue;
      if (value === undefined) i += 1;
      const loopbackHost = normalizeLoopbackHost(hostCandidate);
      if (loopbackHost) {
        explicitHost = loopbackHost;
      } else {
        rejectedNonLoopback = true;
      }
      continue;
    }

    if (PORT_FLAG_NAMES.has(flag)) {
      const portCandidate = value ?? args[i + 1]?.trim();
      if (!portCandidate) continue;
      if (value === undefined) i += 1;
      const num = Number(portCandidate);
      if (Number.isInteger(num) && num >= 1 && num <= 65535) {
        explicitPort = num;
      }
    }
  }

  if (explicitPort && !rejectedNonLoopback) {
    return {
      httpHost: explicitHost ?? "127.0.0.1",
      httpPort: explicitPort,
    };
  }
  return null;
}

function isServerEntryObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj["command"] === "string" ||
    typeof obj["url"] === "string" ||
    typeof obj["serverUrl"] === "string"
  );
}

/**
 * Pure parser for MCP client configuration JSON files (Claude Desktop, Cursor,
 * VS Code, Windsurf, Claude Code, Gemini CLI, or flat mcpServers maps).
 * Strips all secret env/header values and emits only key names so credentials
 * are never leaked during discovery.
 */
export function parseMcpConfigJson(
  rawText: string,
  sourceLabel: string,
  sourcePath: string,
): { servers: DiscoveredLocalService[]; warning?: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { servers: [], warning: `${sourceLabel}: invalid JSON` };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { servers: [] };
  }
  const root = parsed as Record<string, unknown>;
  const mcpNested =
    root["mcp"] && typeof root["mcp"] === "object" && !Array.isArray(root["mcp"])
      ? (root["mcp"] as Record<string, unknown>)
      : null;

  let mapObj: Record<string, unknown> | null = null;
  if (root["mcpServers"] && typeof root["mcpServers"] === "object" && !Array.isArray(root["mcpServers"])) {
    mapObj = root["mcpServers"] as Record<string, unknown>;
  } else if (root["servers"] && typeof root["servers"] === "object" && !Array.isArray(root["servers"])) {
    mapObj = root["servers"] as Record<string, unknown>;
  } else if (
    mcpNested?.["servers"] &&
    typeof mcpNested["servers"] === "object" &&
    !Array.isArray(mcpNested["servers"])
  ) {
    mapObj = mcpNested["servers"] as Record<string, unknown>;
  } else if (Object.values(root).some((entry) => isServerEntryObject(entry))) {
    mapObj = root;
  }

  if (!mapObj) return { servers: [] };

  const servers: DiscoveredLocalService[] = [];
  for (const [rawName, rawEntry] of Object.entries(mapObj).slice(0, 40)) {
    if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) continue;
    const entry = rawEntry as Record<string, unknown>;
    const name = rawName.trim().slice(0, 80);
    if (!name) continue;
    const slug = normalizeDiscoverySlug(name);

    const urlRaw = typeof entry["url"] === "string"
      ? entry["url"].trim()
      : typeof entry["serverUrl"] === "string"
        ? entry["serverUrl"].trim()
        : undefined;
    const commandRaw = typeof entry["command"] === "string" ? entry["command"].trim().slice(0, 240) : undefined;
    const cwdRaw = typeof entry["cwd"] === "string" ? entry["cwd"].trim().slice(0, 260) : undefined;
    const argsRaw = Array.isArray(entry["args"])
      ? entry["args"]
          .filter((a): a is string => typeof a === "string" && !/[\r\n\0]/.test(a))
          .slice(0, 32)
          .map((a) => a.slice(0, 240))
      : [];

    const envKeys = extractEnvKeys(entry["env"]);
    const headerAuth = detectAuthFromHeaders(entry["headers"]);
    const baseAuthMode: DevicePluginAuthMode =
      headerAuth.mode !== "none" ? headerAuth.mode : "none";

    if (urlRaw) {
      let parsedUrl: URL | null = null;
      try {
        parsedUrl = new URL(urlRaw);
      } catch {
        parsedUrl = null;
      }
      if (!parsedUrl || (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:")) continue;
      const loopbackHost = normalizeLoopbackHost(parsedUrl.hostname);
      if (!loopbackHost) {
        // Only local loopback services are auto-attached via the device plugin tunnel.
        continue;
      }
      const port = parsedUrl.port
        ? Number(parsedUrl.port)
        : parsedUrl.protocol === "https:"
          ? 443
          : 80;
      const endpointPath = parsedUrl.pathname && parsedUrl.pathname !== "/" ? parsedUrl.pathname : "/mcp";
      const matchedRecipeId = inferRecipeId(name, commandRaw, argsRaw, port);
      const localPath = inferLocalPathFromCommandAndArgs(commandRaw, argsRaw, cwdRaw);
      servers.push({
        id: `cfg:${slug}:${port}`,
        name,
        slug,
        source: "mcp-config",
        sourceLabel,
        sourcePath,
        ...(localPath ? { localPath } : {}),
        transport: matchedRecipeId === "hexstrike-ai" ? "dual-http-mcp" : "http-mcp",
        ...(commandRaw ? { command: commandRaw } : {}),
        args: argsRaw,
        httpHost: loopbackHost,
        httpPort: port,
        healthPath: "/health",
        mcpEndpointPath: endpointPath,
        detectedAuthMode: baseAuthMode,
        suggestedEnvKeys: envKeys,
        headerNames: headerAuth.headerNames,
        ...(matchedRecipeId ? { matchedRecipeId } : {}),
        statusHint: "configured",
        summary: `Configured in ${sourceLabel} (${loopbackHost}:${port}${endpointPath})`,
      });
      continue;
    }

    if (commandRaw && !/[\r\n\0]/.test(commandRaw)) {
      const localPath = inferLocalPathFromCommandAndArgs(commandRaw, argsRaw, cwdRaw);
      const loopbackFromArgs = extractLoopbackServerFromArgs(argsRaw);
      const initialRecipeId = inferRecipeId(name, commandRaw, argsRaw, loopbackFromArgs?.httpPort);
      const isHexStrike =
        initialRecipeId === "hexstrike-ai" || /hexstrike_mcp\.py/i.test(argsRaw.join(" "));
      const matchedRecipeId = isHexStrike ? "hexstrike-ai" : initialRecipeId;

      if (loopbackFromArgs || isHexStrike) {
        const httpHost = loopbackFromArgs?.httpHost ?? "127.0.0.1";
        const httpPort = loopbackFromArgs?.httpPort ?? (isHexStrike ? 8888 : undefined);
        const mcpEndpointPath = loopbackFromArgs?.mcpEndpointPath;
        if (httpPort) {
          servers.push({
            id: `cfg:${slug}:${httpPort}`,
            name,
            slug,
            source: "mcp-config",
            sourceLabel,
            sourcePath,
            ...(localPath ? { localPath } : {}),
            transport: "dual-http-mcp",
            command: commandRaw,
            args: argsRaw,
            mcpCommand: commandRaw,
            mcpArgs: argsRaw,
            httpHost,
            httpPort,
            healthPath: "/health",
            ...(mcpEndpointPath ? { mcpEndpointPath } : {}),
            detectedAuthMode: baseAuthMode,
            suggestedEnvKeys: envKeys,
            headerNames: headerAuth.headerNames,
            ...(matchedRecipeId ? { matchedRecipeId } : {}),
            statusHint: "configured",
            summary: localPath
              ? `Configured in ${sourceLabel} (${localPath} -> ${httpHost}:${httpPort})`
              : `Configured in ${sourceLabel} (${httpHost}:${httpPort})`,
          });
          continue;
        }
      }

      servers.push({
        id: `cfg:${slug}:stdio`,
        name,
        slug,
        source: "mcp-config",
        sourceLabel,
        sourcePath,
        ...(localPath ? { localPath } : {}),
        transport: "stdio-mcp",
        command: commandRaw,
        args: argsRaw,
        detectedAuthMode: baseAuthMode,
        suggestedEnvKeys: envKeys,
        headerNames: headerAuth.headerNames,
        ...(matchedRecipeId ? { matchedRecipeId } : {}),
        statusHint: "configured",
        summary: `Configured in ${sourceLabel} (${path.basename(commandRaw)} ${argsRaw.slice(0, 2).join(" ")})`.trim(),
      });
    }
  }

  return { servers };
}

function collectHomeDirs(
  platform: NodeJS.Platform,
  homeDir: string,
  env: NodeJS.ProcessEnv,
): string[] {
  const homes = new Set<string>([homeDir]);
  if (platform !== "win32") {
    const sudoUser = env["SUDO_USER"]?.trim();
    if (sudoUser && /^[a-zA-Z0-9._-]+$/.test(sudoUser) && sudoUser !== "root") {
      homes.add(platform === "darwin" ? path.join("/Users", sudoUser) : path.join("/home", sudoUser));
    }
    const baseUsersDir = platform === "darwin" ? "/Users" : "/home";
    try {
      const entries = fs.readdirSync(baseUsersDir, { withFileTypes: true });
      for (const entry of entries.slice(0, 24)) {
        if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "Shared") continue;
        homes.add(path.join(baseUsersDir, entry.name));
      }
    } catch {
      // Ignore unreadable user base dirs.
    }
  }
  return Array.from(homes);
}

export function getDefaultMcpConfigCandidates(
  platform: NodeJS.Platform = process.platform,
  homeDir: string = os.homedir(),
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): McpConfigCandidate[] {
  const candidates: McpConfigCandidate[] = [];
  const customPaths = env["MYSHELL_MCP_CONFIG_PATHS"]?.trim();
  if (customPaths) {
    for (const rawPath of customPaths.split(new RegExp(`[${path.delimiter},]`))) {
      const trimmed = rawPath.trim();
      if (!trimmed || /[\r\n\0]/.test(trimmed)) continue;
      candidates.push({ label: "Custom MCP Config", path: trimmed });
    }
  }

  const homes = collectHomeDirs(platform, homeDir, env);
  for (const h of homes) {
    if (platform === "darwin") {
      candidates.push(
        {
          label: "Claude Desktop",
          path: path.join(h, "Library", "Application Support", "Claude", "claude_desktop_config.json"),
        },
        {
          label: "VS Code",
          path: path.join(h, "Library", "Application Support", "Code", "User", "mcp.json"),
        },
      );
    } else if (platform === "win32") {
      const appData = env["APPDATA"] || path.join(h, "AppData", "Roaming");
      candidates.push(
        {
          label: "Claude Desktop",
          path: path.join(appData, "Claude", "claude_desktop_config.json"),
        },
        {
          label: "VS Code",
          path: path.join(appData, "Code", "User", "mcp.json"),
        },
      );
    } else {
      candidates.push(
        {
          label: "Claude Desktop",
          path: path.join(h, ".config", "Claude", "claude_desktop_config.json"),
        },
        {
          label: "VS Code",
          path: path.join(h, ".config", "Code", "User", "mcp.json"),
        },
      );
    }

    candidates.push(
      { label: "Cursor", path: path.join(h, ".cursor", "mcp.json") },
      { label: "Windsurf", path: path.join(h, ".codeium", "windsurf", "mcp_config.json") },
      { label: "Claude Code", path: path.join(h, ".claude.json") },
      { label: "Claude MCP", path: path.join(h, ".claude", "mcp.json") },
      { label: "Continue", path: path.join(h, ".continue", "mcp.json") },
      { label: "Gemini CLI", path: path.join(h, ".gemini", "settings.json") },
      { label: "MCP Config", path: path.join(h, ".mcp.json") },
    );
  }

  candidates.push(
    { label: "Workspace MCP", path: path.join(cwd, ".mcp.json") },
    { label: "Workspace Cursor MCP", path: path.join(cwd, ".cursor", "mcp.json") },
    { label: "Workspace VS Code MCP", path: path.join(cwd, ".vscode", "mcp.json") },
    { label: "Workspace mcp.json", path: path.join(cwd, "mcp.json") },
  );

  const seen = new Set<string>();
  const deduped: McpConfigCandidate[] = [];
  for (const c of candidates) {
    const resolved = path.resolve(c.path);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    deduped.push({ label: c.label, path: resolved });
  }
  return deduped;
}

function isExistingFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function findVenvPython(localDir: string): string | undefined {
  const candidates = [
    path.join(localDir, "hexstrike-env", "bin", "python"),
    path.join(localDir, "hexstrike-env", "bin", "python3"),
    path.join(localDir, ".venv", "bin", "python"),
    path.join(localDir, ".venv", "bin", "python3"),
    path.join(localDir, "venv", "bin", "python"),
    path.join(localDir, "venv", "bin", "python3"),
    path.join(localDir, "env", "bin", "python"),
    path.join(localDir, "hexstrike-env", "Scripts", "python.exe"),
    path.join(localDir, ".venv", "Scripts", "python.exe"),
    path.join(localDir, "venv", "Scripts", "python.exe"),
  ];
  return candidates.find((candidate) => isExistingFile(candidate));
}

function refineLocalInstallEntry(item: DiscoveredLocalService): DiscoveredLocalService {
  if (!item.localPath || item.matchedRecipeId !== "hexstrike-ai") return item;
  const serverScript = path.join(item.localPath, "hexstrike_server.py");
  const mcpScript = path.join(item.localPath, "hexstrike_mcp.py");
  const hasServer = isExistingFile(serverScript);
  const hasMcp = isExistingFile(mcpScript);
  if (!hasServer && !hasMcp) return item;

  const port = item.httpPort ?? 8888;
  const host = item.httpHost ?? "127.0.0.1";
  const pythonBin =
    findVenvPython(item.localPath) ??
    (item.command && isExistingFile(item.command) ? item.command : undefined) ??
    item.command ??
    "python3";

  const next: DiscoveredLocalService = {
    ...item,
    transport: "dual-http-mcp",
    httpHost: host,
    httpPort: port,
    healthPath: item.healthPath ?? "/health",
  };

  if (hasServer) {
    next.command = pythonBin;
    next.args = [serverScript, "--port", String(port)];
  }
  if (!next.mcpCommand && hasMcp) {
    next.mcpCommand = pythonBin;
    next.mcpArgs = [mcpScript, "--server", `http://${host}:${port}`];
  } else if (hasMcp && !next.mcpArgs?.length) {
    next.mcpArgs = [mcpScript, "--server", `http://${host}:${port}`];
  }

  return next;
}

export function scanKnownLocalInstallations(
  dirs?: string[],
  platform: NodeJS.Platform = process.platform,
  homeDir: string = os.homedir(),
  env: NodeJS.ProcessEnv = process.env,
): DiscoveredLocalService[] {
  const candidates = new Set<string>();
  if (dirs && dirs.length > 0) {
    for (const d of dirs) candidates.add(path.resolve(d));
  } else {
    const baseDirs = [
      "/opt/HexStrike-AI",
      "/opt/hexstrike-ai",
      "/opt/hexstrike",
      "/usr/local/share/HexStrike-AI",
      "/usr/local/share/hexstrike-ai",
      "/srv/HexStrike-AI",
      "/srv/hexstrike-ai",
    ];
    for (const d of baseDirs) candidates.add(d);
    for (const h of collectHomeDirs(platform, homeDir, env)) {
      candidates.add(path.join(h, "HexStrike-AI"));
      candidates.add(path.join(h, "hexstrike-ai"));
      candidates.add(path.join(h, "tools", "HexStrike-AI"));
      candidates.add(path.join(h, "tools", "hexstrike-ai"));
    }
  }

  const results: DiscoveredLocalService[] = [];
  for (const dir of candidates) {
    try {
      const stat = fs.statSync(dir);
      if (!stat.isDirectory()) continue;
    } catch {
      continue;
    }

    const serverScript = path.join(dir, "hexstrike_server.py");
    const mcpScript = path.join(dir, "hexstrike_mcp.py");
    const hasServer = isExistingFile(serverScript);
    const hasMcp = isExistingFile(mcpScript);
    if (!hasServer && !hasMcp) continue;

    const pythonBin = findVenvPython(dir) ?? "python3";
    const port = 8888;
    const host = "127.0.0.1";
    const entry: DiscoveredLocalService = {
      id: `install:hexstrike-ai:${port}`,
      name: "HexStrike-AI",
      slug: "hexstrike-ai",
      source: "local-install",
      sourceLabel: "Local install",
      sourcePath: dir,
      localPath: dir,
      transport: "dual-http-mcp",
      command: pythonBin,
      args: hasServer
        ? [serverScript, "--port", String(port)]
        : [mcpScript, "--server", `http://${host}:${port}`],
      ...(hasMcp
        ? {
            mcpCommand: pythonBin,
            mcpArgs: [mcpScript, "--server", `http://${host}:${port}`],
          }
        : {}),
      httpHost: host,
      httpPort: port,
      healthPath: "/health",
      detectedAuthMode: "none",
      suggestedEnvKeys: [],
      headerNames: [],
      matchedRecipeId: "hexstrike-ai",
      statusHint: "configured",
      summary: `Found local installation at ${dir}`,
    };
    results.push(entry);
  }

  return results;
}

const SOURCE_PRIORITY: Record<DiscoveredLocalService["source"], number> = {
  "mcp-config": 3,
  "local-install": 2,
  "loopback-port": 1,
  runtime: 0,
};

function mergeDiscoveredService(
  existing: DiscoveredLocalService,
  incoming: DiscoveredLocalService,
): DiscoveredLocalService {
  const existingRank = SOURCE_PRIORITY[existing.source] ?? 0;
  const incomingRank = SOURCE_PRIORITY[incoming.source] ?? 0;
  const primary = incomingRank > existingRank ? incoming : existing;
  const secondary = incomingRank > existingRank ? existing : incoming;

  const isRunning = existing.statusHint === "running" || incoming.statusHint === "running";
  const mergedTransport: DevicePluginTransport =
    primary.transport === "dual-http-mcp" || secondary.transport === "dual-http-mcp"
      ? "dual-http-mcp"
      : primary.transport;

  const mergedAuthMode: DevicePluginAuthMode =
    primary.detectedAuthMode !== "none" ? primary.detectedAuthMode : secondary.detectedAuthMode;

  const mergedEnvKeys = Array.from(
    new Set([...primary.suggestedEnvKeys, ...secondary.suggestedEnvKeys]),
  ).slice(0, 32);
  const mergedHeaderNames = Array.from(
    new Set([...primary.headerNames, ...secondary.headerNames]),
  ).slice(0, 32);

  const hasPrimaryArgs = primary.args && primary.args.length > 0;
  const mergedCommand = primary.command || secondary.command;
  const mergedArgs = hasPrimaryArgs ? primary.args : secondary.args;
  const mergedMcpCommand = primary.mcpCommand || secondary.mcpCommand;
  const mergedMcpArgs =
    primary.mcpArgs && primary.mcpArgs.length > 0 ? primary.mcpArgs : secondary.mcpArgs;
  const mergedLocalPath = primary.localPath || secondary.localPath;
  const mergedSourcePath = primary.sourcePath || secondary.sourcePath;
  const mergedHttpHost = primary.httpHost || secondary.httpHost;
  const mergedHttpPort = primary.httpPort || secondary.httpPort;
  const mergedHealthPath = primary.healthPath || secondary.healthPath;
  const mergedMcpEndpointPath = primary.mcpEndpointPath || secondary.mcpEndpointPath;
  const mergedRecipeId = primary.matchedRecipeId || secondary.matchedRecipeId;

  return {
    ...primary,
    transport: mergedTransport,
    ...(mergedCommand ? { command: mergedCommand } : {}),
    args: mergedArgs ?? [],
    ...(mergedMcpCommand ? { mcpCommand: mergedMcpCommand } : {}),
    ...(mergedMcpArgs && mergedMcpArgs.length > 0 ? { mcpArgs: mergedMcpArgs } : {}),
    ...(mergedLocalPath ? { localPath: mergedLocalPath } : {}),
    ...(mergedSourcePath ? { sourcePath: mergedSourcePath } : {}),
    ...(mergedHttpHost ? { httpHost: mergedHttpHost } : {}),
    ...(mergedHttpPort ? { httpPort: mergedHttpPort } : {}),
    ...(mergedHealthPath ? { healthPath: mergedHealthPath } : {}),
    ...(mergedMcpEndpointPath ? { mcpEndpointPath: mergedMcpEndpointPath } : {}),
    ...(mergedRecipeId ? { matchedRecipeId: mergedRecipeId } : {}),
    detectedAuthMode: mergedAuthMode,
    suggestedEnvKeys: mergedEnvKeys,
    headerNames: mergedHeaderNames,
    statusHint: isRunning ? "running" : primary.statusHint ?? secondary.statusHint ?? "configured",
    ...(primary.summary || secondary.summary ? { summary: primary.summary || secondary.summary } : {}),
  };
}

function scanRuntimes(names: readonly string[] = KNOWN_LOCAL_RUNTIMES): DevicePluginPrerequisiteCheckItem[] {
  const pathEnv = process.env["PATH"] ?? "";
  const searchDirs = pathEnv
    .split(path.delimiter)
    .map((dir) => dir.trim())
    .filter((dir) => dir.length > 0);
  const extList =
    process.platform === "win32"
      ? (process.env["PATHEXT"] ?? ".EXE;.CMD;.BAT").split(";").filter(Boolean)
      : [""];

  return names
    .filter((n) => SAFE_BINARY_NAME.test(n))
    .map((name) => {
      for (const dir of searchDirs) {
        for (const ext of extList) {
          const candidate = path.join(dir, `${name}${ext}`);
          try {
            const stat = fs.statSync(candidate);
            if (!stat.isFile()) continue;
            if (process.platform !== "win32") {
              fs.accessSync(candidate, fs.constants.X_OK);
            }
            return { name, found: true, path: candidate };
          } catch {
            // Continue searching PATH entries.
          }
        }
      }
      return { name, found: false };
    });
}

async function probeSingleLoopbackTarget(
  target: LoopbackProbeTarget,
): Promise<DiscoveredLocalService | null> {
  for (const probePath of target.paths) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      const res = await fetch(`http://127.0.0.1:${target.port}${probePath}`, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { Accept: "application/json, text/plain;q=0.8" },
      });
      const contentType = res.headers.get("content-type") ?? "";
      const reader = res.body?.getReader();
      let snippet = "";
      if (reader) {
        let bytesRead = 0;
        const decoder = new TextDecoder();
        while (bytesRead < MAX_PROBE_BODY_BYTES) {
          const { done, value } = await reader.read();
          if (done) break;
          bytesRead += value.byteLength;
          snippet += decoder.decode(value, { stream: true });
        }
        await reader.cancel().catch(() => undefined);
      }

      const lower = snippet.toLowerCase();
      let name = target.label;
      let slug = target.slug;
      let matchedRecipeId = target.matchedRecipeId;
      let transport: DevicePluginTransport = target.defaultTransport;
      let mcpEndpointPath = target.mcpEndpointPath;
      let healthPath = target.healthPath ?? probePath;

      if (lower.includes("hexstrike")) {
        name = "HexStrike-AI";
        slug = "hexstrike-ai";
        matchedRecipeId = "hexstrike-ai";
        transport = "dual-http-mcp";
        healthPath = "/health";
      } else if (lower.includes("ollama") || (target.port === 11434 && contentType.includes("json"))) {
        name = "Ollama";
        slug = "ollama";
        transport = "local-http";
        healthPath = "/api/version";
      } else if (target.port === 1234 && lower.includes("model")) {
        name = "LM Studio";
        slug = "lm-studio";
        transport = "local-http";
        healthPath = "/v1/models";
      } else if (probePath === "/mcp" && res.status !== 404) {
        transport = "http-mcp";
        mcpEndpointPath = "/mcp";
      } else if (probePath === "/sse" && res.status !== 404) {
        transport = "http-mcp";
        mcpEndpointPath = "/sse";
      }

      // Skip obvious 404 on non-dedicated generic ports unless root/health responded
      if (res.status === 404 && !matchedRecipeId && probePath !== target.paths[target.paths.length - 1]) {
        continue;
      }

      const detectedAuthMode: DevicePluginAuthMode = res.status === 401 ? "bearer" : "none";
      const summary =
        res.status === 401
          ? `Running on 127.0.0.1:${target.port} (HTTP 401 — requires auth)`
          : `Running on 127.0.0.1:${target.port}${probePath} (HTTP ${res.status})`;

      return {
        id: `port:${target.port}`,
        name,
        slug,
        source: "loopback-port",
        sourceLabel: `127.0.0.1:${target.port}`,
        transport,
        args: [],
        httpHost: "127.0.0.1",
        httpPort: target.port,
        healthPath,
        ...(mcpEndpointPath ? { mcpEndpointPath } : {}),
        detectedAuthMode,
        suggestedEnvKeys: [],
        headerNames: [],
        ...(matchedRecipeId ? { matchedRecipeId } : {}),
        statusHint: "running",
        summary,
      };
    } catch {
      // Port closed or timed out — try next path or skip.
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export async function discoverLocalServicesAndMcp(options?: {
  probeTargets?: LoopbackProbeTarget[];
  configCandidates?: McpConfigCandidate[];
  localInstallDirs?: string[];
  skipPortProbes?: boolean;
  skipLocalInstallScan?: boolean;
}): Promise<DeviceLocalDiscoveryReport> {
  const candidates = options?.configCandidates ?? getDefaultMcpConfigCandidates();
  const discovered: DiscoveredLocalService[] = [];
  const configSourcesChecked: DeviceLocalDiscoveryReport["configSourcesChecked"] = [];
  const warnings: string[] = [];

  for (const candidate of candidates) {
    let exists = false;
    let serverCount = 0;
    try {
      const stat = fs.statSync(candidate.path);
      if (stat.isFile() && stat.size <= MAX_CONFIG_BYTES) {
        exists = true;
        const raw = fs.readFileSync(candidate.path, "utf8");
        const parsed = parseMcpConfigJson(raw, candidate.label, candidate.path);
        if (parsed.warning) warnings.push(parsed.warning);
        serverCount = parsed.servers.length;
        discovered.push(...parsed.servers.map((entry) => refineLocalInstallEntry(entry)));
      } else if (stat.isFile() && stat.size > MAX_CONFIG_BYTES) {
        exists = true;
        warnings.push(`${candidate.label}: config exceeded 512KB limit`);
      }
    } catch {
      // Config file missing or unreadable.
    }
    configSourcesChecked.push({
      label: candidate.label,
      path: candidate.path,
      exists,
      serverCount,
    });
  }

  if (!options?.skipLocalInstallScan) {
    const localInstalls = scanKnownLocalInstallations(options?.localInstallDirs);
    discovered.push(...localInstalls);
  }

  if (!options?.skipPortProbes) {
    const targets = options?.probeTargets ?? DEFAULT_LOOPBACK_PROBE_TARGETS;
    const probeResults = await Promise.all(targets.map((t) => probeSingleLoopbackTarget(t)));
    for (const item of probeResults) {
      if (item) discovered.push(item);
    }
  }

  // Merge entries sharing the same recipe/slug+port or slug+command
  const mergedMap = new Map<string, DiscoveredLocalService>();
  for (const item of discovered) {
    const refined = refineLocalInstallEntry(item);
    const key = refined.httpPort
      ? `${refined.matchedRecipeId || refined.slug}:port:${refined.httpPort}`
      : `${refined.slug}:cmd:${refined.command ?? ""}:${refined.args.join(" ")}`;
    const existing = mergedMap.get(key);
    if (existing) {
      mergedMap.set(key, mergeDiscoveredService(existing, refined));
    } else {
      mergedMap.set(key, refined);
    }
  }

  const runtimes = scanRuntimes();

  return {
    scannedAt: new Date().toISOString(),
    discovered: Array.from(mergedMap.values()).slice(0, 60),
    runtimes,
    configSourcesChecked,
    warnings,
  };
}
