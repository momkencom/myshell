import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import type { AppActionDefinition, AppAuthMethod, AppManifestRecord } from "@myshell/contracts";
import {
  db,
  marketplaceAppCatalog,
  marketplaceAppToolDefinitions,
  sqliteDatabase,
} from "@myshell/database";
import { APP_MARKETPLACE } from "./apps-marketplace.catalog.js";
import { APP_ACTIONS } from "./app-actions.js";
import { UNIFIED_MARKETPLACE_SEED_ITEMS, type UnifiedCatalogSeedItem } from "./unified-marketplace-seed.js";

const OFFICIAL_SEED_KEY = "official_marketplace_v3_unified";

function synthesizeDefaultMcpActions(manifest: AppManifestRecord): AppActionDefinition[] {
  const slug = manifest.id;
  const actions: AppActionDefinition[] = [
    {
      id: `${slug}.tools.list`,
      appId: slug,
      labelEn: "Discover MCP Tools (tools/list)",
      labelAr: "استكشاف أدوات MCP",
      descriptionEn: `Query available tools exposed by ${manifest.name} over JSON-RPC tools/list.`,
      descriptionAr: `استعلام الأدوات المتاحة في ${manifest.name} عبر بروتوكول MCP.`,
      risk: "read",
      method: "POST",
      defaultPath: "/mcp",
      params: [],
    },
    {
      id: `${slug}.tools.call`,
      appId: slug,
      labelEn: "Execute MCP Tool (tools/call)",
      labelAr: "تشغيل أداة MCP",
      descriptionEn: `Invoke a tool exposed by ${manifest.name} by name with JSON arguments.`,
      descriptionAr: `استدعاء أداة بالاسم داخل ${manifest.name} مع معاملات JSON.`,
      risk: "write",
      method: "POST",
      defaultPath: "/mcp",
      params: [
        {
          key: "toolName",
          labelEn: "MCP Tool Name",
          labelAr: "اسم أداة MCP",
          placeholder: manifest.capabilities[0]?.replace(/\./g, "_") || "status",
          required: true,
        },
        {
          key: "arguments",
          labelEn: "Tool Arguments (JSON)",
          labelAr: "معاملات الأداة (JSON)",
          placeholder: "{}",
          required: false,
          multiline: true,
        },
      ],
    },
  ];
  return actions;
}

function authMethodsToDbAuthType(methods: AppAuthMethod[]): string {
  if (methods.includes("oauth2")) return "oauth2";
  if (methods.includes("api-key")) return "api_key";
  if (methods.includes("basic")) return "basic";
  if (methods.includes("none")) return "none";
  return "bearer_token";
}

function actionParamsToSchema(params: AppActionDefinition["params"]): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const param of params) {
    properties[param.key] = {
      type: "string",
      description: param.labelEn,
      labelAr: param.labelAr,
      ...(param.placeholder ? { example: param.placeholder } : {}),
      ...(param.multiline ? { multiline: true } : {}),
    };
    if (param.required) {
      required.push(param.key);
    }
  }
  return {
    type: "object",
    properties,
    ...(required.length > 0 ? { required } : {}),
  };
}

function hasOfficialSeedMarker(): boolean {
  try {
    const row = sqliteDatabase
      .prepare("SELECT seed_key FROM _myshell_seed_state WHERE seed_key = ? LIMIT 1")
      .get(OFFICIAL_SEED_KEY) as { seed_key?: string } | undefined;
    return Boolean(row?.seed_key);
  } catch {
    return false;
  }
}

function writeOfficialSeedMarker(now: string): void {
  sqliteDatabase
    .prepare(
      "INSERT INTO _myshell_seed_state (seed_key, seeded_at) VALUES (?, ?) ON CONFLICT(seed_key) DO UPDATE SET seeded_at = excluded.seeded_at",
    )
    .run(OFFICIAL_SEED_KEY, now);
}

function seedSingleManifestAndTools(
  manifest: AppManifestRecord,
  actions: AppActionDefinition[],
  now: string,
): { insertedApp: boolean; insertedTools: number } {
  const existing = db
    .select()
    .from(marketplaceAppCatalog)
    .where(and(eq(marketplaceAppCatalog.slug, manifest.id), isNull(marketplaceAppCatalog.ownerUid)))
    .limit(1)
    .get();

  const authType = authMethodsToDbAuthType(manifest.authMethods);
  const baseUrl = manifest.defaultBaseUrl?.trim() || "https://api.example.com";
  const appId = existing?.id ?? `official-${manifest.id}`;
  let insertedApp = false;

  if (!existing) {
    db.insert(marketplaceAppCatalog)
      .values({
        id: appId,
        ownerUid: null,
        visibility: "global",
        slug: manifest.id,
        name: manifest.name,
        publisher: manifest.publisher || "MyShell",
        category: manifest.category,
        description: manifest.description,
        docsUrl: manifest.docsUrl ?? null,
        protocolsJson: manifest.protocols,
        authMethodsJson: manifest.authMethods,
        capabilitiesJson: manifest.capabilities,
        featured: Boolean(manifest.featured),
        recommendedTransport: manifest.recommendedTransport ?? "direct-http",
        authType,
        authHeaderName: null,
        authConfigJson: null,
        baseUrl,
        isPublished: true,
        iconUrl: manifest.icon,
        logoUrl: manifest.logoUrl ?? null,
        sourceRepo: manifest.sourceRepo ?? null,
        plannedTriggersJson: manifest.plannedTriggers ?? null,
        itemType: "mcp-server",
        installMode: "remote-mcp",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    insertedApp = true;
  } else {
    const needsMetadataBackfill =
      !existing.iconUrl ||
      !existing.logoUrl ||
      !existing.sourceRepo ||
      existing.publisher === "Marketplace Admin" ||
      existing.publisher === "MyShell" ||
      !existing.docsUrl;
    if (needsMetadataBackfill) {
      db.update(marketplaceAppCatalog)
        .set({
          publisher:
            existing.publisher === "Marketplace Admin" || existing.publisher === "MyShell"
              ? manifest.publisher
              : existing.publisher,
          docsUrl: existing.docsUrl ?? manifest.docsUrl ?? null,
          protocolsJson:
            Array.isArray(existing.protocolsJson) && existing.protocolsJson.length > 0
              ? existing.protocolsJson
              : manifest.protocols,
          authMethodsJson: manifest.authMethods,
          capabilitiesJson:
            Array.isArray(existing.capabilitiesJson) && existing.capabilitiesJson.length > 1
              ? existing.capabilitiesJson
              : manifest.capabilities,
          featured: existing.featured || Boolean(manifest.featured),
          recommendedTransport: existing.recommendedTransport || manifest.recommendedTransport || "direct-http",
          iconUrl: existing.iconUrl || manifest.icon,
          logoUrl: existing.logoUrl || manifest.logoUrl || null,
          sourceRepo: existing.sourceRepo || manifest.sourceRepo || null,
          plannedTriggersJson: existing.plannedTriggersJson ?? manifest.plannedTriggers ?? null,
        })
        .where(eq(marketplaceAppCatalog.id, appId))
        .run();
    }
  }

  const effectiveActions = actions.length > 0 ? actions : synthesizeDefaultMcpActions(manifest);
  const existingTools = db
    .select({ id: marketplaceAppToolDefinitions.id, actionKey: marketplaceAppToolDefinitions.actionKey })
    .from(marketplaceAppToolDefinitions)
    .where(eq(marketplaceAppToolDefinitions.appId, appId))
    .all();
  const existingKeys = new Set(existingTools.map((t) => t.actionKey).filter(Boolean));
  let insertedTools = 0;

  if (existingTools.length === 0 || insertedApp) {
    for (const action of effectiveActions) {
      if (existingKeys.has(action.id)) continue;
      db.insert(marketplaceAppToolDefinitions)
        .values({
          id: `tool-${randomUUID().slice(0, 10)}`,
          appId,
          actionKey: action.id,
          name: action.labelEn,
          labelAr: action.labelAr,
          description: action.descriptionEn,
          descriptionAr: action.descriptionAr,
          method: action.method,
          path: action.defaultPath,
          parametersSchemaJson: actionParamsToSchema(action.params),
          riskLevel: action.risk,
        })
        .run();
      insertedTools += 1;
    }
  }

  return { insertedApp, insertedTools };
}

function seedUnifiedCatalogItem(item: UnifiedCatalogSeedItem, now: string): boolean {
  const existing = db
    .select({ id: marketplaceAppCatalog.id })
    .from(marketplaceAppCatalog)
    .where(and(eq(marketplaceAppCatalog.slug, item.slug), isNull(marketplaceAppCatalog.ownerUid)))
    .limit(1)
    .get();
  if (existing) {
    db.update(marketplaceAppCatalog)
      .set({
        itemType: item.itemType,
        installMode: item.installMode,
        localConfigJson: item.localConfig ?? null,
        instructionsMarkdown: item.instructionsMarkdown ?? null,
        promptsJson: item.prompts ?? null,
        resourcesJson: item.resources ?? null,
        updatedAt: now,
      })
      .where(eq(marketplaceAppCatalog.id, existing.id))
      .run();
    return false;
  }

  db.insert(marketplaceAppCatalog)
    .values({
      id: `official-${item.slug}`,
      ownerUid: null,
      visibility: "global",
      slug: item.slug,
      name: item.name,
      publisher: item.publisher,
      category: item.category,
      description: item.description,
      docsUrl: item.docsUrl ?? null,
      protocolsJson: item.protocols,
      authMethodsJson: item.authType === "none" ? ["none"] : ["bearer-token"],
      capabilitiesJson: item.capabilities,
      featured: item.featured,
      recommendedTransport: item.recommendedTransport,
      authType: item.authType,
      authHeaderName: null,
      authConfigJson: null,
      baseUrl: item.baseUrl,
      isPublished: true,
      iconUrl: item.icon,
      itemType: item.itemType,
      installMode: item.installMode,
      localConfigJson: item.localConfig ?? null,
      instructionsMarkdown: item.instructionsMarkdown ?? null,
      promptsJson: item.prompts ?? null,
      resourcesJson: item.resources ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return true;
}

/**
 * Idempotently seeds all official marketplace items (MCP Servers, Agents, Skills, Extensions) into SQLite.
 * Runs once automatically unless forceMissing=true is triggered explicitly by an Admin sync action.
 */
export function ensureOfficialMarketplaceCatalogSeeded(forceMissing = false): {
  seeded: boolean;
  appsAdded: number;
  toolsAdded: number;
} {
  if (!forceMissing && hasOfficialSeedMarker()) {
    return { seeded: false, appsAdded: 0, toolsAdded: 0 };
  }

  const now = new Date().toISOString();
  let appsAdded = 0;
  let toolsAdded = 0;

  const tx = sqliteDatabase.transaction(() => {
    for (const manifest of APP_MARKETPLACE) {
      const actions = APP_ACTIONS.filter((a) => a.appId === manifest.id);
      const res = seedSingleManifestAndTools(manifest, actions, now);
      if (res.insertedApp) appsAdded += 1;
      toolsAdded += res.insertedTools;
    }
    for (const unifiedItem of UNIFIED_MARKETPLACE_SEED_ITEMS) {
      if (seedUnifiedCatalogItem(unifiedItem, now)) {
        appsAdded += 1;
      }
    }
    writeOfficialSeedMarker(now);
  });
  tx.immediate();

  return { seeded: true, appsAdded, toolsAdded };
}
