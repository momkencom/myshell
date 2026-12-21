import type {
  DevicePluginAuthMode,
  DevicePluginInstallStep,
  DevicePluginRecipe,
  DevicePluginSourceType,
  DevicePluginTransport,
  OperationRisk,
} from "@myshell/contracts";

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
