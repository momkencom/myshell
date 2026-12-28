import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import {
  appInstallations,
  auditEvents,
  db,
  devices,
  marketplaceAppCatalog,
  marketplaceAppToolDefinitions,
  users,
  type DbMarketplaceLocalConfig,
  type DbRisk,
} from "@myshell/database";
import { validateServiceEndpointUrl } from "../proxy-security.js";
import { BUILTIN_OFFICIAL_MCP_SERVERS } from "../marketplace/skills-marketplace.service.js";

export type MarketplaceItemType = "mcp-server" | "skill" | "agent" | "extension";
export type MarketplaceInstallMode = "remote-mcp" | "local-mcp" | "npx-skills" | "custom";
export type MarketplaceTransport =
  | "streamable-http"
  | "stdio"
  | "direct-http"
  | "sse"
  | "device-tunnel";
export type MarketplaceAuthType =
  | "none"
  | "bearer_token"
  | "api_key"
  | "oauth2"
  | "github_app"
  | "basic";
export type MarketplaceRiskLevel = "read" | "write" | "destructive" | "privileged";

const VALID_ITEM_TYPES = new Set<MarketplaceItemType>([
  "mcp-server",
  "skill",
  "agent",
  "extension",
]);
const VALID_INSTALL_MODES = new Set<MarketplaceInstallMode>([
  "remote-mcp",
  "local-mcp",
  "npx-skills",
  "custom",
]);
const VALID_TRANSPORTS = new Set<MarketplaceTransport>([
  "streamable-http",
  "stdio",
  "direct-http",
  "sse",
  "device-tunnel",
]);
const VALID_AUTH_TYPES = new Set<MarketplaceAuthType>([
  "none",
  "bearer_token",
  "api_key",
  "oauth2",
  "github_app",
  "basic",
]);
const VALID_HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const VALID_RISK_LEVELS = new Set<MarketplaceRiskLevel>([
  "read",
  "write",
  "destructive",
  "privileged",
]);
const ICON_TOKEN_PATTERN = /^[a-z0-9][a-z0-9-]{0,40}$/i;
const BUILTIN_SLUGS = new Set(BUILTIN_OFFICIAL_MCP_SERVERS.map((entry) => entry.id));

export interface AdminMarketplaceToolInput {
  id?: string;
  actionKey?: string | null;
  name: string;
  labelAr?: string | null;
  description: string;
  descriptionAr?: string | null;
  method?: string;
  path: string;
  parametersSchemaJson?: Record<string, unknown> | null;
  riskLevel?: MarketplaceRiskLevel;
}

export interface AdminMarketplaceToolView {
  id: string;
  appId: string;
  actionKey: string | null;
  name: string;
  labelAr: string | null;
  description: string;
  descriptionAr: string | null;
  method: string;
  path: string;
  parametersSchemaJson: Record<string, unknown> | null;
  riskLevel: MarketplaceRiskLevel;
}

export interface AdminMarketplaceCatalogItemView {
  id: string;
  ownerUid: string | null;
  ownerEmail: string | null;
  visibility: "global" | "private";
  slug: string;
  name: string;
  publisher: string;
  category: string;
  description: string;
  docsUrl: string | null;
  protocols: string[];
  authMethods: string[];
  capabilities: string[];
  featured: boolean;
  recommendedTransport: MarketplaceTransport;
  authType: MarketplaceAuthType;
  authHeaderName: string | null;
  baseUrl: string;
  isPublished: boolean;
  iconUrl: string | null;
  logoUrl: string | null;
  sourceRepo: string | null;
  plannedTriggers: string[];
  itemType: MarketplaceItemType;
  installMode: MarketplaceInstallMode;
  localConfig: DbMarketplaceLocalConfig | null;
  instructionsMarkdown: string | null;
  isBuiltinPreset: boolean;
  installationCount: number;
  tools: AdminMarketplaceToolView[];
  createdAt: string;
  updatedAt: string;
}

export interface AdminMarketplaceInstallationView {
  id: string;
  userUid: string;
  ownerEmail: string;
  appId: string;
  deviceId: string;
  deviceName: string;
  deviceStatus: string;
  installMode: string;
  enabled: boolean;
  status: string;
  exposeViaMcp: boolean;
  defaultRisk: string;
  endpointUrl: string | null;
  authMode: string;
  hasAuthSecrets: boolean;
  hasEnvSecrets: boolean;
  envKeysCount: number;
  discoveredToolCount: number;
  lastHealthAt: string | null;
  lastHealthMessage: string | null;
  lastError: string | null;
  installedAt: string;
  updatedAt: string;
}

export interface AdminMarketplaceTargetDeviceView {
  id: string;
  userUid: string;
  ownerEmail: string;
  name: string;
  hostname: string;
  platform: string;
  status: string;
  policyMode: string;
  liveTunnelConnected: boolean;
  agentVersion: string;
  lastHeartbeatAt: string;
}

export interface AdminMarketplaceUpsertInput {
  actorUid: string;
  visibility?: "global" | "private";
  ownerUid?: string | null;
  slug?: string;
  name: string;
  publisher?: string;
  category?: string;
  description: string;
  docsUrl?: string | null;
  protocols?: string[];
  authMethods?: string[];
  capabilities?: string[];
  featured?: boolean;
  recommendedTransport?: MarketplaceTransport;
  authType?: MarketplaceAuthType;
  authHeaderName?: string | null;
  baseUrl?: string;
  isPublished?: boolean;
  iconUrl?: string | null;
  logoUrl?: string | null;
  sourceRepo?: string | null;
  plannedTriggers?: string[];
  itemType?: MarketplaceItemType;
  installMode?: MarketplaceInstallMode;
  localConfig?: DbMarketplaceLocalConfig | null;
  instructionsMarkdown?: string | null;
  tools?: AdminMarketplaceToolInput[];
}

function normalizeMarketplaceSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
}

function sanitizeStringArray(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback;
  const cleaned = value
    .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
    .filter((entry) => entry.length > 0 && entry.length <= 120);
  return [...new Set(cleaned)].slice(0, 50);
}

export function validateMarketplaceHttpsUrl(
  raw: string | null | undefined,
  fieldName: string,
  options?: { allowEmpty?: boolean; allowIconToken?: boolean },
): string | null {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) {
    if (options?.allowEmpty) return null;
    throw new Error(`marketplace-url-required:${fieldName}`);
  }
  if (options?.allowIconToken && ICON_TOKEN_PATTERN.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`invalid-marketplace-url:${fieldName}`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`marketplace-url-must-be-https:${fieldName}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`marketplace-url-credentials-not-allowed:${fieldName}`);
  }
  const check = validateServiceEndpointUrl(parsed.toString(), "direct-http");
  if (!check.ok) {
    throw new Error(`marketplace-url-blocked:${fieldName}`);
  }
  return check.url.toString();
}

function validateMarketplaceBaseUrl(
  raw: string | undefined,
  installMode: MarketplaceInstallMode,
  transport: MarketplaceTransport,
): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  const allowsEmptyOrPackage =
    installMode === "local-mcp" ||
    installMode === "npx-skills" ||
    transport === "stdio" ||
    transport === "device-tunnel";

  if (!trimmed) {
    if (allowsEmptyOrPackage) return "";
    throw new Error("marketplace-url-required:base-url");
  }
  return validateMarketplaceHttpsUrl(trimmed, "base-url") ?? "";
}

function sanitizeLocalConfig(
  raw: DbMarketplaceLocalConfig | null | undefined,
): DbMarketplaceLocalConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const transport =
    raw.transport === "stdio-mcp" ||
    raw.transport === "http-mcp" ||
    raw.transport === "local-http" ||
    raw.transport === "dual-http-mcp"
      ? raw.transport
      : "stdio-mcp";

  const sourceUrl =
    typeof raw.sourceUrl === "string" && raw.sourceUrl.trim()
      ? (validateMarketplaceHttpsUrl(raw.sourceUrl, "local-source-url") ?? undefined)
      : undefined;

  const suggestedEnvKeys = sanitizeStringArray(raw.suggestedEnvKeys, [])
    .map((key) => key.toUpperCase().replace(/[^A-Z0-9_]/g, "_"))
    .filter(Boolean);

  const sanitized: DbMarketplaceLocalConfig = {
    transport,
    ...(raw.sourceType ? { sourceType: raw.sourceType } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(typeof raw.sourceRef === "string" && raw.sourceRef.trim()
      ? { sourceRef: raw.sourceRef.trim().slice(0, 120) }
      : {}),
    ...(typeof raw.packageSpec === "string" && raw.packageSpec.trim()
      ? { packageSpec: raw.packageSpec.trim().slice(0, 200) }
      : {}),
    ...(typeof raw.command === "string" && raw.command.trim()
      ? { command: raw.command.trim().slice(0, 120) }
      : {}),
    ...(Array.isArray(raw.args)
      ? {
          args: raw.args
            .filter((item): item is string => typeof item === "string")
            .map((item) => item.trim())
            .filter(Boolean)
            .slice(0, 32),
        }
      : {}),
    ...(suggestedEnvKeys.length > 0 ? { suggestedEnvKeys } : {}),
    ...(raw.defaultRisk && VALID_RISK_LEVELS.has(raw.defaultRisk as MarketplaceRiskLevel)
      ? { defaultRisk: raw.defaultRisk }
      : {}),
    ...(raw.defaultAuthMode ? { defaultAuthMode: raw.defaultAuthMode } : {}),
  };
  return sanitized;
}

function recordMarketplaceAdminAudit(input: {
  actorUid: string;
  action: string;
  risk: DbRisk;
  reason: string;
}) {
  try {
    const actorExists = db
      .select({ uid: users.uid })
      .from(users)
      .where(eq(users.uid, input.actorUid))
      .limit(1)
      .get();
    if (!actorExists) return;
    db.insert(auditEvents)
      .values({
        id: `aud-${randomUUID().slice(0, 12)}`,
        userUid: input.actorUid,
        timestamp: new Date().toISOString(),
        deviceId: "platform",
        deviceName: "marketplace-control-plane",
        toolGroup: "admin",
        action: input.action,
        risk: input.risk,
        decision: "permitted",
        reason: input.reason,
        actor: `admin:${input.actorUid}`,
        lifecycleState: "completed",
      })
      .run();
  } catch {
    // Audit logging must not block marketplace operations when DB is unseeded
  }
}

function sanitizeToolInput(tool: AdminMarketplaceToolInput): {
  id: string;
  actionKey: string | null;
  name: string;
  labelAr: string | null;
  description: string;
  descriptionAr: string | null;
  method: string;
  path: string;
  parametersSchemaJson: Record<string, unknown> | null;
  riskLevel: MarketplaceRiskLevel;
} {
  const name = tool.name?.trim();
  const description = tool.description?.trim();
  const path = tool.path?.trim();
  if (!name || !description || !path) {
    throw new Error("invalid-marketplace-tool-fields");
  }
  const method = (tool.method ?? "POST").trim().toUpperCase();
  const normalizedMethod = VALID_HTTP_METHODS.has(method) ? method : "POST";
  const riskLevel =
    tool.riskLevel && VALID_RISK_LEVELS.has(tool.riskLevel) ? tool.riskLevel : "read";

  return {
    id: tool.id?.trim() || `mtool-${randomUUID().slice(0, 12)}`,
    actionKey: tool.actionKey?.trim() || null,
    name: name.slice(0, 120),
    labelAr: tool.labelAr?.trim().slice(0, 120) || null,
    description: description.slice(0, 600),
    descriptionAr: tool.descriptionAr?.trim().slice(0, 600) || null,
    method: normalizedMethod,
    path: path.slice(0, 250),
    parametersSchemaJson:
      tool.parametersSchemaJson && typeof tool.parametersSchemaJson === "object"
        ? tool.parametersSchemaJson
        : null,
    riskLevel,
  };
}

function mapCatalogRowToView(
  row: typeof marketplaceAppCatalog.$inferSelect,
  tools: AdminMarketplaceToolView[],
  installationCount: number,
  ownerEmail: string | null,
): AdminMarketplaceCatalogItemView {
  return {
    id: row.id,
    ownerUid: row.ownerUid ?? null,
    ownerEmail,
    visibility: row.visibility === "private" ? "private" : "global",
    slug: row.slug,
    name: row.name,
    publisher: row.publisher,
    category: row.category,
    description: row.description,
    docsUrl: row.docsUrl ?? null,
    protocols: Array.isArray(row.protocolsJson) ? row.protocolsJson : [],
    authMethods: Array.isArray(row.authMethodsJson) ? row.authMethodsJson : [],
    capabilities: Array.isArray(row.capabilitiesJson) ? row.capabilitiesJson : [],
    featured: Boolean(row.featured),
    recommendedTransport: VALID_TRANSPORTS.has(row.recommendedTransport as MarketplaceTransport)
      ? (row.recommendedTransport as MarketplaceTransport)
      : "direct-http",
    authType: VALID_AUTH_TYPES.has(row.authType as MarketplaceAuthType)
      ? (row.authType as MarketplaceAuthType)
      : "bearer_token",
    authHeaderName: row.authHeaderName ?? null,
    baseUrl: row.baseUrl,
    isPublished: Boolean(row.isPublished),
    iconUrl: row.iconUrl ?? null,
    logoUrl: row.logoUrl ?? null,
    sourceRepo: row.sourceRepo ?? null,
    plannedTriggers: Array.isArray(row.plannedTriggersJson) ? row.plannedTriggersJson : [],
    itemType: VALID_ITEM_TYPES.has(row.itemType as MarketplaceItemType)
      ? (row.itemType as MarketplaceItemType)
      : "mcp-server",
    installMode: VALID_INSTALL_MODES.has(row.installMode as MarketplaceInstallMode)
      ? (row.installMode as MarketplaceInstallMode)
      : "remote-mcp",
    localConfig: row.localConfigJson ?? null,
    instructionsMarkdown: row.instructionsMarkdown ?? null,
    isBuiltinPreset: row.visibility === "global" && BUILTIN_SLUGS.has(row.slug),
    installationCount,
    tools,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listAdminMarketplaceCatalog(): AdminMarketplaceCatalogItemView[] {
  const [catalogRows, toolRows, installRows, userRows] = [
    db
      .select()
      .from(marketplaceAppCatalog)
      .orderBy(desc(marketplaceAppCatalog.featured), desc(marketplaceAppCatalog.updatedAt))
      .all(),
    db
      .select()
      .from(marketplaceAppToolDefinitions)
      .orderBy(asc(marketplaceAppToolDefinitions.name))
      .all(),
    db.select({ appId: appInstallations.appId }).from(appInstallations).all(),
    db.select({ uid: users.uid, email: users.email }).from(users).all(),
  ];

  const userEmailMap = new Map(userRows.map((u) => [u.uid, u.email]));
  const toolsByAppId = new Map<string, AdminMarketplaceToolView[]>();
  for (const tool of toolRows) {
    const list = toolsByAppId.get(tool.appId) ?? [];
    list.push({
      id: tool.id,
      appId: tool.appId,
      actionKey: tool.actionKey ?? null,
      name: tool.name,
      labelAr: tool.labelAr ?? null,
      description: tool.description,
      descriptionAr: tool.descriptionAr ?? null,
      method: tool.method,
      path: tool.path,
      parametersSchemaJson: tool.parametersSchemaJson ?? null,
      riskLevel: VALID_RISK_LEVELS.has(tool.riskLevel as MarketplaceRiskLevel)
        ? (tool.riskLevel as MarketplaceRiskLevel)
        : "read",
    });
    toolsByAppId.set(tool.appId, list);
  }

  const installCountsByKey = new Map<string, number>();
  for (const inst of installRows) {
    installCountsByKey.set(inst.appId, (installCountsByKey.get(inst.appId) ?? 0) + 1);
  }

  return catalogRows.map((row) => {
    const count =
      (installCountsByKey.get(row.id) ?? 0) +
      (row.slug !== row.id ? (installCountsByKey.get(row.slug) ?? 0) : 0);
    return mapCatalogRowToView(
      row,
      toolsByAppId.get(row.id) ?? [],
      count,
      row.ownerUid ? (userEmailMap.get(row.ownerUid) ?? row.ownerUid) : null,
    );
  });
}

export function getAdminMarketplaceItemById(id: string): AdminMarketplaceCatalogItemView | null {
  const row = db
    .select()
    .from(marketplaceAppCatalog)
    .where(eq(marketplaceAppCatalog.id, id))
    .limit(1)
    .get();
  if (!row) return null;

  const tools = db
    .select()
    .from(marketplaceAppToolDefinitions)
    .where(eq(marketplaceAppToolDefinitions.appId, row.id))
    .orderBy(asc(marketplaceAppToolDefinitions.name))
    .all()
    .map((tool) => ({
      id: tool.id,
      appId: tool.appId,
      actionKey: tool.actionKey ?? null,
      name: tool.name,
      labelAr: tool.labelAr ?? null,
      description: tool.description,
      descriptionAr: tool.descriptionAr ?? null,
      method: tool.method,
      path: tool.path,
      parametersSchemaJson: tool.parametersSchemaJson ?? null,
      riskLevel: VALID_RISK_LEVELS.has(tool.riskLevel as MarketplaceRiskLevel)
        ? (tool.riskLevel as MarketplaceRiskLevel)
        : "read",
    }));

  const installRows = db
    .select({ appId: appInstallations.appId })
    .from(appInstallations)
    .all()
    .filter((inst) => inst.appId === row.id || inst.appId === row.slug);

  const owner = row.ownerUid
    ? db.select({ email: users.email }).from(users).where(eq(users.uid, row.ownerUid)).limit(1).get()
    : undefined;

  return mapCatalogRowToView(row, tools, installRows.length, owner?.email ?? row.ownerUid ?? null);
}

export function createAdminMarketplaceItem(
  input: AdminMarketplaceUpsertInput,
): AdminMarketplaceCatalogItemView {
  const slug = normalizeMarketplaceSlug(input.slug || input.name);
  if (slug.length < 2) {
    throw new Error("invalid-marketplace-slug");
  }
  const name = input.name?.trim();
  const description = input.description?.trim();
  if (!name) throw new Error("marketplace-name-required");
  if (!description) throw new Error("marketplace-description-required");

  const visibility = input.visibility === "private" ? "private" : "global";
  let ownerUid: string | null = null;
  if (visibility === "private") {
    const candidateUid = input.ownerUid?.trim();
    if (!candidateUid) throw new Error("marketplace-owner-required-for-private");
    const owner = db.select({ uid: users.uid }).from(users).where(eq(users.uid, candidateUid)).limit(1).get();
    if (!owner) throw new Error("marketplace-owner-not-found");
    ownerUid = owner.uid;
  }

  const existing = db
    .select({ id: marketplaceAppCatalog.id })
    .from(marketplaceAppCatalog)
    .where(
      ownerUid
        ? and(eq(marketplaceAppCatalog.ownerUid, ownerUid), eq(marketplaceAppCatalog.slug, slug))
        : and(isNull(marketplaceAppCatalog.ownerUid), eq(marketplaceAppCatalog.slug, slug)),
    )
    .limit(1)
    .get();
  if (existing) {
    throw new Error("marketplace-slug-already-exists");
  }

  const itemType =
    input.itemType && VALID_ITEM_TYPES.has(input.itemType) ? input.itemType : "mcp-server";
  const installMode =
    input.installMode && VALID_INSTALL_MODES.has(input.installMode)
      ? input.installMode
      : "remote-mcp";
  const recommendedTransport =
    input.recommendedTransport && VALID_TRANSPORTS.has(input.recommendedTransport)
      ? input.recommendedTransport
      : installMode === "local-mcp"
        ? "stdio"
        : "streamable-http";
  const authType =
    input.authType && VALID_AUTH_TYPES.has(input.authType) ? input.authType : "bearer_token";

  const baseUrl = validateMarketplaceBaseUrl(input.baseUrl, installMode, recommendedTransport);
  const docsUrl = validateMarketplaceHttpsUrl(input.docsUrl, "docs-url", { allowEmpty: true });
  const iconUrl = validateMarketplaceHttpsUrl(input.iconUrl, "icon-url", {
    allowEmpty: true,
    allowIconToken: true,
  });
  const logoUrl = validateMarketplaceHttpsUrl(input.logoUrl, "logo-url", { allowEmpty: true });
  const sourceRepo = validateMarketplaceHttpsUrl(input.sourceRepo, "source-repo", {
    allowEmpty: true,
  });
  const localConfig = sanitizeLocalConfig(input.localConfig);

  const sanitizedTools = Array.isArray(input.tools) ? input.tools.map(sanitizeToolInput) : [];
  const nowIso = new Date().toISOString();
  const id = `mkt-${slug}-${randomUUID().slice(0, 6)}`;

  db.transaction((tx) => {
    tx.insert(marketplaceAppCatalog)
      .values({
        id,
        ownerUid,
        visibility,
        slug,
        name: name.slice(0, 120),
        publisher: (input.publisher?.trim() || "MyShell").slice(0, 100),
        category: (input.category?.trim() || "developer").slice(0, 60),
        description: description.slice(0, 2000),
        docsUrl,
        protocolsJson: sanitizeStringArray(input.protocols, ["mcp", "rest"]),
        authMethodsJson: sanitizeStringArray(input.authMethods, [authType.replace("_", "-")]),
        capabilitiesJson: sanitizeStringArray(input.capabilities, ["http.request"]),
        featured: Boolean(input.featured),
        recommendedTransport,
        authType,
        authHeaderName: input.authHeaderName?.trim().slice(0, 80) || null,
        baseUrl,
        isPublished: input.isPublished !== undefined ? Boolean(input.isPublished) : true,
        iconUrl,
        logoUrl,
        sourceRepo,
        plannedTriggersJson: sanitizeStringArray(input.plannedTriggers, []),
        itemType,
        installMode,
        localConfigJson: localConfig,
        instructionsMarkdown: input.instructionsMarkdown?.trim() || null,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    for (const tool of sanitizedTools) {
      tx.insert(marketplaceAppToolDefinitions)
        .values({
          id: tool.id,
          appId: id,
          actionKey: tool.actionKey,
          name: tool.name,
          labelAr: tool.labelAr,
          description: tool.description,
          descriptionAr: tool.descriptionAr,
          method: tool.method,
          path: tool.path,
          parametersSchemaJson: tool.parametersSchemaJson,
          riskLevel: tool.riskLevel,
        })
        .run();
    }
  });

  recordMarketplaceAdminAudit({
    actorUid: input.actorUid,
    action: "marketplace.catalog_create",
    risk: "write",
    reason: `slug=${slug};visibility=${visibility};itemType=${itemType}`,
  });

  return getAdminMarketplaceItemById(id)!;
}

export function updateAdminMarketplaceItem(
  id: string,
  input: Partial<AdminMarketplaceUpsertInput> & { actorUid: string },
): AdminMarketplaceCatalogItemView | null {
  const existing = db
    .select()
    .from(marketplaceAppCatalog)
    .where(eq(marketplaceAppCatalog.id, id))
    .limit(1)
    .get();
  if (!existing) return null;

  const slug = input.slug !== undefined ? normalizeMarketplaceSlug(input.slug) : existing.slug;
  if (slug.length < 2) {
    throw new Error("invalid-marketplace-slug");
  }
  const name = input.name !== undefined ? input.name.trim() : existing.name;
  const description =
    input.description !== undefined ? input.description.trim() : existing.description;
  if (!name) throw new Error("marketplace-name-required");
  if (!description) throw new Error("marketplace-description-required");

  const visibility =
    input.visibility === "private"
      ? "private"
      : input.visibility === "global"
        ? "global"
        : existing.visibility === "private"
          ? "private"
          : "global";

  let ownerUid: string | null = existing.ownerUid ?? null;
  if (visibility === "global") {
    ownerUid = null;
  } else if (input.ownerUid !== undefined) {
    const candidateUid = input.ownerUid?.trim();
    if (!candidateUid) throw new Error("marketplace-owner-required-for-private");
    const owner = db.select({ uid: users.uid }).from(users).where(eq(users.uid, candidateUid)).limit(1).get();
    if (!owner) throw new Error("marketplace-owner-not-found");
    ownerUid = owner.uid;
  } else if (!ownerUid) {
    throw new Error("marketplace-owner-required-for-private");
  }

  const conflict = db
    .select({ id: marketplaceAppCatalog.id })
    .from(marketplaceAppCatalog)
    .where(
      ownerUid
        ? and(eq(marketplaceAppCatalog.ownerUid, ownerUid), eq(marketplaceAppCatalog.slug, slug))
        : and(isNull(marketplaceAppCatalog.ownerUid), eq(marketplaceAppCatalog.slug, slug)),
    )
    .limit(1)
    .get();
  if (conflict && conflict.id !== existing.id) {
    throw new Error("marketplace-slug-already-exists");
  }

  const itemType =
    input.itemType && VALID_ITEM_TYPES.has(input.itemType)
      ? input.itemType
      : (existing.itemType as MarketplaceItemType);
  const installMode =
    input.installMode && VALID_INSTALL_MODES.has(input.installMode)
      ? input.installMode
      : (existing.installMode as MarketplaceInstallMode);
  const recommendedTransport =
    input.recommendedTransport && VALID_TRANSPORTS.has(input.recommendedTransport)
      ? input.recommendedTransport
      : (existing.recommendedTransport as MarketplaceTransport);
  const authType =
    input.authType && VALID_AUTH_TYPES.has(input.authType)
      ? input.authType
      : (existing.authType as MarketplaceAuthType);

  const baseUrl =
    input.baseUrl !== undefined
      ? validateMarketplaceBaseUrl(input.baseUrl, installMode, recommendedTransport)
      : existing.baseUrl;
  const docsUrl =
    input.docsUrl !== undefined
      ? validateMarketplaceHttpsUrl(input.docsUrl, "docs-url", { allowEmpty: true })
      : existing.docsUrl;
  const iconUrl =
    input.iconUrl !== undefined
      ? validateMarketplaceHttpsUrl(input.iconUrl, "icon-url", {
          allowEmpty: true,
          allowIconToken: true,
        })
      : existing.iconUrl;
  const logoUrl =
    input.logoUrl !== undefined
      ? validateMarketplaceHttpsUrl(input.logoUrl, "logo-url", { allowEmpty: true })
      : existing.logoUrl;
  const sourceRepo =
    input.sourceRepo !== undefined
      ? validateMarketplaceHttpsUrl(input.sourceRepo, "source-repo", { allowEmpty: true })
      : existing.sourceRepo;
  const localConfig =
    input.localConfig !== undefined
      ? sanitizeLocalConfig(input.localConfig)
      : existing.localConfigJson;

  const sanitizedTools = Array.isArray(input.tools) ? input.tools.map(sanitizeToolInput) : null;
  const nowIso = new Date().toISOString();

  db.transaction((tx) => {
    tx.update(marketplaceAppCatalog)
      .set({
        ownerUid,
        visibility,
        slug,
        name: name.slice(0, 120),
        publisher:
          input.publisher !== undefined
            ? (input.publisher.trim() || "MyShell").slice(0, 100)
            : existing.publisher,
        category:
          input.category !== undefined
            ? (input.category.trim() || "developer").slice(0, 60)
            : existing.category,
        description: description.slice(0, 2000),
        docsUrl,
        protocolsJson:
          input.protocols !== undefined
            ? sanitizeStringArray(input.protocols, existing.protocolsJson)
            : existing.protocolsJson,
        authMethodsJson:
          input.authMethods !== undefined
            ? sanitizeStringArray(input.authMethods, existing.authMethodsJson)
            : existing.authMethodsJson,
        capabilitiesJson:
          input.capabilities !== undefined
            ? sanitizeStringArray(input.capabilities, existing.capabilitiesJson)
            : existing.capabilitiesJson,
        featured: input.featured !== undefined ? Boolean(input.featured) : existing.featured,
        recommendedTransport,
        authType,
        authHeaderName:
          input.authHeaderName !== undefined
            ? input.authHeaderName?.trim().slice(0, 80) || null
            : existing.authHeaderName,
        baseUrl,
        isPublished:
          input.isPublished !== undefined ? Boolean(input.isPublished) : existing.isPublished,
        iconUrl,
        logoUrl,
        sourceRepo,
        plannedTriggersJson:
          input.plannedTriggers !== undefined
            ? sanitizeStringArray(input.plannedTriggers, [])
            : existing.plannedTriggersJson,
        itemType,
        installMode,
        localConfigJson: localConfig,
        instructionsMarkdown:
          input.instructionsMarkdown !== undefined
            ? input.instructionsMarkdown?.trim() || null
            : existing.instructionsMarkdown,
        updatedAt: nowIso,
      })
      .where(eq(marketplaceAppCatalog.id, id))
      .run();

    if (sanitizedTools !== null) {
      tx.delete(marketplaceAppToolDefinitions)
        .where(eq(marketplaceAppToolDefinitions.appId, id))
        .run();
      for (const tool of sanitizedTools) {
        tx.insert(marketplaceAppToolDefinitions)
          .values({
            id: tool.id,
            appId: id,
            actionKey: tool.actionKey,
            name: tool.name,
            labelAr: tool.labelAr,
            description: tool.description,
            descriptionAr: tool.descriptionAr,
            method: tool.method,
            path: tool.path,
            parametersSchemaJson: tool.parametersSchemaJson,
            riskLevel: tool.riskLevel,
          })
          .run();
      }
    }
  });

  recordMarketplaceAdminAudit({
    actorUid: input.actorUid,
    action: "marketplace.catalog_update",
    risk: "write",
    reason: `id=${id};slug=${slug}`,
  });

  return getAdminMarketplaceItemById(id);
}

export function updateAdminMarketplaceItemStatus(
  id: string,
  input: { actorUid: string; isPublished?: boolean; featured?: boolean },
): AdminMarketplaceCatalogItemView | null {
  const existing = db
    .select()
    .from(marketplaceAppCatalog)
    .where(eq(marketplaceAppCatalog.id, id))
    .limit(1)
    .get();
  if (!existing) return null;

  const isPublished =
    typeof input.isPublished === "boolean" ? input.isPublished : Boolean(existing.isPublished);
  const featured =
    typeof input.featured === "boolean" ? input.featured : Boolean(existing.featured);

  db.update(marketplaceAppCatalog)
    .set({
      isPublished,
      featured,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(marketplaceAppCatalog.id, id))
    .run();

  recordMarketplaceAdminAudit({
    actorUid: input.actorUid,
    action: "marketplace.catalog_status",
    risk: "write",
    reason: `slug=${existing.slug};published=${isPublished};featured=${featured}`,
  });

  return getAdminMarketplaceItemById(id);
}

export function deleteAdminMarketplaceItem(id: string, actorUid: string): boolean {
  const existing = db
    .select({ id: marketplaceAppCatalog.id, slug: marketplaceAppCatalog.slug })
    .from(marketplaceAppCatalog)
    .where(eq(marketplaceAppCatalog.id, id))
    .limit(1)
    .get();
  if (!existing) return false;

  db.delete(marketplaceAppCatalog).where(eq(marketplaceAppCatalog.id, id)).run();

  recordMarketplaceAdminAudit({
    actorUid,
    action: "marketplace.catalog_delete",
    risk: "destructive",
    reason: `id=${existing.id};slug=${existing.slug}`,
  });

  return true;
}

export function addAdminMarketplaceTool(
  appId: string,
  actorUid: string,
  toolInput: AdminMarketplaceToolInput,
): AdminMarketplaceToolView | null {
  const parent = db
    .select({ id: marketplaceAppCatalog.id, slug: marketplaceAppCatalog.slug })
    .from(marketplaceAppCatalog)
    .where(eq(marketplaceAppCatalog.id, appId))
    .limit(1)
    .get();
  if (!parent) return null;

  const tool = sanitizeToolInput(toolInput);
  db.insert(marketplaceAppToolDefinitions)
    .values({
      id: tool.id,
      appId: parent.id,
      actionKey: tool.actionKey,
      name: tool.name,
      labelAr: tool.labelAr,
      description: tool.description,
      descriptionAr: tool.descriptionAr,
      method: tool.method,
      path: tool.path,
      parametersSchemaJson: tool.parametersSchemaJson,
      riskLevel: tool.riskLevel,
    })
    .run();

  db.update(marketplaceAppCatalog)
    .set({ updatedAt: new Date().toISOString() })
    .where(eq(marketplaceAppCatalog.id, parent.id))
    .run();

  recordMarketplaceAdminAudit({
    actorUid,
    action: "marketplace.tool_create",
    risk: "write",
    reason: `appSlug=${parent.slug};tool=${tool.name}`,
  });

  return { ...tool, appId: parent.id };
}

export function deleteAdminMarketplaceTool(toolId: string, actorUid: string): boolean {
  const existing = db
    .select()
    .from(marketplaceAppToolDefinitions)
    .where(eq(marketplaceAppToolDefinitions.id, toolId))
    .limit(1)
    .get();
  if (!existing) return false;

  db.delete(marketplaceAppToolDefinitions)
    .where(eq(marketplaceAppToolDefinitions.id, toolId))
    .run();

  recordMarketplaceAdminAudit({
    actorUid,
    action: "marketplace.tool_delete",
    risk: "write",
    reason: `appId=${existing.appId};tool=${existing.name}`,
  });

  return true;
}

export function seedBuiltinOfficialMcpServers(actorUid: string) {
  const existingRows = db
    .select({ slug: marketplaceAppCatalog.slug })
    .from(marketplaceAppCatalog)
    .where(and(eq(marketplaceAppCatalog.visibility, "global"), isNull(marketplaceAppCatalog.ownerUid)))
    .all();
  const existingSlugs = new Set(existingRows.map((r) => r.slug));

  const createdSlugs: string[] = [];
  const skippedSlugs: string[] = [];
  const nowIso = new Date().toISOString();

  for (const preset of BUILTIN_OFFICIAL_MCP_SERVERS) {
    if (existingSlugs.has(preset.id)) {
      skippedSlugs.push(preset.id);
      continue;
    }

    const installMode: MarketplaceInstallMode =
      preset.transport === "stdio" ? "local-mcp" : "remote-mcp";
    const id = `mkt-${preset.id}`;

    db.transaction((tx) => {
      tx.insert(marketplaceAppCatalog)
        .values({
          id,
          ownerUid: null,
          visibility: "global",
          slug: preset.id,
          name: preset.name,
          publisher: preset.vendor,
          category: preset.category,
          description: preset.description,
          docsUrl: preset.docUrl,
          protocolsJson: ["mcp", preset.transport],
          authMethodsJson:
            preset.recommendedEnv.length > 0 ? ["api-key", "bearer-token"] : ["none"],
          capabilitiesJson: preset.capabilities,
          featured: true,
          recommendedTransport: preset.transport,
          authType: preset.recommendedEnv.length > 0 ? "api_key" : "none",
          baseUrl: "",
          isPublished: preset.status !== "roadmap-phase-2",
          iconUrl: preset.icon,
          sourceRepo: preset.docUrl,
          itemType: "mcp-server",
          installMode,
          localConfigJson: {
            sourceType: "package",
            packageSpec: preset.packageOrImage,
            transport: preset.transport === "stdio" ? "stdio-mcp" : "http-mcp",
            suggestedEnvKeys: preset.recommendedEnv,
          },
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      for (const cap of preset.capabilities) {
        tx.insert(marketplaceAppToolDefinitions)
          .values({
            id: `mtool-${preset.id}-${cap}`.slice(0, 64),
            appId: id,
            actionKey: cap,
            name: cap,
            description: `${preset.name}: ${cap}`,
            method: "POST",
            path: `/mcp/tools/${cap}`,
            riskLevel: cap.includes("write") || cap.includes("create") || cap.includes("post") ? "write" : "read",
          })
          .run();
      }
    });

    createdSlugs.push(preset.id);
  }

  recordMarketplaceAdminAudit({
    actorUid,
    action: "marketplace.official_mcp_seed",
    risk: "write",
    reason: `created=${createdSlugs.length};existing=${skippedSlugs.length}`,
  });

  return {
    created: createdSlugs.length,
    existing: skippedSlugs.length,
    total: BUILTIN_OFFICIAL_MCP_SERVERS.length,
    createdSlugs,
  };
}

function parseJsonCountSafe(raw: string | null | undefined): number {
  if (!raw) return 0;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return parsed.length;
    if (parsed && typeof parsed === "object") return Object.keys(parsed).length;
    return 0;
  } catch {
    return 0;
  }
}

export function listAdminMarketplaceInstallations(): AdminMarketplaceInstallationView[] {
  const [installRows, userRows, deviceRows] = [
    db
      .select()
      .from(appInstallations)
      .orderBy(desc(appInstallations.updatedAt))
      .all(),
    db.select({ uid: users.uid, email: users.email }).from(users).all(),
    db
      .select({ id: devices.id, name: devices.name, status: devices.status })
      .from(devices)
      .all(),
  ];

  const userEmailMap = new Map(userRows.map((u) => [u.uid, u.email]));
  const deviceMap = new Map(deviceRows.map((d) => [d.id, d]));

  // Redact authSecretsJson, envSecretsJson, authConfigJson, and envConfigJson strictly.
  return installRows.map((row) => {
    const dev = deviceMap.get(row.deviceId);
    const discoveredCount = Array.isArray(row.discoveredToolsJson)
      ? row.discoveredToolsJson.length
      : 0;
    return {
      id: row.id,
      userUid: row.userUid,
      ownerEmail: userEmailMap.get(row.userUid) ?? row.userUid,
      appId: row.appId,
      deviceId: row.deviceId,
      deviceName: dev?.name ?? row.deviceId,
      deviceStatus: dev?.status ?? "unknown",
      installMode: row.installMode,
      enabled: Boolean(row.enabled),
      status: row.status,
      exposeViaMcp: Boolean(row.exposeViaMcp),
      defaultRisk: row.defaultRisk,
      endpointUrl: row.endpointUrl ?? null,
      authMode: row.authMode,
      hasAuthSecrets: Boolean(row.authSecretsJson && row.authSecretsJson !== "{}"),
      hasEnvSecrets: Boolean(row.envSecretsJson && row.envSecretsJson !== "{}"),
      envKeysCount: parseJsonCountSafe(row.envConfigJson),
      discoveredToolCount: discoveredCount,
      lastHealthAt: row.lastHealthAt ?? null,
      lastHealthMessage: row.lastHealthMessage ?? null,
      lastError: row.lastError ?? null,
      installedAt: row.installedAt,
      updatedAt: row.updatedAt,
    };
  });
}

export function updateAdminMarketplaceInstallation(
  id: string,
  input: {
    actorUid: string;
    enabled?: boolean;
    exposeViaMcp?: boolean;
    defaultRisk?: MarketplaceRiskLevel;
    status?: "installed" | "disabled" | "error" | "pending";
  },
): AdminMarketplaceInstallationView | null {
  const existing = db
    .select()
    .from(appInstallations)
    .where(eq(appInstallations.id, id))
    .limit(1)
    .get();
  if (!existing) return null;

  const enabled = typeof input.enabled === "boolean" ? input.enabled : Boolean(existing.enabled);
  const exposeViaMcp =
    typeof input.exposeViaMcp === "boolean"
      ? input.exposeViaMcp
      : Boolean(existing.exposeViaMcp);
  const defaultRisk =
    input.defaultRisk && VALID_RISK_LEVELS.has(input.defaultRisk)
      ? input.defaultRisk
      : existing.defaultRisk;
  const status = input.status ?? (enabled ? existing.status : "disabled");

  db.update(appInstallations)
    .set({
      enabled,
      exposeViaMcp,
      defaultRisk,
      status,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(appInstallations.id, id))
    .run();

  recordMarketplaceAdminAudit({
    actorUid: input.actorUid,
    action: "marketplace.installation_update",
    risk: "privileged",
    reason: `id=${id};appId=${existing.appId};enabled=${enabled};exposeViaMcp=${exposeViaMcp}`,
  });

  return listAdminMarketplaceInstallations().find((row) => row.id === id) ?? null;
}

export function deleteAdminMarketplaceInstallation(id: string, actorUid: string): boolean {
  const existing = db
    .select({ id: appInstallations.id, appId: appInstallations.appId, userUid: appInstallations.userUid })
    .from(appInstallations)
    .where(eq(appInstallations.id, id))
    .limit(1)
    .get();
  if (!existing) return false;

  db.delete(appInstallations).where(eq(appInstallations.id, id)).run();

  recordMarketplaceAdminAudit({
    actorUid,
    action: "marketplace.installation_delete",
    risk: "destructive",
    reason: `id=${existing.id};appId=${existing.appId};userUid=${existing.userUid}`,
  });

  return true;
}

export function listAdminMarketplaceTargetDevices(
  liveDeviceIds: Set<string>,
): AdminMarketplaceTargetDeviceView[] {
  const [deviceRows, userRows] = [
    db.select().from(devices).orderBy(desc(devices.lastHeartbeatAt)).all(),
    db.select({ uid: users.uid, email: users.email }).from(users).all(),
  ];
  const emailMap = new Map(userRows.map((u) => [u.uid, u.email]));

  return deviceRows
    .map((dev) => ({
      id: dev.id,
      userUid: dev.userUid,
      ownerEmail: emailMap.get(dev.userUid) ?? dev.userUid,
      name: dev.name,
      hostname: dev.hostname,
      platform: dev.platform,
      status: dev.status,
      policyMode: dev.policyMode,
      liveTunnelConnected: liveDeviceIds.has(dev.id),
      agentVersion: dev.agentVersion,
      lastHeartbeatAt: dev.lastHeartbeatAt,
    }))
    .sort((a, b) => {
      const aLive = a.status === "online" && a.liveTunnelConnected ? 1 : 0;
      const bLive = b.status === "online" && b.liveTunnelConnected ? 1 : 0;
      return bLive - aLive || a.name.localeCompare(b.name);
    });
}

export function groupTargetDevicesByOwner(deviceIds: string[]): {
  byOwner: Map<string, string[]>;
  missingIds: string[];
} {
  const uniqueIds = [...new Set(deviceIds.map((id) => id.trim()).filter(Boolean))];
  const allRows = db
    .select({ id: devices.id, userUid: devices.userUid })
    .from(devices)
    .all();
  const ownerById = new Map(allRows.map((row) => [row.id, row.userUid]));
  const byOwner = new Map<string, string[]>();
  const missingIds: string[] = [];

  for (const id of uniqueIds) {
    const ownerUid = ownerById.get(id);
    if (!ownerUid) {
      missingIds.push(id);
      continue;
    }
    const list = byOwner.get(ownerUid) ?? [];
    list.push(id);
    byOwner.set(ownerUid, list);
  }

  return { byOwner, missingIds };
}

export function recordMarketplaceSkillTestAudit(input: {
  actorUid: string;
  operation: string;
  skillName: string;
  deviceCount: number;
  successCount: number;
}) {
  recordMarketplaceAdminAudit({
    actorUid: input.actorUid,
    action: "marketplace.skill_test_deploy",
    risk: input.operation === "remove" ? "destructive" : input.operation === "check" ? "read" : "write",
    reason: `op=${input.operation};skill=${input.skillName || "(check)"};devices=${input.deviceCount};ok=${input.successCount}`,
  });
}
