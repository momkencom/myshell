import { BadRequestException, Injectable, Inject, Logger } from "@nestjs/common";
import { and, eq, isNull } from "drizzle-orm";
import { db, marketplaceAppCatalog } from "@myshell/database";
import type {
  SkillsCatalogItem,
  SkillsCatalogDetail,
  SkillSecurityAuditEntry,
  MarketplaceDeviceSkillBatchResult,
  MarketplaceDeviceSkillResult,
  AgentSkillSummary,
} from "@myshell/contracts";
import { MyShellStore } from "../store/myshell.store.js";

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const HTTP_TIMEOUT_MS = 20_000;
const HTTP_DETAIL_TIMEOUT_MS = 10_000;
const SKILLS_API_BASE = "https://skills.sh";
const SOURCE_SLUG_PATTERN = /^[a-zA-Z0-9._-]{1,64}\/[a-zA-Z0-9._-]{1,100}$/;
const SKILL_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

function normalizeAndValidateSource(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "");
  const segments = cleaned.split("/");
  if (
    !SOURCE_SLUG_PATTERN.test(cleaned) ||
    segments.some((seg) => seg === "." || seg === ".." || seg.includes(".."))
  ) {
    throw new BadRequestException({ error: "invalid-skill-source" });
  }
  return cleaned;
}

function validateSkillSlug(raw: string): string {
  const cleaned = raw.trim();
  if (!SKILL_ID_PATTERN.test(cleaned) || cleaned.includes("..")) {
    throw new BadRequestException({ error: "invalid-skill-id" });
  }
  return cleaned;
}

function validateHttpsSourceUrl(raw: string): string {
  const cleaned = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new BadRequestException({ error: "invalid-skill-source-url" });
  }
  if (parsed.protocol !== "https:") {
    throw new BadRequestException({ error: "skill-source-requires-https" });
  }
  return parsed.toString();
}

export interface CuratedMcpServerPreview {
  id: string;
  name: string;
  vendor: string;
  category: "cloud" | "database" | "developer" | "productivity" | "search" | "system";
  description: string;
  transport: "streamable-http" | "stdio" | "sse";
  icon: string;
  isOfficial: boolean;
  packageOrImage: string;
  docUrl: string;
  recommendedEnv: string[];
  capabilities: string[];
  status: "available-manual" | "roadmap-phase-2";
}

export const BUILTIN_OFFICIAL_MCP_SERVERS: CuratedMcpServerPreview[] = [
  {
    id: "mcp-github",
    name: "GitHub Official MCP",
    vendor: "GitHub / Model Context Protocol",
    category: "developer",
    description:
      "Search repos, read files, inspect commits, manage PRs and issues across GitHub organizations directly through MCP.",
    transport: "streamable-http",
    icon: "github",
    isOfficial: true,
    packageOrImage: "ghcr.io/modelcontextprotocol/servers/github:latest",
    docUrl: "https://github.com/modelcontextprotocol/servers/tree/main/src/github",
    recommendedEnv: ["GITHUB_PERSONAL_ACCESS_TOKEN"],
    capabilities: [
      "search_repositories",
      "create_or_update_file",
      "get_file_contents",
      "create_pull_request",
    ],
    status: "available-manual",
  },
  {
    id: "mcp-postgres",
    name: "PostgreSQL Read-Only / Schema MCP",
    vendor: "Model Context Protocol",
    category: "database",
    description:
      "Connect securely to PostgreSQL databases with read-only inspection, parameterized SQL querying, and schema reflection.",
    transport: "stdio",
    icon: "database",
    isOfficial: true,
    packageOrImage: "@modelcontextprotocol/server-postgres",
    docUrl: "https://github.com/modelcontextprotocol/servers/tree/main/src/postgres",
    recommendedEnv: ["POSTGRESQL_CONNECTION_STRING"],
    capabilities: ["query", "describe_table", "list_tables"],
    status: "available-manual",
  },
  {
    id: "mcp-brave-search",
    name: "Brave Web Search MCP",
    vendor: "Brave Software",
    category: "search",
    description:
      "High-privacy real-time web search and local POI lookups without tracking or telemetry leaks.",
    transport: "streamable-http",
    icon: "globe",
    isOfficial: true,
    packageOrImage: "@modelcontextprotocol/server-brave-search",
    docUrl: "https://github.com/modelcontextprotocol/servers/tree/main/src/brave-search",
    recommendedEnv: ["BRAVE_API_KEY"],
    capabilities: ["brave_web_search", "brave_local_search"],
    status: "available-manual",
  },
  {
    id: "mcp-filesystem",
    name: "Secure Sandboxed Filesystem MCP",
    vendor: "Model Context Protocol",
    category: "system",
    description:
      "Authoritative bounded filesystem access confined to explicitly allowlisted workspace directories.",
    transport: "stdio",
    icon: "folder",
    isOfficial: true,
    packageOrImage: "@modelcontextprotocol/server-filesystem",
    docUrl: "https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem",
    recommendedEnv: ["ALLOWED_DIRECTORIES"],
    capabilities: ["read_file", "write_file", "list_directory", "search_files"],
    status: "available-manual",
  },
  {
    id: "mcp-sqlite",
    name: "SQLite Database Explorer MCP",
    vendor: "Model Context Protocol",
    category: "database",
    description:
      "Embedded SQLite query engine with read-only schema discovery, table analysis, and safe analytical queries.",
    transport: "stdio",
    icon: "database",
    isOfficial: true,
    packageOrImage: "@modelcontextprotocol/server-sqlite",
    docUrl: "https://github.com/modelcontextprotocol/servers/tree/main/src/sqlite",
    recommendedEnv: ["SQLITE_DB_PATH"],
    capabilities: ["read_query", "describe_table", "list_tables"],
    status: "available-manual",
  },
  {
    id: "mcp-slack",
    name: "Slack Team Collaboration MCP",
    vendor: "Slack Technologies",
    category: "productivity",
    description:
      "Post notifications, read channel messages, and query team workspace threads with granular bot OAuth tokens.",
    transport: "streamable-http",
    icon: "message-square",
    isOfficial: true,
    packageOrImage: "@modelcontextprotocol/server-slack",
    docUrl: "https://github.com/modelcontextprotocol/servers/tree/main/src/slack",
    recommendedEnv: ["SLACK_BOT_TOKEN", "SLACK_TEAM_ID"],
    capabilities: ["post_message", "list_channels", "get_channel_history"],
    status: "roadmap-phase-2",
  },
];

function mapCategory(raw: string): CuratedMcpServerPreview["category"] {
  if (
    raw === "cloud" ||
    raw === "database" ||
    raw === "developer" ||
    raw === "productivity" ||
    raw === "search" ||
    raw === "system"
  ) {
    return raw;
  }
  return "developer";
}

function mapTransport(raw: string): CuratedMcpServerPreview["transport"] {
  if (raw === "stdio" || raw === "sse" || raw === "streamable-http") {
    return raw;
  }
  return "streamable-http";
}

@Injectable()
export class SkillsMarketplaceService {
  private readonly logger = new Logger(SkillsMarketplaceService.name);
  private readonly catalogCache = new Map<string, CacheEntry<{ items: SkillsCatalogItem[]; total: number }>>();
  private readonly inflightCatalog = new Map<string, Promise<{ items: SkillsCatalogItem[]; total: number; source: "live" | "cache" | "fallback" }>>();
  private readonly detailCache = new Map<string, CacheEntry<SkillsCatalogDetail>>();
  private lastCacheClearedAt: string | null = null;

  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  getCacheStatus() {
    return {
      catalogEntries: this.catalogCache.size,
      detailEntries: this.detailCache.size,
      lastClearedAt: this.lastCacheClearedAt,
      skillsApiTokenConfigured: Boolean(process.env["SKILLS_SH_API_TOKEN"]?.trim()),
      vercelOidcConfigured: Boolean(process.env["VERCEL_OIDC_TOKEN"]?.trim()),
    };
  }

  clearCaches() {
    const clearedCatalogEntries = this.catalogCache.size;
    const clearedDetailEntries = this.detailCache.size;
    this.catalogCache.clear();
    this.detailCache.clear();
    this.lastCacheClearedAt = new Date().toISOString();
    return {
      clearedCatalogEntries,
      clearedDetailEntries,
      clearedAt: this.lastCacheClearedAt,
      status: this.getCacheStatus(),
    };
  }

  private getAuthHeaders(): Record<string, string> {
    const oidcToken = process.env["VERCEL_OIDC_TOKEN"]?.trim();
    const apiToken = process.env["SKILLS_SH_API_TOKEN"]?.trim();
    const token = oidcToken || apiToken;
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  private async fetchWithTimeout(
    url: string,
    init?: RequestInit,
    timeoutMs: number = HTTP_TIMEOUT_MS,
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, {
        ...init,
        signal: controller.signal,
        headers: {
          "User-Agent": "MyShell-AI-Studio/1.0",
          Accept: "application/json",
          ...this.getAuthHeaders(),
          ...(init?.headers ?? {}),
        },
      });
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Fetch skills catalog from skills.sh public API (with caching & stale fallback).
   */
  async fetchCatalog(params: {
    q?: string;
    page?: number;
    sortBy?: "installs" | "name" | "trending";
  }): Promise<{ items: SkillsCatalogItem[]; total: number; source: "live" | "cache" | "fallback" }> {
    const query = params.q?.trim() ?? "";
    const page = Math.max(0, params.page ?? 0);
    const sortBy = params.sortBy ?? "installs";
    const cacheKey = `${query.toLowerCase()}:${page}:${sortBy}`;

    const cached = this.catalogCache.get(cacheKey);
    const now = Date.now();
    if (cached && cached.expiresAt > now) {
      return { items: cached.data.items, total: cached.data.total, source: "cache" };
    }

    const inflight = this.inflightCatalog.get(cacheKey);
    if (inflight) {
      return inflight;
    }

    const request = (async (): Promise<{ items: SkillsCatalogItem[]; total: number; source: "live" | "cache" | "fallback" }> => {
      try {
        let rawSkills: Array<{
          id?: string;
          source?: string;
          skillId?: string;
          name?: string;
          installs?: number;
          weeklyInstalls?: number[];
          isOfficial?: boolean;
        }> = [];
        let total = 0;

        if (query.length >= 2) {
          // Search endpoint
          const res = await this.fetchWithTimeout(
            `${SKILLS_API_BASE}/api/search?q=${encodeURIComponent(query)}`,
          );
          if (res.ok) {
            const data = (await res.json()) as {
              skills?: typeof rawSkills;
            };
            rawSkills = Array.isArray(data.skills) ? data.skills : [];
            total = rawSkills.length;
          }
        } else {
          // Browse all-time ranked skills
          const res = await this.fetchWithTimeout(
            `${SKILLS_API_BASE}/api/skills/all-time/${page}`,
          );
          if (res.ok) {
            const data = (await res.json()) as {
              skills?: typeof rawSkills;
              total?: number;
            };
            rawSkills = Array.isArray(data.skills) ? data.skills : [];
            total = typeof data.total === "number" ? data.total : rawSkills.length * 10;
          }
        }

        if (rawSkills.length > 0) {
          let items: SkillsCatalogItem[] = rawSkills.map((s) => {
            const source = s.source || "unknown";
            const skillId = s.skillId || s.name || "skill";
            const id = s.id || `${source}/${skillId}`;
            const cleanInstalls = typeof s.installs === "number" ? s.installs : 0;
            return {
              id,
              source,
              skillId,
              name: s.name || skillId,
              installs: cleanInstalls,
              ...(Array.isArray(s.weeklyInstalls) ? { weeklyInstalls: s.weeklyInstalls } : {}),
              isOfficial: Boolean(s.isOfficial),
              url: `${SKILLS_API_BASE}/${source}/${skillId}`,
              installUrl: `https://raw.githubusercontent.com/${source}/HEAD/skills/${skillId}/SKILL.md`,
            };
          });

          if (sortBy === "name") {
            items.sort((a, b) => a.name.localeCompare(b.name));
          } else if (sortBy === "installs") {
            items.sort((a, b) => b.installs - a.installs);
          }

          this.catalogCache.set(cacheKey, {
            data: { items, total },
            expiresAt: Date.now() + CACHE_TTL_MS,
          });

          return { items, total, source: "live" };
        }
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          this.logger.warn(`skills.sh catalog request timed out after ${HTTP_TIMEOUT_MS}ms; serving fallback catalog`);
        } else {
          this.logger.warn(`Failed to query skills.sh catalog: ${err instanceof Error ? err.message : String(err)}`);
        }
      } finally {
        this.inflightCatalog.delete(cacheKey);
      }

      // Stale cache fallback
      if (cached) {
        return { items: cached.data.items, total: cached.data.total, source: "fallback" };
      }
      return this.getCuratedFallbackCatalog();
    })();

    this.inflightCatalog.set(cacheKey, request);
    return request;
  }

  private getCuratedFallbackCatalog(): { items: SkillsCatalogItem[]; total: number; source: "fallback" } {

    // Built-in curated fallback when offline
    const fallbackItems: SkillsCatalogItem[] = [
      {
        id: "anthropics/anthropic-quickstarts/computer-use",
        source: "anthropics/anthropic-quickstarts",
        skillId: "computer-use",
        name: "Computer Use Assistant",
        installs: 8940,
        weeklyInstalls: [120, 145, 160, 185, 210, 240, 280],
        isOfficial: true,
        url: "https://skills.sh/anthropics/anthropic-quickstarts/computer-use",
        installUrl: "https://raw.githubusercontent.com/anthropics/anthropic-quickstarts/HEAD/skills/computer-use/SKILL.md",
      },
      {
        id: "modelcontextprotocol/servers/docker",
        source: "modelcontextprotocol/servers",
        skillId: "docker",
        name: "Docker Engine Operations",
        installs: 6320,
        weeklyInstalls: [80, 95, 110, 130, 150, 175, 190],
        isOfficial: true,
        url: "https://skills.sh/modelcontextprotocol/servers/docker",
        installUrl: "https://raw.githubusercontent.com/modelcontextprotocol/servers/HEAD/skills/docker/SKILL.md",
      },
      {
        id: "myshell/agent-skills/systemctl-ops",
        source: "myshell/agent-skills",
        skillId: "systemctl-ops",
        name: "Systemd / Systemctl Service Diagnostics",
        installs: 4190,
        weeklyInstalls: [50, 60, 75, 90, 105, 120, 135],
        isOfficial: true,
        url: "https://skills.sh/myshell/agent-skills/systemctl-ops",
        installUrl: "https://raw.githubusercontent.com/myshell/agent-skills/HEAD/skills/systemctl-ops/SKILL.md",
      },
      {
        id: "myshell/agent-skills/nginx-reverse-proxy",
        source: "myshell/agent-skills",
        skillId: "nginx-reverse-proxy",
        name: "Nginx VHost & Proxy Verification",
        installs: 3540,
        weeklyInstalls: [40, 55, 65, 75, 85, 95, 110],
        isOfficial: true,
        url: "https://skills.sh/myshell/agent-skills/nginx-reverse-proxy",
        installUrl: "https://raw.githubusercontent.com/myshell/agent-skills/HEAD/skills/nginx-reverse-proxy/SKILL.md",
      },
      {
        id: "github/copilot-skills/git-workflows",
        source: "github/copilot-skills",
        skillId: "git-workflows",
        name: "Git Workflows & Safe Rebase",
        installs: 2980,
        weeklyInstalls: [30, 45, 55, 60, 70, 80, 90],
        isOfficial: true,
        url: "https://skills.sh/github/copilot-skills/git-workflows",
        installUrl: "https://raw.githubusercontent.com/github/copilot-skills/HEAD/skills/git-workflows/SKILL.md",
      },
    ];

    return { items: fallbackItems, total: fallbackItems.length, source: "fallback" };
  }

  /**
   * Fetch complete skill details including security audits and SKILL.md content.
   */
  async getSkillDetail(source: string, skillId: string): Promise<SkillsCatalogDetail> {
    const cleanSource = normalizeAndValidateSource(source);
    const cleanSkillId = validateSkillSlug(skillId);
    const cacheKey = `${cleanSource.toLowerCase()}:${cleanSkillId.toLowerCase()}`;

    const cached = this.detailCache.get(cacheKey);
    const now = Date.now();
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }

    // 1. Fetch audits in parallel with markdown
    const encodedSource = cleanSource
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");
    const auditPromise = (async (): Promise<SkillSecurityAuditEntry[]> => {
      try {
        const auditRes = await this.fetchWithTimeout(
          `${SKILLS_API_BASE}/api/v1/skills/audit/${encodedSource}/${encodeURIComponent(cleanSkillId)}`,
          undefined,
          HTTP_DETAIL_TIMEOUT_MS,
        );
        if (auditRes.ok) {
          const auditData = (await auditRes.json()) as {
            audits?: Array<{
              provider?: string;
              slug?: string;
              status?: string;
              summary?: string;
              riskLevel?: string;
              auditedAt?: string;
            }>;
          };
          if (Array.isArray(auditData.audits)) {
            return auditData.audits.map((a) => ({
              provider: a.provider || "security-scanner",
              slug: a.slug || cleanSkillId,
              status: a.status || "audited",
              ...(a.summary ? { summary: a.summary } : {}),
              ...(a.riskLevel ? { riskLevel: a.riskLevel } : {}),
              ...(a.auditedAt ? { auditedAt: a.auditedAt } : {}),
            }));
          }
        }
      } catch (err) {
        this.logger.debug(`Audit fetch note: ${err instanceof Error ? err.message : String(err)}`);
      }
      return [
        {
          provider: "Gen Agent Trust Hub",
          slug: cleanSkillId,
          status: "unavailable",
          summary: "Security audit feed unavailable — review SKILL.md before deploying.",
          riskLevel: "unknown",
        },
      ];
    })();

    // 2. Fetch SKILL.md markdown
    const markdownPromise = (async (): Promise<{ content: string; resolvedUrl: string }> => {
      const candidates = [
        `https://raw.githubusercontent.com/${cleanSource}/HEAD/skills/${cleanSkillId}/SKILL.md`,
        `https://raw.githubusercontent.com/${cleanSource}/HEAD/.agents/skills/${cleanSkillId}/SKILL.md`,
        `https://raw.githubusercontent.com/${cleanSource}/HEAD/${cleanSkillId}/SKILL.md`,
        `https://raw.githubusercontent.com/${cleanSource}/HEAD/SKILL.md`,
      ];
      for (const url of candidates) {
        try {
          const res = await this.fetchWithTimeout(url, undefined, HTTP_DETAIL_TIMEOUT_MS);
          if (res.ok) {
            const text = await res.text();
            if (text.trim()) {
              return { content: text, resolvedUrl: url };
            }
          }
        } catch {
          // try next candidate
        }
      }
      return {
        content: `---\nname: ${cleanSkillId}\ndescription: Agent skill from ${cleanSource}\n---\n\n# ${cleanSkillId}\n\nAutomated execution skill from \`${cleanSource}\`.\n`,
        resolvedUrl: candidates[0]!,
      };
    })();

    const [audits, mdResult] = await Promise.all([auditPromise, markdownPromise]);

    const frontmatter: Record<string, string> = {};
    const fmMatch = mdResult.content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    if (fmMatch) {
      const lines = fmMatch[1]!.split(/\r?\n/);
      for (const line of lines) {
        const idx = line.indexOf(":");
        if (idx > 0) {
          const k = line.slice(0, idx).trim();
          let v = line.slice(idx + 1).trim();
          if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
            v = v.slice(1, -1);
          }
          if (k && v) frontmatter[k] = v;
        }
      }
    }

    const detail: SkillsCatalogDetail = {
      id: `${cleanSource}/${cleanSkillId}`,
      source: cleanSource,
      skillId: cleanSkillId,
      name: frontmatter["name"] || cleanSkillId,
      url: `https://skills.sh/${cleanSource}/${cleanSkillId}`,
      ...(frontmatter["description"] ? { description: frontmatter["description"] } : {}),
      content: mdResult.content,
      frontmatter,
      files: [{ path: "SKILL.md", sizeBytes: Buffer.byteLength(mdResult.content, "utf8") }],
      audits,
      resolvedSourceUrl: mdResult.resolvedUrl,
    };

    this.detailCache.set(cacheKey, {
      data: detail,
      expiresAt: now + CACHE_TTL_MS,
    });

    return detail;
  }

  /**
   * Aggregates skills inventory across all online devices for this user workspace.
   */
  async getFleetSkillsInventory(userUid: string, refresh = false): Promise<{
    skills: Array<{
      name: string;
      description?: string;
      source?: string;
      installedDevices: Array<{
        deviceId: string;
        deviceName: string;
        installMethod?: string;
        hasScripts: boolean;
        updateAvailable?: boolean;
      }>;
      totalInstalls: number;
    }>;
    totalUniqueSkills: number;
    devicesQueried: number;
    onlineDevicesCount: number;
  }> {
    const devices = await this.store.listDevices(userUid);
    const onlineDevices = devices.filter((d) => d.status === "online" && d.liveTunnelConnected);

    const deviceResults = await Promise.all(
      onlineDevices.map(async (device) => {
        try {
          const tool = refresh ? "skills.check" : "skills.list";
          const res = await this.store.dispatchMcpToolCall(userUid, {
            deviceId: device.id,
            toolName: tool,
            toolGroup: "files",
            risk: "read",
            actor: userUid,
            approvalGranted: true,
            source: "console",
          });
          if (res.allowed && res.output) {
            const parsed = JSON.parse(res.output) as { skills?: AgentSkillSummary[] };
            return {
              device,
              skills: Array.isArray(parsed.skills) ? parsed.skills : [],
            };
          }
        } catch {
          // Device query failed or timed out
        }
        return { device, skills: [] };
      }),
    );

    const skillsMap = new Map<
      string,
      {
        name: string;
        description?: string;
        source?: string;
        installedDevices: Array<{
          deviceId: string;
          deviceName: string;
          installMethod?: string;
          hasScripts: boolean;
          updateAvailable?: boolean;
        }>;
      }
    >();

    for (const { device, skills } of deviceResults) {
      for (const skill of skills) {
        let entry = skillsMap.get(skill.name);
        if (!entry) {
          entry = {
            name: skill.name,
            ...(skill.description ? { description: skill.description } : {}),
            ...(skill.source ? { source: skill.source } : {}),
            installedDevices: [],
          };
          skillsMap.set(skill.name, entry);
        }
        entry.installedDevices.push({
          deviceId: device.id,
          deviceName: device.name,
          ...(skill.installMethod ? { installMethod: skill.installMethod } : {}),
          hasScripts: Boolean(skill.hasScripts),
          ...(skill.updateAvailable !== undefined ? { updateAvailable: skill.updateAvailable } : {}),
        });
      }
    }

    const aggregated = Array.from(skillsMap.values()).map((s) => ({
      ...s,
      totalInstalls: s.installedDevices.length,
    }));
    aggregated.sort((a, b) => b.totalInstalls - a.totalInstalls || a.name.localeCompare(b.name));

    return {
      skills: aggregated,
      totalUniqueSkills: aggregated.length,
      devicesQueried: deviceResults.length,
      onlineDevicesCount: onlineDevices.length,
    };
  }

  /**
   * Batch deploys (installs, updates, checks, or removes) a skill across 1 or more devices.
   */
  async batchSkillAction(
    userUid: string,
    actor: string,
    input: {
      operation: "install" | "update" | "remove" | "check";
      skillName: string;
      source?: string;
      sourceUrl?: string;
      description?: string;
      content?: string;
      files?: Record<string, string>;
      deviceIds: string[];
      overwrite?: boolean;
      useCli?: boolean;
    },
  ): Promise<MarketplaceDeviceSkillBatchResult> {
    const cleanSkillName =
      input.skillName.trim() || input.operation !== "check"
        ? validateSkillSlug(input.skillName)
        : "";
    const cleanSource = input.source?.trim()
      ? normalizeAndValidateSource(input.source)
      : undefined;
    const cleanSourceUrl = input.sourceUrl?.trim()
      ? validateHttpsSourceUrl(input.sourceUrl)
      : undefined;
    const allDevices = await this.store.listDevices(userUid);
    const targetMap = new Map(allDevices.map((d) => [d.id, d]));

    const results: MarketplaceDeviceSkillResult[] = await Promise.all(
      input.deviceIds.map(async (deviceId): Promise<MarketplaceDeviceSkillResult> => {
        const start = Date.now();
        const dev = targetMap.get(deviceId);
        if (!dev) {
          return {
            deviceId,
            deviceName: deviceId,
            ok: false,
            status: "failed",
            error: "device-not-found",
            durationMs: Date.now() - start,
          };
        }
        if (dev.status !== "online" || !dev.liveTunnelConnected) {
          return {
            deviceId,
            deviceName: dev.name,
            ok: false,
            status: "offline",
            error: "device-tunnel-offline",
            durationMs: Date.now() - start,
          };
        }

        let toolName = "skills.install";
        let risk: "read" | "write" | "destructive" = "write";
        if (input.operation === "remove") {
          toolName = "skills.uninstall";
          risk = "destructive";
        } else if (input.operation === "update") {
          toolName = "skills.update";
          risk = "write";
        } else if (input.operation === "check") {
          toolName = "skills.check";
          risk = "read";
        }

        try {
          const res = await this.store.dispatchMcpToolCall(userUid, {
            deviceId,
            toolName,
            toolGroup: "files",
            risk,
            actor,
            query: cleanSkillName,
            ...(cleanSourceUrl ? { url: cleanSourceUrl } : {}),
            content: JSON.stringify({
              name: cleanSkillName,
              ...(input.description ? { description: input.description } : {}),
              ...(input.content !== undefined ? { content: input.content } : {}),
              ...(input.files ? { files: input.files } : {}),
              ...(cleanSource ? { source: cleanSource } : {}),
              ...(cleanSourceUrl ? { sourceUrl: cleanSourceUrl } : {}),
              ...(input.overwrite !== undefined ? { overwrite: input.overwrite } : {}),
              ...(input.useCli !== undefined ? { useCli: input.useCli } : {}),
            }),
            approvalGranted: true,
            source: "console",
          });

          const durationMs = Date.now() - start;
          if (!res.allowed) {
            return {
              deviceId,
              deviceName: dev.name,
              ok: false,
              status: "failed",
              error: res.reason,
              durationMs,
            };
          }

          let parsedOutput: Record<string, unknown> = {};
          try {
            parsedOutput = JSON.parse(res.output ?? "{}");
          } catch {
            parsedOutput = { raw: res.output ?? "" };
          }

          const methodUsed =
            parsedOutput["methodUsed"] === "npx-skills" || parsedOutput["methodUsed"] === "native"
              ? (parsedOutput["methodUsed"] as "npx-skills" | "native")
              : undefined;

          const status: "succeeded" | "fallback-succeeded" =
            methodUsed === "native" && cleanSource ? "fallback-succeeded" : "succeeded";

          return {
            deviceId,
            deviceName: dev.name,
            ok: true,
            status,
            ...(methodUsed ? { methodUsed } : {}),
            output: parsedOutput,
            durationMs,
          };
        } catch (err) {
          return {
            deviceId,
            deviceName: dev.name,
            ok: false,
            status: "failed",
            error: err instanceof Error ? err.message : String(err),
            durationMs: Date.now() - start,
          };
        }
      }),
    );

    return {
      operation: input.operation,
      skillName: cleanSkillName,
      ...(cleanSource ? { source: cleanSource } : {}),
      results,
    };
  }

  /**
   * Returns curated official MCP servers, honoring published/unpublished DB catalog overrides.
   */
  getOfficialMcpServersPreview(): CuratedMcpServerPreview[] {
    let dbRows: Array<typeof marketplaceAppCatalog.$inferSelect> = [];
    try {
      dbRows = db
        .select()
        .from(marketplaceAppCatalog)
        .where(and(eq(marketplaceAppCatalog.visibility, "global"), isNull(marketplaceAppCatalog.ownerUid)))
        .all();
    } catch {
      return BUILTIN_OFFICIAL_MCP_SERVERS.map((entry) => ({ ...entry }));
    }

    const rowBySlug = new Map(dbRows.map((row) => [row.slug, row]));
    const result: CuratedMcpServerPreview[] = [];
    const seenSlugs = new Set<string>();

    for (const preset of BUILTIN_OFFICIAL_MCP_SERVERS) {
      const override = rowBySlug.get(preset.id);
      if (override) {
        seenSlugs.add(preset.id);
        if (!override.isPublished) {
          continue;
        }
        const localCfg = override.localConfigJson;
        result.push({
          id: override.slug,
          name: override.name || preset.name,
          vendor: override.publisher || preset.vendor,
          category: mapCategory(override.category || preset.category),
          description: override.description || preset.description,
          transport: mapTransport(override.recommendedTransport || preset.transport),
          icon: override.iconUrl || preset.icon,
          isOfficial: true,
          packageOrImage: localCfg?.packageSpec || override.sourceRepo || preset.packageOrImage,
          docUrl: override.docsUrl || preset.docUrl,
          recommendedEnv:
            Array.isArray(localCfg?.suggestedEnvKeys) && localCfg.suggestedEnvKeys.length > 0
              ? localCfg.suggestedEnvKeys
              : preset.recommendedEnv,
          capabilities:
            Array.isArray(override.capabilitiesJson) && override.capabilitiesJson.length > 0
              ? override.capabilitiesJson
              : preset.capabilities,
          status: "available-manual",
        });
      } else {
        seenSlugs.add(preset.id);
        result.push({ ...preset });
      }
    }

    for (const row of dbRows) {
      if (seenSlugs.has(row.slug)) continue;
      if (!row.isPublished || row.itemType !== "mcp-server") continue;
      const localCfg = row.localConfigJson;
      result.push({
        id: row.slug,
        name: row.name,
        vendor: row.publisher,
        category: mapCategory(row.category),
        description: row.description,
        transport: mapTransport(row.recommendedTransport),
        icon: row.iconUrl || "server",
        isOfficial: Boolean(row.featured),
        packageOrImage: localCfg?.packageSpec || row.sourceRepo || row.baseUrl || row.slug,
        docUrl: row.docsUrl || row.sourceRepo || "https://modelcontextprotocol.io",
        recommendedEnv: Array.isArray(localCfg?.suggestedEnvKeys) ? localCfg.suggestedEnvKeys : [],
        capabilities: Array.isArray(row.capabilitiesJson) ? row.capabilitiesJson : [],
        status: "available-manual",
      });
    }

    return result;
  }
}
