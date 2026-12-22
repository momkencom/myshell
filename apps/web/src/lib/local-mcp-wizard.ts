import type {
  MarketplaceLocalConfig,
  MarketplaceLocalTransport,
  OperationRisk,
} from "@myshell/contracts";

export interface LocalMcpEnvDraft {
  id: string;
  key: string;
  value: string;
  isSecret: boolean;
}

export interface LocalMcpWizardDraft {
  name: string;
  slug: string;
  description: string;
  transport: MarketplaceLocalTransport;
  command: string;
  args: string[];
  localPath: string;
  httpHost: "127.0.0.1" | "localhost" | "::1";
  httpPort: string;
  healthPath: string;
  mcpEndpointPath: string;
  env: LocalMcpEnvDraft[];
  exposeViaMcp: boolean;
  defaultRisk: OperationRisk;
}

export interface LocalMcpPreset {
  id: string;
  labelEn: string;
  labelAr: string;
  descriptionEn: string;
  descriptionAr: string;
  patch: Partial<LocalMcpWizardDraft>;
}

export const SAFE_ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export const LOCAL_MCP_PRESETS: LocalMcpPreset[] = [
  {
    id: "custom",
    labelEn: "Custom Binary",
    labelAr: "ملف تنفيذي مخصص",
    descriptionEn: "Start from an empty binary path and argument list.",
    descriptionAr: "ابدأ بمسار تنفيذي وقائمة معاملات فارغة.",
    patch: {
      transport: "stdio-mcp",
      command: "",
      args: [],
      localPath: "",
      httpPort: "",
      healthPath: "/health",
      mcpEndpointPath: "/mcp",
    },
  },
  {
    id: "hexstrike-ai",
    labelEn: "HexStrike-AI",
    labelAr: "HexStrike-AI",
    descriptionEn: "Python venv MCP bridge targeting local port 8888.",
    descriptionAr: "جسر Python MCP متصل بالمنفذ المحلي 8888.",
    patch: {
      name: "HexStrike-AI",
      slug: "hexstrike-ai",
      description: "Local HexStrike-AI security MCP server bridge.",
      transport: "dual-http-mcp",
      command: "/opt/HexStrike-AI/hexstrike-env/bin/python",
      args: [
        "/opt/HexStrike-AI/hexstrike_mcp.py",
        "--server",
        "http://127.0.0.1:8888",
      ],
      localPath: "/opt/HexStrike-AI",
      httpHost: "127.0.0.1",
      httpPort: "8888",
      healthPath: "/health",
      mcpEndpointPath: "/mcp",
      defaultRisk: "write",
    },
  },
  {
    id: "npx-stdio",
    labelEn: "Node / npx",
    labelAr: "Node / npx",
    descriptionEn: "Run a stdio MCP package via npx.",
    descriptionAr: "تشغيل حزمة MCP عبر npx باستخدام stdio.",
    patch: {
      transport: "stdio-mcp",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "/workspace"],
      localPath: "",
      httpPort: "",
    },
  },
  {
    id: "python-stdio",
    labelEn: "Python Script",
    labelAr: "سكربت Python",
    descriptionEn: "Run a local Python MCP server over stdio.",
    descriptionAr: "تشغيل خادم MCP محلي مكتوب بلغة Python.",
    patch: {
      transport: "stdio-mcp",
      command: "python3",
      args: ["/path/to/mcp_server.py"],
      localPath: "",
      httpPort: "",
    },
  },
];

/**
 * Splits a command-line string into executable binary and argument array,
 * respecting single quotes, double quotes, and backslash escapes without invoking a shell.
 */
export function parseCommandString(raw: string): { command: string; args: string[] } {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaping = false;
  let hasToken = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;

    if (escaping) {
      current += ch;
      escaping = false;
      hasToken = true;
      continue;
    }

    if (ch === "\\" && quote !== "'") {
      escaping = true;
      hasToken = true;
      continue;
    }

    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = "";
        hasToken = false;
      }
      continue;
    }

    current += ch;
    hasToken = true;
  }

  if (escaping) {
    current += "\\";
    hasToken = true;
  }
  if (hasToken) {
    tokens.push(current);
  }

  const [command = "", ...args] = tokens;
  return { command, args };
}

export function slugifyServerName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
}

export function validateBinaryPath(command: string): {
  valid: boolean;
  reason?: "empty" | "control-chars" | "too-long";
} {
  const trimmed = command.trim();
  if (!trimmed) return { valid: false, reason: "empty" };
  if (trimmed.length > 512) return { valid: false, reason: "too-long" };
  if (/[\r\n\0]/.test(trimmed)) return { valid: false, reason: "control-chars" };
  return { valid: true };
}

export function validateEnvKey(key: string): boolean {
  return SAFE_ENV_KEY_RE.test(key.trim());
}

export function formatCommandPreview(command: string, args: string[]): string {
  const quoteArg = (value: string) =>
    /\s|["']/.test(value) ? `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"` : value;
  const parts = [command.trim(), ...args.map((a) => a.trim()).filter(Boolean)].filter(Boolean);
  return parts.map(quoteArg).join(" ");
}

export function needsHttpSettings(transport: MarketplaceLocalTransport): boolean {
  return transport === "http-mcp" || transport === "dual-http-mcp" || transport === "local-http";
}

export interface LocalMcpAttachPayload {
  slug: string;
  name: string;
  description?: string;
  localConfig: MarketplaceLocalConfig;
  env?: Array<{ key: string; value: string; isSecret: boolean }>;
  defaultRisk: OperationRisk;
  exposeViaMcp: boolean;
}

export function buildLocalMcpAttachPayload(draft: LocalMcpWizardDraft): LocalMcpAttachPayload {
  const cleanCommand = draft.command.trim();
  const cleanArgs = draft.args.map((a) => a.trim()).filter(Boolean);
  const cleanName = draft.name.trim() || cleanCommand.split(/[\\/]/).pop() || "Local MCP Server";
  const cleanSlug = slugifyServerName(draft.slug || cleanName) || "local-mcp-server";
  const cleanLocalPath = draft.localPath.trim();
  const cleanHealthPath = draft.healthPath.trim().startsWith("/")
    ? draft.healthPath.trim()
    : `/${draft.healthPath.trim() || "health"}`;
  const cleanMcpPath = draft.mcpEndpointPath.trim().startsWith("/")
    ? draft.mcpEndpointPath.trim()
    : `/${draft.mcpEndpointPath.trim() || "mcp"}`;

  const parsedPort = Number(draft.httpPort.trim());
  const validPort =
    needsHttpSettings(draft.transport) &&
    Number.isInteger(parsedPort) &&
    parsedPort >= 1 &&
    parsedPort <= 65535
      ? parsedPort
      : undefined;

  const localConfig: MarketplaceLocalConfig = {
    sourceType: "local",
    transport: draft.transport,
    command: cleanCommand,
    args: cleanArgs,
    ...(cleanLocalPath ? { localPath: cleanLocalPath } : {}),
    ...(needsHttpSettings(draft.transport)
      ? {
          httpHost: draft.httpHost,
          ...(validPort !== undefined ? { httpPort: validPort } : {}),
          healthPath: cleanHealthPath,
          mcpEndpointPath: cleanMcpPath,
        }
      : {}),
  };

  const validEnv = draft.env
    .filter((row) => validateEnvKey(row.key))
    .map((row) => ({
      key: row.key.trim(),
      value: row.value,
      isSecret: row.isSecret,
    }));

  const cleanDescription = draft.description.trim();

  return {
    slug: cleanSlug,
    name: cleanName,
    ...(cleanDescription ? { description: cleanDescription } : {}),
    localConfig,
    ...(validEnv.length > 0 ? { env: validEnv } : {}),
    defaultRisk: draft.defaultRisk,
    exposeViaMcp: draft.exposeViaMcp,
  };
}
