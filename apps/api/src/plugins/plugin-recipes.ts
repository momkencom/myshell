import { eq } from "drizzle-orm";
import type {
  DevicePluginAuthMode,
  DevicePluginInstallStep,
  DevicePluginRecipe,
  DevicePluginSourceType,
  DevicePluginTransport,
  OperationRisk,
} from "@myshell/contracts";
import { db, devicePluginRecipes } from "@myshell/database";

export const DEVICE_PLUGIN_RECIPES: readonly DevicePluginRecipe[] = [
  {
    id: "hexstrike-ai",
    name: "HexStrike-AI",
    category: "security",
    descriptionEn:
      "Dual-mode MCP security orchestrator bridging AI clients with 150+ local cybersecurity utilities via a Flask API backend (port 8888) and FastMCP stdio bridge.",
    descriptionAr:
      "منصة تنسيق أمني مزدوجة الوضع (MCP) تربط عملاء الذكاء الاصطناعي بأكثر من 150 أداة أمن سيبراني محلية عبر خادم Flask (منفذ 8888) وجسر FastMCP stdio.",
    repoUrl: "https://github.com/0x4m4/hexstrike-ai.git",
    defaultBranch: "main",
    sourceType: "recipe",
    transport: "dual-http-mcp",
    prerequisites: ["git", "python3", "pip3", "nmap", "nuclei", "sqlmap", "ffuf"],
    installSteps: [
      {
        label: "Create Python virtual environment",
        command: "python3",
        args: ["-m", "venv", "hexstrike-env"],
      },
      {
        label: "Install Python requirements",
        command: "./hexstrike-env/bin/pip",
        args: ["install", "-r", "requirements.txt"],
      },
    ],
    command: "./hexstrike-env/bin/python",
    args: ["hexstrike_server.py", "--port", "8888"],
    workingSubdir: "",
    httpHost: "127.0.0.1",
    httpPort: 8888,
    healthPath: "/health",
    mcpCommand: "./hexstrike-env/bin/python",
    mcpArgs: ["hexstrike_mcp.py", "--server", "http://127.0.0.1:8888"],
    mcpEndpointPath: "/mcp",
    defaultRisk: "privileged",
    defaultAuthMode: "none",
    suggestedEnvKeys: ["HEXSTRIKE_API_KEY", "HEXSTRIKE_HOST", "HEXSTRIKE_PORT"],
    docsUrl: "https://github.com/0x4m4/hexstrike-ai",
    warningEn:
      "Intended strictly for authorized security research, CTFs, and penetration testing labs. Local device approvals remain enforced for installs and mutating actions.",
    warningAr:
      "مخصص حصرياً للأبحاث الأمنية المصرح بها وتحديات CTF واختبارات الاختراق. تبقى موافقات الجهاز المحلية إلزامية للتثبيت والعمليات الحساسة.",
    presetTools: [
      {
        toolName: "server_health",
        description: "Check HexStrike-AI Flask backend health and loaded security utility availability.",
        risk: "read",
        inputSchema: { type: "object", properties: {} },
      },
      {
        toolName: "nmap_scan",
        description: "Run an authorized Nmap port and service discovery scan against an in-scope target.",
        risk: "privileged",
        inputSchema: {
          type: "object",
          properties: {
            target: { type: "string", description: "Authorized IP, CIDR, or hostname" },
            scan_type: { type: "string", description: "Scan profile (e.g. -sV, -sC, -F)" },
            ports: { type: "string", description: "Optional port list or range" },
          },
          required: ["target"],
        },
      },
      {
        toolName: "nuclei_scan",
        description: "Run Nuclei template checks against an authorized HTTP target.",
        risk: "privileged",
        inputSchema: {
          type: "object",
          properties: {
            target: { type: "string", description: "Target URL" },
            severity: { type: "string", description: "Comma-separated severities (e.g. medium,high,critical)" },
            tags: { type: "string", description: "Optional template tags" },
          },
          required: ["target"],
        },
      },
      {
        toolName: "ffuf_scan",
        description: "Fuzz web paths or parameters on an authorized target using ffuf.",
        risk: "privileged",
        inputSchema: {
          type: "object",
          properties: {
            url: { type: "string", description: "URL containing FUZZ keyword" },
            wordlist: { type: "string", description: "Optional wordlist path on device" },
          },
          required: ["url"],
        },
      },
      {
        toolName: "gobuster_scan",
        description: "Enumerate directories, DNS subdomains, or vhosts using gobuster.",
        risk: "privileged",
        inputSchema: {
          type: "object",
          properties: {
            url: { type: "string", description: "Target URL" },
            mode: { type: "string", enum: ["dir", "dns", "vhost"] },
            wordlist: { type: "string", description: "Optional wordlist path on device" },
          },
          required: ["url"],
        },
      },
      {
        toolName: "sqlmap_scan",
        description: "Assess an authorized endpoint for SQL injection vulnerabilities with sqlmap.",
        risk: "privileged",
        inputSchema: {
          type: "object",
          properties: {
            url: { type: "string", description: "Target URL with parameter" },
            data: { type: "string", description: "Optional POST body" },
          },
          required: ["url"],
        },
      },
      {
        toolName: "subfinder_enum",
        description: "Passive subdomain discovery for an authorized domain.",
        risk: "read",
        inputSchema: {
          type: "object",
          properties: {
            domain: { type: "string", description: "Authorized root domain" },
          },
          required: ["domain"],
        },
      },
      {
        toolName: "whatweb_fingerprint",
        description: "Identify web server technologies and frameworks for an authorized URL.",
        risk: "read",
        inputSchema: {
          type: "object",
          properties: {
            target: { type: "string", description: "Target URL or host" },
          },
          required: ["target"],
        },
      },
    ],
  },
  {
    id: "local-mcp-stdio",
    name: "Local MCP Server (stdio)",
    category: "mcp",
    descriptionEn:
      "Attach or install any local MCP server that speaks JSON-RPC 2.0 over standard input/output (Python, Node.js, uvx, npx, or compiled binary).",
    descriptionAr:
      "ربط أو تثبيت أي خادم MCP محلي يعمل عبر JSON-RPC 2.0 من خلال الدخل والخرج القياسي (Python أو Node.js أو uvx أو ملف تنفيذي).",
    sourceType: "local",
    transport: "stdio-mcp",
    prerequisites: [],
    installSteps: [],
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-everything"],
    workingSubdir: "",
    httpHost: "127.0.0.1",
    healthPath: "/health",
    mcpCommand: "npx",
    mcpArgs: ["-y", "@modelcontextprotocol/server-everything"],
    mcpEndpointPath: "/mcp",
    defaultRisk: "write",
    defaultAuthMode: "none",
    suggestedEnvKeys: ["API_KEY", "AUTH_TOKEN"],
  },
  {
    id: "local-mcp-http",
    name: "Local MCP Server (HTTP)",
    category: "mcp",
    descriptionEn:
      "Connect to a Streamable HTTP MCP server already running on localhost on the paired device with Bearer, API key, Basic, or custom header authentication.",
    descriptionAr:
      "الاتصال بخادم MCP يعمل بالفعل عبر HTTP على المضيف المحلي داخل الجهاز المرتبط مع دعم Bearer وAPI key وBasic والترويسات المخصصة.",
    sourceType: "local",
    transport: "http-mcp",
    prerequisites: [],
    installSteps: [],
    args: [],
    httpHost: "127.0.0.1",
    httpPort: 3001,
    healthPath: "/health",
    mcpArgs: [],
    mcpEndpointPath: "/mcp",
    defaultRisk: "write",
    defaultAuthMode: "bearer",
    suggestedEnvKeys: [],
  },
  {
    id: "local-http-service",
    name: "Local HTTP Service",
    category: "service",
    descriptionEn:
      "Load or supervise any local REST/HTTP service on the paired device (e.g., Ollama, internal tooling API, or custom daemon) with health checks and auth headers.",
    descriptionAr:
      "تشغيل أو ربط أي خدمة REST/HTTP محلية على الجهاز المرتبط (مثل Ollama أو واجهة أدوات داخلية) مع فحص الحالة وترويسات المصادقة.",
    sourceType: "local",
    transport: "local-http",
    prerequisites: [],
    installSteps: [],
    args: [],
    httpHost: "127.0.0.1",
    httpPort: 11434,
    healthPath: "/",
    mcpArgs: [],
    mcpEndpointPath: "/",
    defaultRisk: "read",
    defaultAuthMode: "none",
    suggestedEnvKeys: [],
  },
];

export function listDevicePluginRecipes(): DevicePluginRecipe[] {
  return DEVICE_PLUGIN_RECIPES.map((recipe) => ({
    ...recipe,
    prerequisites: [...recipe.prerequisites],
    installSteps: recipe.installSteps.map((s) => ({ ...s, args: [...s.args] })),
    args: [...recipe.args],
    mcpArgs: [...recipe.mcpArgs],
    suggestedEnvKeys: [...recipe.suggestedEnvKeys],
  }));
}

export function getDevicePluginRecipe(id: string): DevicePluginRecipe | undefined {
  return DEVICE_PLUGIN_RECIPES.find((item) => item.id === id);
}

const VALID_SOURCES = new Set<DevicePluginSourceType>(["recipe", "github", "package", "local"]);
const VALID_TRANSPORTS = new Set<DevicePluginTransport>([
  "stdio-mcp",
  "http-mcp",
  "local-http",
  "dual-http-mcp",
]);
const VALID_AUTH_MODES = new Set<DevicePluginAuthMode>([
  "none",
  "bearer",
  "api-key",
  "basic",
  "custom-headers",
]);
const VALID_RISKS = new Set<OperationRisk>(["read", "write", "destructive", "privileged"]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

export function isValidPluginSource(value: string): value is DevicePluginSourceType {
  return VALID_SOURCES.has(value as DevicePluginSourceType);
}

export function isValidPluginTransport(value: string): value is DevicePluginTransport {
  return VALID_TRANSPORTS.has(value as DevicePluginTransport);
}

export function isValidPluginAuthMode(value: string): value is DevicePluginAuthMode {
  return VALID_AUTH_MODES.has(value as DevicePluginAuthMode);
}

export function isValidOperationRisk(value: string): value is OperationRisk {
  return VALID_RISKS.has(value as OperationRisk);
}

export function normalizePluginSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return cleaned || "plugin";
}

export function sanitizeNamespaceSegment(raw: string, maxLen = 20): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, maxLen);
  return cleaned || "x";
}

/**
 * Generates a collision-safe, MCP-compatible tool name scoped to device and plugin.
 * Example: plugin_kali_lab_hexstrike_ai__nmap_scan
 */
export function buildPluginToolNamespace(
  deviceSlugOrId: string,
  pluginSlug: string,
  toolName: string,
): string {
  const dev = sanitizeNamespaceSegment(deviceSlugOrId, 16);
  const plug = sanitizeNamespaceSegment(pluginSlug, 20);
  const tool = sanitizeNamespaceSegment(toolName, 40);
  return `plugin_${dev}_${plug}__${tool}`;
}

export function isAllowedLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return LOOPBACK_HOSTS.has(normalized);
}

export function validateHttpPort(port: unknown): number | undefined {
  if (port === undefined || port === null || port === "") return undefined;
  const num = Number(port);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new Error("invalid-plugin-port");
  }
  return num;
}

export function validateGitRepoUrl(raw: string): string {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("invalid-plugin-repo-url");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("plugin-repo-requires-https");
  }
  if (!parsed.hostname || parsed.username || parsed.password) {
    throw new Error("invalid-plugin-repo-url");
  }
  return parsed.toString();
}

export function validateStructuredCommand(command: string | undefined): string | undefined {
  if (command === undefined || command.trim() === "") return undefined;
  const trimmed = command.trim();
  if (trimmed.length > 260 || /[\r\n\0;|&`$]/.test(trimmed)) {
    throw new Error("invalid-plugin-command");
  }
  return trimmed;
}

export function validateStructuredArgs(args: unknown): string[] {
  if (args === undefined || args === null) return [];
  if (!Array.isArray(args)) {
    throw new Error("invalid-plugin-args");
  }
  if (args.length > 32) {
    throw new Error("too-many-plugin-args");
  }
  return args.map((item) => {
    if (typeof item !== "string" || item.length > 512 || /[\r\n\0]/.test(item)) {
      throw new Error("invalid-plugin-arg");
    }
    return item;
  });
}

export function validateInstallSteps(steps: unknown): DevicePluginInstallStep[] {
  if (steps === undefined || steps === null) return [];
  if (!Array.isArray(steps)) throw new Error("invalid-install-steps");
  if (steps.length > 10) throw new Error("too-many-install-steps");
  return steps.map((step) => {
    if (!step || typeof step !== "object") throw new Error("invalid-install-step");
    const rec = step as Record<string, unknown>;
    const label = typeof rec["label"] === "string" ? rec["label"].trim().slice(0, 120) : "";
    const command = validateStructuredCommand(
      typeof rec["command"] === "string" ? rec["command"] : undefined,
    );
    if (!label || !command) throw new Error("invalid-install-step");
    const args = validateStructuredArgs(rec["args"]);
    const workingSubdir =
      typeof rec["workingSubdir"] === "string" && rec["workingSubdir"].trim()
        ? rec["workingSubdir"].trim().slice(0, 120)
        : undefined;
    return workingSubdir ? { label, command, args, workingSubdir } : { label, command, args };
  });
}

export function validateHeaderName(name: string): string {
  const trimmed = name.trim();
  if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(trimmed)) {
    throw new Error("invalid-header-name");
  }
  const lower = trimmed.toLowerCase();
  if (
    lower === "host" ||
    lower === "content-length" ||
    lower === "transfer-encoding" ||
    lower === "connection" ||
    lower === "upgrade"
  ) {
    throw new Error("forbidden-header-name");
  }
  return trimmed;
}

export function validateRelativeSubpath(value: string | undefined, fallback = "/health"): string {
  const raw = (value ?? fallback).trim();
  if (!raw) return fallback;
  if (!raw.startsWith("/") || raw.includes("..") || /[\r\n\0]/.test(raw)) {
    throw new Error("invalid-plugin-path");
  }
  return raw.slice(0, 240);
}

export function isValidEnvKey(key: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key.trim());
}

const SAFE_PREREQ_NAME = /^[a-zA-Z0-9._+-]{1,64}$/;

export interface UpsertPluginRecipeInput {
  id: string;
  name: string;
  category?: string;
  descriptionEn: string;
  descriptionAr?: string;
  repoUrl?: string | null;
  defaultBranch?: string | null;
  sourceType?: string;
  transport?: string;
  prerequisites?: string[];
  installSteps?: DevicePluginInstallStep[];
  command?: string | null;
  args?: string[];
  workingSubdir?: string | null;
  httpHost?: string;
  httpPort?: number | null;
  healthPath?: string;
  mcpCommand?: string | null;
  mcpArgs?: string[];
  mcpEndpointPath?: string;
  defaultRisk?: string;
  defaultAuthMode?: string;
  suggestedEnvKeys?: string[];
  docsUrl?: string | null;
  warningEn?: string | null;
  warningAr?: string | null;
  enabled?: boolean;
}

function safeJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function mapRecipeRow(row: typeof devicePluginRecipes.$inferSelect, isBuiltin: boolean): DevicePluginRecipe {
  const sourceType = isValidPluginSource(row.sourceType) ? row.sourceType : "recipe";
  const transport = isValidPluginTransport(row.transport) ? row.transport : "stdio-mcp";
  const defaultRisk = isValidOperationRisk(row.defaultRisk) ? row.defaultRisk : "write";
  const defaultAuthMode = isValidPluginAuthMode(row.defaultAuthMode) ? row.defaultAuthMode : "none";
  const builtinRef = isBuiltin ? getDevicePluginRecipe(row.id) : undefined;
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    descriptionEn: row.descriptionEn,
    descriptionAr: row.descriptionAr,
    ...(row.repoUrl ? { repoUrl: row.repoUrl } : {}),
    ...(row.defaultBranch ? { defaultBranch: row.defaultBranch } : {}),
    sourceType,
    transport,
    prerequisites: safeJsonArray<string>(row.prerequisitesJson),
    installSteps: safeJsonArray<DevicePluginInstallStep>(row.installStepsJson),
    ...(row.command ? { command: row.command } : {}),
    args: safeJsonArray<string>(row.argsJson),
    ...(row.workingSubdir ? { workingSubdir: row.workingSubdir } : {}),
    httpHost: row.httpHost || "127.0.0.1",
    ...(row.httpPort ? { httpPort: row.httpPort } : {}),
    healthPath: row.healthPath || "/health",
    ...(row.mcpCommand ? { mcpCommand: row.mcpCommand } : {}),
    mcpArgs: safeJsonArray<string>(row.mcpArgsJson),
    mcpEndpointPath: row.mcpEndpointPath || "/mcp",
    defaultRisk,
    defaultAuthMode,
    suggestedEnvKeys: safeJsonArray<string>(row.suggestedEnvKeysJson),
    ...(row.docsUrl ? { docsUrl: row.docsUrl } : {}),
    ...(row.warningEn ? { warningEn: row.warningEn } : {}),
    ...(row.warningAr ? { warningAr: row.warningAr } : {}),
    ...(builtinRef?.presetTools ? { presetTools: builtinRef.presetTools.map((t) => ({ ...t })) } : {}),
    enabled: Boolean(row.enabled),
    isBuiltin,
    updatedAt: row.updatedAt,
  };
}

function cloneBuiltinRecipe(recipe: DevicePluginRecipe): DevicePluginRecipe {
  return {
    ...recipe,
    prerequisites: [...recipe.prerequisites],
    installSteps: recipe.installSteps.map((s) => ({ ...s, args: [...s.args] })),
    args: [...recipe.args],
    mcpArgs: [...recipe.mcpArgs],
    suggestedEnvKeys: [...recipe.suggestedEnvKeys],
    ...(recipe.presetTools ? { presetTools: recipe.presetTools.map((t) => ({ ...t })) } : {}),
    enabled: true,
    isBuiltin: true,
  };
}

function validateDocsUrl(raw: string | null | undefined): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error("invalid-recipe-docs-url");
  }
  if (parsed.protocol !== "https:") throw new Error("invalid-recipe-docs-url");
  return parsed.toString();
}

export function validatePluginRecipeInput(raw: UpsertPluginRecipeInput): Omit<DevicePluginRecipe, "isBuiltin" | "updatedAt"> & { enabled: boolean } {
  const id = normalizePluginSlug(raw.id);
  if (!id || id.length < 2) throw new Error("invalid-recipe-id");
  const name = raw.name?.trim().slice(0, 80) ?? "";
  if (!name) throw new Error("recipe-name-required");
  const category = (raw.category?.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "mcp").slice(0, 40);
  const descriptionEn = raw.descriptionEn?.trim().slice(0, 500) ?? "";
  if (!descriptionEn) throw new Error("recipe-description-required");
  const descriptionAr = raw.descriptionAr?.trim().slice(0, 500) || descriptionEn;

  const sourceType: DevicePluginSourceType = raw.sourceType && isValidPluginSource(raw.sourceType)
    ? raw.sourceType
    : raw.sourceType
      ? (() => { throw new Error("invalid-plugin-source"); })()
      : "recipe";
  const transport: DevicePluginTransport = raw.transport && isValidPluginTransport(raw.transport)
    ? raw.transport
    : raw.transport
      ? (() => { throw new Error("invalid-plugin-transport"); })()
      : "stdio-mcp";
  const defaultRisk: OperationRisk = raw.defaultRisk && isValidOperationRisk(raw.defaultRisk)
    ? raw.defaultRisk
    : raw.defaultRisk
      ? (() => { throw new Error("invalid-operation-risk"); })()
      : "write";
  const defaultAuthMode: DevicePluginAuthMode = raw.defaultAuthMode && isValidPluginAuthMode(raw.defaultAuthMode)
    ? raw.defaultAuthMode
    : raw.defaultAuthMode
      ? (() => { throw new Error("invalid-plugin-auth-mode"); })()
      : "none";

  const repoUrl = raw.repoUrl && raw.repoUrl.trim() ? validateGitRepoUrl(raw.repoUrl) : undefined;
  const defaultBranch = raw.defaultBranch?.trim()
    ? (() => {
        const b = raw.defaultBranch.trim().slice(0, 64);
        if (b.startsWith("-") || /[\r\n\0]/.test(b)) throw new Error("invalid-plugin-source-ref");
        return b;
      })()
    : undefined;

  const prerequisites = Array.from(
    new Set(
      (Array.isArray(raw.prerequisites) ? raw.prerequisites : [])
        .map((p) => String(p).trim())
        .filter((p) => SAFE_PREREQ_NAME.test(p)),
    ),
  ).slice(0, 24);

  const installSteps = validateInstallSteps(raw.installSteps);
  const command = raw.command && raw.command.trim() ? validateStructuredCommand(raw.command) : undefined;
  const args = validateStructuredArgs(raw.args);
  const workingSubdir = raw.workingSubdir?.trim()
    ? (() => {
        const sub = raw.workingSubdir.trim().slice(0, 120);
        if (sub.includes("..") || sub.startsWith("/") || /[\r\n\0]/.test(sub)) {
          throw new Error("invalid-plugin-subdir");
        }
        return sub;
      })()
    : undefined;

  const httpHost = raw.httpHost?.trim() || "127.0.0.1";
  if (!isAllowedLoopbackHost(httpHost)) throw new Error("plugin-http-host-must-be-loopback");
  const httpPort = validateHttpPort(raw.httpPort ?? undefined);
  const healthPath = validateRelativeSubpath(raw.healthPath, "/health");
  const mcpCommand = raw.mcpCommand && raw.mcpCommand.trim() ? validateStructuredCommand(raw.mcpCommand) : undefined;
  const mcpArgs = validateStructuredArgs(raw.mcpArgs);
  const mcpEndpointPath = validateRelativeSubpath(raw.mcpEndpointPath, "/mcp");

  const suggestedEnvKeys = Array.from(
    new Set(
      (Array.isArray(raw.suggestedEnvKeys) ? raw.suggestedEnvKeys : [])
        .map((k) => String(k).trim())
        .filter((k) => isValidEnvKey(k)),
    ),
  ).slice(0, 24);

  const docsUrl = validateDocsUrl(raw.docsUrl);
  const warningEn = raw.warningEn?.trim().slice(0, 500) || undefined;
  const warningAr = raw.warningAr?.trim().slice(0, 500) || undefined;
  const enabled = typeof raw.enabled === "boolean" ? raw.enabled : true;

  return {
    id,
    name,
    category,
    descriptionEn,
    descriptionAr,
    ...(repoUrl ? { repoUrl } : {}),
    ...(defaultBranch ? { defaultBranch } : {}),
    sourceType,
    transport,
    prerequisites,
    installSteps,
    ...(command ? { command } : {}),
    args,
    ...(workingSubdir ? { workingSubdir } : {}),
    httpHost,
    ...(httpPort !== undefined ? { httpPort } : {}),
    healthPath,
    ...(mcpCommand ? { mcpCommand } : {}),
    mcpArgs,
    mcpEndpointPath,
    defaultRisk,
    defaultAuthMode,
    suggestedEnvKeys,
    ...(docsUrl ? { docsUrl } : {}),
    ...(warningEn ? { warningEn } : {}),
    ...(warningAr ? { warningAr } : {}),
    enabled,
  };
}

const BUILTIN_RECIPE_IDS = new Set(DEVICE_PLUGIN_RECIPES.map((r) => r.id));

/**
 * Returns all recipes visible to the Admin console (built-in starters overlaid
 * with any persisted SQLite overrides, plus custom admin-created recipes).
 */
export function listAllPluginRecipesForAdmin(): DevicePluginRecipe[] {
  const byId = new Map<string, DevicePluginRecipe>();
  for (const builtin of DEVICE_PLUGIN_RECIPES) {
    byId.set(builtin.id, cloneBuiltinRecipe(builtin));
  }
  const rows = db.select().from(devicePluginRecipes).all();
  for (const row of rows) {
    byId.set(row.id, mapRecipeRow(row, BUILTIN_RECIPE_IDS.has(row.id)));
  }
  return Array.from(byId.values());
}

/**
 * Returns only enabled recipes for end-user plugin installation.
 */
export function listEffectivePluginRecipes(): DevicePluginRecipe[] {
  return listAllPluginRecipesForAdmin().filter((recipe) => recipe.enabled !== false);
}

export function getEffectivePluginRecipe(id: string): DevicePluginRecipe | undefined {
  const normalized = id.trim();
  const row = db
    .select()
    .from(devicePluginRecipes)
    .where(eq(devicePluginRecipes.id, normalized))
    .get();
  if (row) return mapRecipeRow(row, BUILTIN_RECIPE_IDS.has(row.id));
  const builtin = getDevicePluginRecipe(normalized);
  return builtin ? cloneBuiltinRecipe(builtin) : undefined;
}

export function upsertAdminPluginRecipe(input: UpsertPluginRecipeInput): DevicePluginRecipe {
  const validated = validatePluginRecipeInput(input);
  const now = new Date().toISOString();
  const existing = db
    .select({ id: devicePluginRecipes.id, createdAt: devicePluginRecipes.createdAt })
    .from(devicePluginRecipes)
    .where(eq(devicePluginRecipes.id, validated.id))
    .get();

  const values = {
    id: validated.id,
    name: validated.name,
    category: validated.category,
    descriptionEn: validated.descriptionEn,
    descriptionAr: validated.descriptionAr,
    repoUrl: validated.repoUrl ?? null,
    defaultBranch: validated.defaultBranch ?? null,
    sourceType: validated.sourceType,
    transport: validated.transport,
    prerequisitesJson: JSON.stringify(validated.prerequisites),
    installStepsJson: JSON.stringify(validated.installSteps),
    command: validated.command ?? null,
    argsJson: JSON.stringify(validated.args),
    workingSubdir: validated.workingSubdir ?? null,
    httpHost: validated.httpHost,
    httpPort: validated.httpPort ?? null,
    healthPath: validated.healthPath,
    mcpCommand: validated.mcpCommand ?? null,
    mcpArgsJson: JSON.stringify(validated.mcpArgs),
    mcpEndpointPath: validated.mcpEndpointPath,
    defaultRisk: validated.defaultRisk,
    defaultAuthMode: validated.defaultAuthMode,
    suggestedEnvKeysJson: JSON.stringify(validated.suggestedEnvKeys),
    docsUrl: validated.docsUrl ?? null,
    warningEn: validated.warningEn ?? null,
    warningAr: validated.warningAr ?? null,
    enabled: validated.enabled,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  if (existing) {
    db.update(devicePluginRecipes)
      .set(values)
      .where(eq(devicePluginRecipes.id, validated.id))
      .run();
  } else {
    db.insert(devicePluginRecipes).values(values).run();
  }

  const saved = getEffectivePluginRecipe(validated.id);
  if (!saved) throw new Error("recipe-save-failed");
  return saved;
}

export function deleteAdminPluginRecipe(id: string): { deleted: boolean; resetToBuiltin: boolean } {
  const normalized = id.trim();
  const existing = db
    .select({ id: devicePluginRecipes.id })
    .from(devicePluginRecipes)
    .where(eq(devicePluginRecipes.id, normalized))
    .get();
  if (!existing) return { deleted: false, resetToBuiltin: false };
  db.delete(devicePluginRecipes).where(eq(devicePluginRecipes.id, normalized)).run();
  return { deleted: true, resetToBuiltin: BUILTIN_RECIPE_IDS.has(normalized) };
}

