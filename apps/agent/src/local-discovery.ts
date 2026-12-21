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

/**
 * Pure parser for MCP client configuration JSON files (Claude Desktop, Cursor,
 * VS Code, Windsurf, Claude Code). Strips all secret env/header values and
 * emits only key names so credentials are never leaked during discovery.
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
  const mapObj =
    root["mcpServers"] && typeof root["mcpServers"] === "object" && !Array.isArray(root["mcpServers"])
      ? (root["mcpServers"] as Record<string, unknown>)
      : root["servers"] && typeof root["servers"] === "object" && !Array.isArray(root["servers"])
        ? (root["servers"] as Record<string, unknown>)
        : null;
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
    const argsRaw = Array.isArray(entry["args"])
      ? entry["args"]
          .filter((a): a is string => typeof a === "string" && !/[\r\n\0]/.test(a))
          .slice(0, 32)
          .map((a) => a.slice(0, 240))
      : [];

    const envKeys = extractEnvKeys(entry["env"]);
    const headerAuth = detectAuthFromHeaders(entry["headers"]);
    const baseAuthMode: DevicePluginAuthMode =
      headerAuth.mode !== "none"
        ? headerAuth.mode
        : envKeys.some((k) => /token|bearer|api_?key|secret/i.test(k))
          ? "none"
          : "none";

    if (urlRaw) {
      let parsedUrl: URL | null = null;
      try {
        parsedUrl = new URL(urlRaw);
      } catch {
        parsedUrl = null;
      }
      if (!parsedUrl || (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:")) continue;
      if (!LOOPBACK_HOSTS.has(parsedUrl.hostname)) {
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
      servers.push({
        id: `cfg:${slug}:${port}`,
        name,
        slug,
        source: "mcp-config",
        sourceLabel,
        sourcePath,
        transport: "http-mcp",
        args: [],
        httpHost: parsedUrl.hostname,
        httpPort: port,
        healthPath: "/health",
        mcpEndpointPath: endpointPath,
        detectedAuthMode: baseAuthMode,
        suggestedEnvKeys: envKeys,
        headerNames: headerAuth.headerNames,
        ...(matchedRecipeId ? { matchedRecipeId } : {}),
        statusHint: "configured",
        summary: `Configured in ${sourceLabel} (${parsedUrl.hostname}:${port}${endpointPath})`,
      });
      continue;
    }

    if (commandRaw && !/[\r\n\0]/.test(commandRaw)) {
      const matchedRecipeId = inferRecipeId(name, commandRaw, argsRaw);
      servers.push({
        id: `cfg:${slug}:stdio`,
        name,
        slug,
        source: "mcp-config",
        sourceLabel,
        sourcePath,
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

export function getDefaultMcpConfigCandidates(
  platform: NodeJS.Platform = process.platform,
  homeDir: string = os.homedir(),
  env: NodeJS.ProcessEnv = process.env,
): McpConfigCandidate[] {
  const candidates: McpConfigCandidate[] = [];
  if (platform === "darwin") {
    candidates.push(
      {
        label: "Claude Desktop",
        path: path.join(homeDir, "Library", "Application Support", "Claude", "claude_desktop_config.json"),
      },
      {
        label: "VS Code",
        path: path.join(homeDir, "Library", "Application Support", "Code", "User", "mcp.json"),
      },
    );
  } else if (platform === "win32") {
    const appData = env["APPDATA"] || path.join(homeDir, "AppData", "Roaming");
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
        path: path.join(homeDir, ".config", "Claude", "claude_desktop_config.json"),
      },
      {
        label: "VS Code",
        path: path.join(homeDir, ".config", "Code", "User", "mcp.json"),
      },
    );
  }

  candidates.push(
    { label: "Cursor", path: path.join(homeDir, ".cursor", "mcp.json") },
    { label: "Windsurf", path: path.join(homeDir, ".codeium", "windsurf", "mcp_config.json") },
    { label: "Claude Code", path: path.join(homeDir, ".claude.json") },
    { label: "Claude MCP", path: path.join(homeDir, ".claude", "mcp.json") },
    { label: "Continue", path: path.join(homeDir, ".continue", "mcp.json") },
  );
  return candidates;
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
  skipPortProbes?: boolean;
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
        discovered.push(...parsed.servers);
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

  if (!options?.skipPortProbes) {
    const targets = options?.probeTargets ?? DEFAULT_LOOPBACK_PROBE_TARGETS;
    const probeResults = await Promise.all(targets.map((t) => probeSingleLoopbackTarget(t)));
    for (const item of probeResults) {
      if (item) discovered.push(item);
    }
  }

  // Deduplicate by slug+port or slug+command
  const seen = new Set<string>();
  const deduped: DiscoveredLocalService[] = [];
  for (const item of discovered) {
    const key = item.httpPort
      ? `${item.slug}:port:${item.httpPort}`
      : `${item.slug}:cmd:${item.command ?? ""}:${item.args.join(" ")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  const runtimes = scanRuntimes();

  return {
    scannedAt: new Date().toISOString(),
    discovered: deduped.slice(0, 60),
    runtimes,
    configSourcesChecked,
    warnings,
  };
}
