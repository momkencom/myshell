import crypto from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import type { AppOAuthProviderStatus, AppOAuthStrategy } from "@myshell/contracts";
import {
  auditEvents,
  db,
  decryptSecretValue,
  encryptSecretValue,
  marketplaceAppCatalog,
  maskSecretValue,
  platformOAuthConfigs,
  users,
} from "@myshell/database";
import { validateServiceEndpointUrl } from "../proxy-security.js";
import {
  isValidGitHubAppSlug,
  normalizeGitHubAppPrivateKey,
  type GitHubAppCredentials,
} from "./github-app.js";

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;

export const OAUTH_STATE_COOKIE_NAME = "oauth_state_nonce";
export const OAUTH_CALLBACK_PATH = "/auth/callback";

export interface AppOAuthProviderConfig {
  appId: string;
  name: string;
  authStrategy: AppOAuthStrategy;
  isDynamic?: boolean;
  clientIdEnvVar: string;
  clientSecretEnvVar: string;
  authorizeUrl: string;
  tokenUrl: string;
  profileUrl?: string;
  apiBaseUrl: string;
  scopes: string[];
  scopeSeparator: string;
  tokenAuthStyle: "body" | "basic";
  usePkce?: boolean;
  extraAuthorizeParams?: Record<string, string>;
  githubAppSlug?: string;
  setupUrl: string;
}

export const APP_OAUTH_PROVIDERS: Record<string, AppOAuthProviderConfig> = {
  github: {
    appId: "github",
    name: "GitHub",
    authStrategy: "oauth2",
    clientIdEnvVar: "GITHUB_CLIENT_ID",
    clientSecretEnvVar: "GITHUB_CLIENT_SECRET",
    authorizeUrl: "https://github.com/login/oauth/authorize",
    tokenUrl: "https://github.com/login/oauth/access_token",
    profileUrl: "https://api.github.com/user",
    apiBaseUrl: "https://api.github.com",
    scopes: ["repo", "read:user"],
    scopeSeparator: " ",
    tokenAuthStyle: "body",
    setupUrl: "https://github.com/settings/developers",
  },
  gitlab: {
    appId: "gitlab",
    name: "GitLab",
    authStrategy: "oauth2",
    clientIdEnvVar: "GITLAB_CLIENT_ID",
    clientSecretEnvVar: "GITLAB_CLIENT_SECRET",
    authorizeUrl: "https://gitlab.com/oauth/authorize",
    tokenUrl: "https://gitlab.com/oauth/token",
    profileUrl: "https://gitlab.com/api/v4/user",
    apiBaseUrl: "https://gitlab.com/api/v4",
    scopes: ["read_api", "read_user"],
    scopeSeparator: " ",
    tokenAuthStyle: "body",
    usePkce: true,
    setupUrl: "https://gitlab.com/-/user_settings/applications",
  },
  slack: {
    appId: "slack",
    name: "Slack",
    authStrategy: "oauth2",
    clientIdEnvVar: "SLACK_CLIENT_ID",
    clientSecretEnvVar: "SLACK_CLIENT_SECRET",
    authorizeUrl: "https://slack.com/oauth/v2/authorize",
    tokenUrl: "https://slack.com/api/oauth.v2.access",
    apiBaseUrl: "https://slack.com/api",
    scopes: ["channels:read", "chat:write", "users:read"],
    scopeSeparator: ",",
    tokenAuthStyle: "body",
    setupUrl: "https://api.slack.com/apps",
  },
  linear: {
    appId: "linear",
    name: "Linear",
    authStrategy: "oauth2",
    clientIdEnvVar: "LINEAR_CLIENT_ID",
    clientSecretEnvVar: "LINEAR_CLIENT_SECRET",
    authorizeUrl: "https://linear.app/oauth/authorize",
    tokenUrl: "https://api.linear.app/oauth/token",
    apiBaseUrl: "https://api.linear.app",
    scopes: ["read", "write"],
    scopeSeparator: ",",
    tokenAuthStyle: "body",
    setupUrl: "https://linear.app/settings/api",
  },
  notion: {
    appId: "notion",
    name: "Notion",
    authStrategy: "oauth2",
    clientIdEnvVar: "NOTION_CLIENT_ID",
    clientSecretEnvVar: "NOTION_CLIENT_SECRET",
    authorizeUrl: "https://api.notion.com/v1/oauth/authorize",
    tokenUrl: "https://api.notion.com/v1/oauth/token",
    apiBaseUrl: "https://api.notion.com",
    scopes: [],
    scopeSeparator: " ",
    tokenAuthStyle: "basic",
    extraAuthorizeParams: { owner: "user" },
    setupUrl: "https://www.notion.so/profile/integrations",
  },
  discord: {
    appId: "discord",
    name: "Discord",
    authStrategy: "oauth2",
    clientIdEnvVar: "DISCORD_CLIENT_ID",
    clientSecretEnvVar: "DISCORD_CLIENT_SECRET",
    authorizeUrl: "https://discord.com/api/oauth2/authorize",
    tokenUrl: "https://discord.com/api/oauth2/token",
    profileUrl: "https://discord.com/api/v10/users/@me",
    apiBaseUrl: "https://discord.com/api/v10",
    scopes: ["identify", "guilds"],
    scopeSeparator: " ",
    tokenAuthStyle: "body",
    setupUrl: "https://discord.com/developers/applications",
  },
  google: {
    appId: "google",
    name: "Google",
    authStrategy: "oauth2",
    clientIdEnvVar: "GOOGLE_CLIENT_ID",
    clientSecretEnvVar: "GOOGLE_CLIENT_SECRET",
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    profileUrl: "https://openidconnect.googleapis.com/v1/userinfo",
    apiBaseUrl: "https://www.googleapis.com",
    scopes: ["openid", "email", "profile"],
    scopeSeparator: " ",
    tokenAuthStyle: "body",
    usePkce: true,
    extraAuthorizeParams: { access_type: "online", prompt: "select_account" },
    setupUrl: "https://console.cloud.google.com/apis/credentials",
  },
};

export interface PendingOAuthStateEntry {
  nonceHash: string;
  userUid: string;
  appId: string;
  codeVerifier?: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __myshellAppOAuthStates?: Map<string, PendingOAuthStateEntry>;
};

const pendingStates = (globalStore.__myshellAppOAuthStates ??= new Map());

function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
}

function parseScopesList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function validateOAuthHttpsUrl(raw: string, fieldName: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error(`invalid-${fieldName}`);
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`invalid-${fieldName}`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`oauth-url-must-be-https:${fieldName}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`oauth-url-credentials-not-allowed:${fieldName}`);
  }
  const check = validateServiceEndpointUrl(parsed.toString(), "direct-http");
  if (!check.ok) {
    throw new Error(`oauth-url-blocked:${fieldName}`);
  }
  return check.url.toString();
}

function readDbOAuthConfigRow(appId: string): typeof platformOAuthConfigs.$inferSelect | undefined {
  try {
    return db
      .select()
      .from(platformOAuthConfigs)
      .where(eq(platformOAuthConfigs.appId, appId))
      .limit(1)
      .get();
  } catch {
    return undefined;
  }
}

function readCatalogOAuthRow(appId: string): typeof marketplaceAppCatalog.$inferSelect | undefined {
  try {
    return db
      .select()
      .from(marketplaceAppCatalog)
      .where(
        and(
          eq(marketplaceAppCatalog.slug, appId),
          eq(marketplaceAppCatalog.visibility, "global"),
          isNull(marketplaceAppCatalog.ownerUid),
        ),
      )
      .limit(1)
      .get();
  } catch {
    return undefined;
  }
}

function resolveAuthStrategy(raw?: string | null): AppOAuthStrategy {
  return raw === "github-app" || raw === "github_app" ? "github-app" : "oauth2";
}

function buildDynamicProviderFromRows(
  appId: string,
  dbRow?: typeof platformOAuthConfigs.$inferSelect,
  catalogRow?: typeof marketplaceAppCatalog.$inferSelect,
): AppOAuthProviderConfig | undefined {
  const builtIn = APP_OAUTH_PROVIDERS[appId];
  if (!builtIn && !dbRow && !catalogRow) return undefined;
  if (!builtIn && catalogRow && catalogRow.authType !== "oauth2" && catalogRow.authType !== "github_app" && !dbRow) {
    return undefined;
  }

  const authConfig =
    catalogRow?.authConfigJson && typeof catalogRow.authConfigJson === "object"
      ? (catalogRow.authConfigJson as Record<string, unknown>)
      : {};
  const strOpt = (val: unknown): string | undefined =>
    typeof val === "string" && val.trim() ? val.trim() : undefined;

  const authStrategy: AppOAuthStrategy = dbRow?.authStrategy
    ? resolveAuthStrategy(dbRow.authStrategy)
    : catalogRow?.authType === "github_app"
      ? "github-app"
      : builtIn?.authStrategy ?? "oauth2";

  const authorizeUrl =
    strOpt(dbRow?.authorizeUrl) ?? strOpt(authConfig["authorizeUrl"]) ?? builtIn?.authorizeUrl ?? "";
  const tokenUrl =
    strOpt(dbRow?.tokenUrl) ?? strOpt(authConfig["tokenUrl"]) ?? builtIn?.tokenUrl ?? "";
  const profileUrl =
    strOpt(dbRow?.profileUrl) ?? strOpt(authConfig["profileUrl"]) ?? builtIn?.profileUrl;
  const apiBaseUrl =
    strOpt(dbRow?.apiBaseUrl) ?? strOpt(catalogRow?.baseUrl) ?? builtIn?.apiBaseUrl ?? "";
  const scopes =
    dbRow?.scopesOverride
      ? parseScopesList(dbRow.scopesOverride)
      : Array.isArray(authConfig["scopes"])
        ? authConfig["scopes"].filter((s): s is string => typeof s === "string" && Boolean(s.trim()))
        : typeof authConfig["scopes"] === "string"
          ? parseScopesList(authConfig["scopes"])
          : builtIn?.scopes ?? [];
  const scopeSeparator =
    dbRow?.scopeSeparator || strOpt(authConfig["scopeSeparator"]) || builtIn?.scopeSeparator || " ";
  const tokenAuthStyle: "body" | "basic" =
    dbRow?.tokenAuthStyle === "basic" || authConfig["tokenAuthStyle"] === "basic"
      ? "basic"
      : builtIn?.tokenAuthStyle ?? "body";
  const usePkce =
    dbRow?.usePkce !== undefined
      ? Boolean(dbRow.usePkce)
      : typeof authConfig["usePkce"] === "boolean"
        ? authConfig["usePkce"]
        : Boolean(builtIn?.usePkce);
  const githubAppSlug =
    strOpt(dbRow?.githubAppSlug) ??
    strOpt(authConfig["githubAppSlug"]) ??
    (appId === "github" ? process.env["GITHUB_APP_SLUG"]?.trim() || undefined : undefined);

  const upper = appId.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  const config: AppOAuthProviderConfig = {
    appId,
    name: dbRow?.providerName?.trim() || catalogRow?.name?.trim() || builtIn?.name || appId,
    authStrategy,
    isDynamic: !builtIn,
    clientIdEnvVar: builtIn?.clientIdEnvVar ?? `${upper}_CLIENT_ID`,
    clientSecretEnvVar: builtIn?.clientSecretEnvVar ?? `${upper}_CLIENT_SECRET`,
    authorizeUrl,
    tokenUrl,
    apiBaseUrl,
    scopes,
    scopeSeparator,
    tokenAuthStyle,
    usePkce,
    ...(profileUrl ? { profileUrl } : {}),
    ...(builtIn?.extraAuthorizeParams
      ? { extraAuthorizeParams: builtIn.extraAuthorizeParams }
      : dbRow?.extraParamsJson
        ? { extraAuthorizeParams: dbRow.extraParamsJson }
        : {}),
    ...(githubAppSlug ? { githubAppSlug } : {}),
    setupUrl: builtIn?.setupUrl ?? (authorizeUrl || apiBaseUrl || ""),
  };
  return config;
}

export function getOAuthProviderConfig(appId: string): AppOAuthProviderConfig | undefined {
  const cleanId = normalizeSlug(appId);
  if (!cleanId) return undefined;
  const dbRow = readDbOAuthConfigRow(cleanId);
  const catalogRow = readCatalogOAuthRow(cleanId);
  return buildDynamicProviderFromRows(cleanId, dbRow, catalogRow);
}

export function getAppUrl(): string {
  const raw = process.env["APP_URL"]?.trim() || "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

export function getOAuthRedirectUri(): string {
  return `${getAppUrl()}${OAUTH_CALLBACK_PATH}`;
}

export interface ResolvedOAuthCredentials {
  clientId: string;
  clientSecret: string;
  source: "database" | "env";
  authStrategy: AppOAuthStrategy;
  scopesOverride?: string[];
  githubApp?: GitHubAppCredentials;
}

export function getOAuthProviderCredentials(
  provider: AppOAuthProviderConfig,
): ResolvedOAuthCredentials | null {
  const dbRow = readDbOAuthConfigRow(provider.appId);
  if (dbRow) {
    if (!dbRow.enabled) return null;

    const strategy = resolveAuthStrategy(dbRow.authStrategy);
    if (strategy === "github-app") {
      const appId = dbRow.githubAppId?.trim();
      const appSlug = dbRow.githubAppSlug?.trim();
      if (!appId || !appSlug || !dbRow.privateKeyCiphertext || !dbRow.privateKeyIv || !dbRow.privateKeyAuthTag) {
        return null;
      }
      try {
        const privateKeyPem = normalizeGitHubAppPrivateKey(
          decryptSecretValue({
            ciphertext: dbRow.privateKeyCiphertext,
            iv: dbRow.privateKeyIv,
            authTag: dbRow.privateKeyAuthTag,
          }),
        );
        return {
          clientId: dbRow.clientId || appId,
          clientSecret: "",
          source: "database",
          authStrategy: "github-app",
          githubApp: { appId, appSlug, privateKeyPem },
        };
      } catch {
        return null;
      }
    }

    if (!provider.authorizeUrl || !provider.tokenUrl) {
      return null;
    }

    try {
      const clientSecret = decryptSecretValue({
        ciphertext: dbRow.clientSecretCiphertext,
        iv: dbRow.clientSecretIv,
        authTag: dbRow.clientSecretAuthTag,
      });
      if (!dbRow.clientId || !clientSecret) return null;
      const scopesOverride = dbRow.scopesOverride ? parseScopesList(dbRow.scopesOverride) : undefined;
      return {
        clientId: dbRow.clientId,
        clientSecret,
        source: "database",
        authStrategy: "oauth2",
        ...(scopesOverride && scopesOverride.length > 0 ? { scopesOverride } : {}),
      };
    } catch {
      return null;
    }
  }

  // Env fallback for GitHub App
  if (provider.appId === "github") {
    const ghAppId = process.env["GITHUB_APP_ID"]?.trim();
    const ghAppSlug = process.env["GITHUB_APP_SLUG"]?.trim();
    const ghPrivateKey = process.env["GITHUB_APP_PRIVATE_KEY"]?.trim();
    if (ghAppId && ghAppSlug && ghPrivateKey) {
      return {
        clientId: process.env["GITHUB_CLIENT_ID"]?.trim() || ghAppId,
        clientSecret: process.env["GITHUB_CLIENT_SECRET"]?.trim() || "",
        source: "env",
        authStrategy: "github-app",
        githubApp: {
          appId: ghAppId,
          appSlug: ghAppSlug,
          privateKeyPem: normalizeGitHubAppPrivateKey(ghPrivateKey),
        },
      };
    }
  }

  const clientId = process.env[provider.clientIdEnvVar]?.trim();
  const clientSecret = process.env[provider.clientSecretEnvVar]?.trim();
  if (!clientId || !clientSecret) return null;
  if (!provider.authorizeUrl || !provider.tokenUrl) return null;
  return { clientId, clientSecret, source: "env", authStrategy: "oauth2" };
}

export function isAppOAuthReady(appId: string): boolean {
  const provider = getOAuthProviderConfig(appId);
  if (!provider) return false;
  return Boolean(getOAuthProviderCredentials(provider));
}

export function getGitHubAppWebhookSecret(): string | null {
  const dbRow = readDbOAuthConfigRow("github");
  if (dbRow) {
    if (!dbRow.enabled) return null;
    if (dbRow.webhookSecretCiphertext && dbRow.webhookSecretIv && dbRow.webhookSecretAuthTag) {
      try {
        const decrypted = decryptSecretValue({
          ciphertext: dbRow.webhookSecretCiphertext,
          iv: dbRow.webhookSecretIv,
          authTag: dbRow.webhookSecretAuthTag,
        }).trim();
        if (decrypted) return decrypted;
      } catch {
        return null;
      }
    }
  }
  return (
    process.env["GITHUB_APP_WEBHOOK_SECRET"]?.trim() ||
    process.env["GITHUB_WEBHOOK_SECRET"]?.trim() ||
    null
  );
}

function collectAllKnownOAuthAppIds(): string[] {
  const ids = new Set<string>(Object.keys(APP_OAUTH_PROVIDERS));
  try {
    const dbRows = db.select({ appId: platformOAuthConfigs.appId }).from(platformOAuthConfigs).all();
    for (const row of dbRows) {
      if (row.appId) ids.add(normalizeSlug(row.appId));
    }
    const catalogRows = db
      .select()
      .from(marketplaceAppCatalog)
      .where(and(eq(marketplaceAppCatalog.visibility, "global"), isNull(marketplaceAppCatalog.ownerUid)))
      .all();
    for (const row of catalogRows) {
      if (row.authType === "oauth2" || row.authType === "github_app") {
        ids.add(normalizeSlug(row.slug));
      }
    }
  } catch {
    // Ignore DB errors during cold startup
  }
  return [...ids].filter(Boolean);
}

export function listOAuthProviderStatuses(): AppOAuthProviderStatus[] {
  return collectAllKnownOAuthAppIds()
    .map((appId) => {
      const provider = getOAuthProviderConfig(appId);
      if (!provider) return null;
      const creds = getOAuthProviderCredentials(provider);
      const strategy: AppOAuthStrategy = creds?.authStrategy ?? provider.authStrategy;
      const status: AppOAuthProviderStatus = {
        appId: provider.appId,
        name: provider.name,
        authStrategy: strategy,
        configured: Boolean(creds),
        source: creds?.source ?? "missing",
        isDynamic: Boolean(provider.isDynamic),
        clientIdEnvVar: provider.clientIdEnvVar,
        clientSecretEnvVar: provider.clientSecretEnvVar,
        scopes: creds?.scopesOverride ?? provider.scopes,
        ...(creds?.githubApp?.appSlug ?? provider.githubAppSlug
          ? { githubAppSlug: creds?.githubApp?.appSlug ?? provider.githubAppSlug }
          : {}),
        callbackPath: OAUTH_CALLBACK_PATH,
        setupUrl: provider.setupUrl,
      };
      return status;
    })
    .filter((item): item is AppOAuthProviderStatus => Boolean(item));
}

export interface AdminOAuthProviderView {
  appId: string;
  name: string;
  authStrategy: AppOAuthStrategy;
  isDynamic: boolean;
  configured: boolean;
  source: "database" | "env" | "missing";
  enabled: boolean;
  clientIdMasked: string | null;
  clientSecretMasked: string | null;
  authorizeUrl: string | null;
  tokenUrl: string | null;
  profileUrl: string | null;
  apiBaseUrl: string | null;
  scopeSeparator: string;
  tokenAuthStyle: "body" | "basic";
  usePkce: boolean;
  githubAppSlug: string | null;
  githubAppId: string | null;
  privateKeyMasked: string | null;
  webhookSecretMasked: string | null;
  defaultScopes: string[];
  scopesOverride: string | null;
  clientIdEnvVar: string;
  clientSecretEnvVar: string;
  redirectUri: string;
  socialLoginSupported: boolean;
  socialRedirectUri: string | null;
  setupUrl: string;
  updatedAt: string | null;
}

function recordOAuthAdminAudit(input: {
  actorUid?: string;
  appId: string;
  action: "oauth_provider.upsert" | "oauth_provider.delete";
  reason: string;
  risk?: "privileged" | "destructive";
}) {
  const actorUid = input.actorUid?.trim();
  if (!actorUid) return;
  try {
    const actor = db.select({ uid: users.uid }).from(users).where(eq(users.uid, actorUid)).limit(1).get();
    if (!actor) return;
    db.insert(auditEvents)
      .values({
        id: `aud-${crypto.randomUUID().slice(0, 12)}`,
        userUid: actor.uid,
        timestamp: new Date().toISOString(),
        deviceId: "oauth-config",
        deviceName: input.appId,
        toolGroup: "admin",
        action: input.action,
        risk: input.risk ?? "privileged",
        decision: "permitted",
        reason: input.reason,
        actor: `admin:${actor.uid}`,
        lifecycleState: "completed",
      })
      .run();
  } catch {
    // Non-fatal if audit insert is skipped in isolated environments
  }
}

export function listAdminOAuthProviderConfigs(): AdminOAuthProviderView[] {
  const redirectUri = getOAuthRedirectUri();
  let dbRows: Array<typeof platformOAuthConfigs.$inferSelect> = [];
  let catalogRows: Array<typeof marketplaceAppCatalog.$inferSelect> = [];
  try {
    dbRows = db.select().from(platformOAuthConfigs).all();
    catalogRows = db
      .select()
      .from(marketplaceAppCatalog)
      .where(and(eq(marketplaceAppCatalog.visibility, "global"), isNull(marketplaceAppCatalog.ownerUid)))
      .all();
  } catch {
    dbRows = [];
    catalogRows = [];
  }
  const byApp = new Map(dbRows.map((row) => [normalizeSlug(row.appId), row]));
  const catalogBySlug = new Map(catalogRows.map((row) => [normalizeSlug(row.slug), row]));

  const appIds = collectAllKnownOAuthAppIds();
  return appIds
    .map((appId): AdminOAuthProviderView | null => {
      const dbRow = byApp.get(appId);
      const catalogRow = catalogBySlug.get(appId);
      const provider = buildDynamicProviderFromRows(appId, dbRow, catalogRow);
      if (!provider) return null;

      const builtIn = APP_OAUTH_PROVIDERS[appId];
      const envId = process.env[provider.clientIdEnvVar]?.trim();
      const envSecret = process.env[provider.clientSecretEnvVar]?.trim();
      const hasEnv = Boolean(envId && envSecret);

      if (dbRow) {
        const creds = getOAuthProviderCredentials(provider);
        return {
          appId: provider.appId,
          name: provider.name,
          authStrategy: resolveAuthStrategy(dbRow.authStrategy),
          isDynamic: !builtIn,
          configured: Boolean(creds),
          source: "database" as const,
          enabled: Boolean(dbRow.enabled),
          clientIdMasked: dbRow.clientId ? maskSecretValue(dbRow.clientId) : null,
          clientSecretMasked: dbRow.clientSecretMasked || null,
          authorizeUrl: provider.authorizeUrl || null,
          tokenUrl: provider.tokenUrl || null,
          profileUrl: provider.profileUrl ?? null,
          apiBaseUrl: provider.apiBaseUrl || null,
          scopeSeparator: provider.scopeSeparator,
          tokenAuthStyle: provider.tokenAuthStyle,
          usePkce: Boolean(provider.usePkce),
          githubAppSlug: dbRow.githubAppSlug ?? null,
          githubAppId: dbRow.githubAppId ?? null,
          privateKeyMasked: dbRow.privateKeyMasked ?? null,
          webhookSecretMasked: dbRow.webhookSecretMasked ?? null,
          defaultScopes: builtIn?.scopes ?? provider.scopes,
          scopesOverride: dbRow.scopesOverride ?? null,
          clientIdEnvVar: provider.clientIdEnvVar,
          clientSecretEnvVar: provider.clientSecretEnvVar,
          redirectUri,
          socialLoginSupported: provider.appId === "github" || provider.appId === "google",
          socialRedirectUri:
            provider.appId === "github" || provider.appId === "google"
              ? `${getAppUrl()}/auth/social/callback`
              : null,
          setupUrl: provider.setupUrl,
          updatedAt: dbRow.updatedAt,
        };
      }

      const ghEnvAppId = appId === "github" ? process.env["GITHUB_APP_ID"]?.trim() : undefined;
      const ghEnvSlug = appId === "github" ? process.env["GITHUB_APP_SLUG"]?.trim() : undefined;
      const ghEnvKey = appId === "github" ? process.env["GITHUB_APP_PRIVATE_KEY"]?.trim() : undefined;
      const ghEnvWebhookSecret =
        appId === "github"
          ? process.env["GITHUB_APP_WEBHOOK_SECRET"]?.trim() || process.env["GITHUB_WEBHOOK_SECRET"]?.trim()
          : undefined;
      const hasGhAppEnv = Boolean(ghEnvAppId && ghEnvSlug && ghEnvKey);

      return {
        appId: provider.appId,
        name: provider.name,
        authStrategy: hasGhAppEnv ? ("github-app" as const) : provider.authStrategy,
        isDynamic: !builtIn,
        configured: hasGhAppEnv || hasEnv,
        source: hasGhAppEnv || hasEnv ? ("env" as const) : ("missing" as const),
        enabled: hasGhAppEnv || hasEnv,
        clientIdMasked: envId ? maskSecretValue(envId) : null,
        clientSecretMasked: envSecret ? maskSecretValue(envSecret) : null,
        authorizeUrl: provider.authorizeUrl || null,
        tokenUrl: provider.tokenUrl || null,
        profileUrl: provider.profileUrl ?? null,
        apiBaseUrl: provider.apiBaseUrl || null,
        scopeSeparator: provider.scopeSeparator,
        tokenAuthStyle: provider.tokenAuthStyle,
        usePkce: Boolean(provider.usePkce),
        githubAppSlug: ghEnvSlug ?? provider.githubAppSlug ?? null,
        githubAppId: ghEnvAppId ?? null,
        privateKeyMasked: ghEnvKey ? "PEM ****configured****" : null,
        webhookSecretMasked: ghEnvWebhookSecret ? maskSecretValue(ghEnvWebhookSecret) : null,
        defaultScopes: builtIn?.scopes ?? provider.scopes,
        scopesOverride: null,
        clientIdEnvVar: provider.clientIdEnvVar,
        clientSecretEnvVar: provider.clientSecretEnvVar,
        redirectUri,
        socialLoginSupported: provider.appId === "github" || provider.appId === "google",
        socialRedirectUri:
          provider.appId === "github" || provider.appId === "google"
            ? `${getAppUrl()}/auth/social/callback`
            : null,
        setupUrl: provider.setupUrl,
        updatedAt: null,
      };
    })
    .filter((item): item is AdminOAuthProviderView => Boolean(item));
}

export function upsertAdminOAuthProviderConfig(input: {
  actorUid: string;
  appId: string;
  providerName?: string;
  authStrategy?: AppOAuthStrategy;
  clientId?: string;
  clientSecret?: string;
  authorizeUrl?: string;
  tokenUrl?: string;
  profileUrl?: string;
  apiBaseUrl?: string;
  scopeSeparator?: string;
  tokenAuthStyle?: "body" | "basic";
  usePkce?: boolean;
  githubAppSlug?: string;
  githubAppId?: string;
  privateKeyPem?: string;
  webhookSecret?: string;
  scopesOverride?: string;
  enabled?: boolean;
}): AdminOAuthProviderView | null {
  const cleanAppId = normalizeSlug(input.appId);
  if (!cleanAppId) return null;

  const builtIn = APP_OAUTH_PROVIDERS[cleanAppId];
  const existing = readDbOAuthConfigRow(cleanAppId);
  const catalogRow = readCatalogOAuthRow(cleanAppId);

  const authStrategy: AppOAuthStrategy =
    input.authStrategy === "github-app"
      ? "github-app"
      : input.authStrategy === "oauth2"
        ? "oauth2"
        : existing?.authStrategy
          ? resolveAuthStrategy(existing.authStrategy)
          : catalogRow?.authType === "github_app"
            ? "github-app"
            : "oauth2";

  if (authStrategy === "github-app" && cleanAppId !== "github") {
    throw new Error("github-app-strategy-only-for-github");
  }

  const authorizeUrlRaw =
    input.authorizeUrl !== undefined
      ? input.authorizeUrl.trim()
      : existing?.authorizeUrl ?? builtIn?.authorizeUrl ?? "";
  const tokenUrlRaw =
    input.tokenUrl !== undefined
      ? input.tokenUrl.trim()
      : existing?.tokenUrl ?? builtIn?.tokenUrl ?? "";
  const profileUrlRaw =
    input.profileUrl !== undefined
      ? input.profileUrl.trim()
      : existing?.profileUrl ?? builtIn?.profileUrl ?? "";
  const apiBaseUrlRaw =
    input.apiBaseUrl !== undefined
      ? input.apiBaseUrl.trim()
      : existing?.apiBaseUrl ?? catalogRow?.baseUrl ?? builtIn?.apiBaseUrl ?? "";

  let authorizeUrl: string | null = null;
  let tokenUrl: string | null = null;
  let profileUrl: string | null = null;
  let apiBaseUrl: string | null = null;

  if (authStrategy === "oauth2") {
    if (!authorizeUrlRaw) throw new Error("oauth-authorize-url-required");
    if (!tokenUrlRaw) throw new Error("oauth-token-url-required");
    authorizeUrl = validateOAuthHttpsUrl(authorizeUrlRaw, "authorize-url");
    tokenUrl = validateOAuthHttpsUrl(tokenUrlRaw, "token-url");
  } else {
    authorizeUrl = authorizeUrlRaw ? validateOAuthHttpsUrl(authorizeUrlRaw, "authorize-url") : null;
    tokenUrl = tokenUrlRaw ? validateOAuthHttpsUrl(tokenUrlRaw, "token-url") : null;
  }

  if (profileUrlRaw) {
    profileUrl = validateOAuthHttpsUrl(profileUrlRaw, "profile-url");
  }
  if (apiBaseUrlRaw) {
    apiBaseUrl = validateOAuthHttpsUrl(apiBaseUrlRaw, "api-base-url").replace(/\/+$/, "");
  }

  let clientId = input.clientId?.trim() || existing?.clientId || "";
  let secretPayload: { ciphertext: string; iv: string; authTag: string; maskedHint: string };

  if (authStrategy === "oauth2") {
    if (!clientId) throw new Error("oauth-client-id-required");
    const rawSecret = input.clientSecret?.trim();
    if (rawSecret) {
      secretPayload = encryptSecretValue(rawSecret);
    } else if (existing && existing.clientSecretCiphertext) {
      secretPayload = {
        ciphertext: existing.clientSecretCiphertext,
        iv: existing.clientSecretIv,
        authTag: existing.clientSecretAuthTag,
        maskedHint: existing.clientSecretMasked,
      };
    } else {
      throw new Error("oauth-client-secret-required");
    }
  } else {
    const rawSecret = input.clientSecret?.trim();
    if (rawSecret) {
      secretPayload = encryptSecretValue(rawSecret);
    } else if (existing && existing.clientSecretCiphertext) {
      secretPayload = {
        ciphertext: existing.clientSecretCiphertext,
        iv: existing.clientSecretIv,
        authTag: existing.clientSecretAuthTag,
        maskedHint: existing.clientSecretMasked,
      };
    } else {
      secretPayload = { ciphertext: "", iv: "", authTag: "", maskedHint: "" };
    }
  }

  // GitHub App fields
  const githubAppSlug =
    authStrategy === "github-app"
      ? (input.githubAppSlug?.trim() || existing?.githubAppSlug || "")
      : existing?.githubAppSlug ?? null;
  const githubAppId =
    authStrategy === "github-app"
      ? (input.githubAppId?.trim() || existing?.githubAppId || "")
      : existing?.githubAppId ?? null;

  let privateKeyPayload:
    | { ciphertext: string; iv: string; authTag: string; maskedHint: string }
    | null =
    existing?.privateKeyCiphertext && existing.privateKeyIv && existing.privateKeyAuthTag
      ? {
          ciphertext: existing.privateKeyCiphertext,
          iv: existing.privateKeyIv,
          authTag: existing.privateKeyAuthTag,
          maskedHint: existing.privateKeyMasked ?? "PEM ****",
        }
      : null;

  let webhookSecretPayload:
    | { ciphertext: string; iv: string; authTag: string; maskedHint: string }
    | null =
    existing?.webhookSecretCiphertext && existing.webhookSecretIv && existing.webhookSecretAuthTag
      ? {
          ciphertext: existing.webhookSecretCiphertext,
          iv: existing.webhookSecretIv,
          authTag: existing.webhookSecretAuthTag,
          maskedHint: existing.webhookSecretMasked ?? "••••••••",
        }
      : null;

  const rawWebhookSecret = input.webhookSecret?.trim();
  if (rawWebhookSecret) {
    if (cleanAppId !== "github") {
      throw new Error("github-app-strategy-only-for-github");
    }
    if (rawWebhookSecret.length < 8 || rawWebhookSecret.length > 512) {
      throw new Error("invalid-github-webhook-secret");
    }
    webhookSecretPayload = encryptSecretValue(rawWebhookSecret);
  }

  if (authStrategy === "github-app") {
    if (!githubAppSlug || !isValidGitHubAppSlug(githubAppSlug)) {
      throw new Error("invalid-github-app-slug");
    }
    if (!githubAppId || !/^\d{1,20}$/.test(githubAppId)) {
      throw new Error("invalid-github-app-id");
    }
    if (!clientId) clientId = githubAppId;
    const rawPem = input.privateKeyPem?.trim();
    if (rawPem) {
      const normalized = normalizeGitHubAppPrivateKey(rawPem);
      if (!normalized.includes("BEGIN ") || !normalized.includes("PRIVATE KEY")) {
        throw new Error("invalid-github-app-private-key");
      }
      const enc = encryptSecretValue(normalized);
      privateKeyPayload = {
        ciphertext: enc.ciphertext,
        iv: enc.iv,
        authTag: enc.authTag,
        maskedHint: "PEM ****saved****",
      };
    } else if (!privateKeyPayload) {
      throw new Error("github-app-private-key-required");
    }
  }

  const now = new Date().toISOString();
  const enabled = input.enabled ?? existing?.enabled ?? true;
  const scopesOverride =
    input.scopesOverride !== undefined
      ? input.scopesOverride.trim() || null
      : existing?.scopesOverride ?? null;
  const scopeSeparator = input.scopeSeparator === "," ? "," : input.scopeSeparator === " " ? " " : existing?.scopeSeparator ?? builtIn?.scopeSeparator ?? " ";
  const tokenAuthStyle = input.tokenAuthStyle === "basic" || input.tokenAuthStyle === "body"
    ? input.tokenAuthStyle
    : existing?.tokenAuthStyle ?? builtIn?.tokenAuthStyle ?? "body";
  const usePkce = input.usePkce !== undefined ? input.usePkce : existing?.usePkce ?? Boolean(builtIn?.usePkce);
  const providerName =
    input.providerName?.trim() || existing?.providerName || catalogRow?.name || builtIn?.name || cleanAppId;

  db.insert(platformOAuthConfigs)
    .values({
      appId: cleanAppId,
      providerName,
      authStrategy,
      clientId,
      clientSecretCiphertext: secretPayload.ciphertext,
      clientSecretIv: secretPayload.iv,
      clientSecretAuthTag: secretPayload.authTag,
      clientSecretMasked: secretPayload.maskedHint,
      authorizeUrl,
      tokenUrl,
      profileUrl,
      apiBaseUrl,
      scopeSeparator,
      tokenAuthStyle,
      usePkce,
      githubAppSlug: githubAppSlug || null,
      githubAppId: githubAppId || null,
      privateKeyCiphertext: privateKeyPayload?.ciphertext ?? null,
      privateKeyIv: privateKeyPayload?.iv ?? null,
      privateKeyAuthTag: privateKeyPayload?.authTag ?? null,
      privateKeyMasked: privateKeyPayload?.maskedHint ?? null,
      webhookSecretCiphertext: webhookSecretPayload?.ciphertext ?? null,
      webhookSecretIv: webhookSecretPayload?.iv ?? null,
      webhookSecretAuthTag: webhookSecretPayload?.authTag ?? null,
      webhookSecretMasked: webhookSecretPayload?.maskedHint ?? null,
      scopesOverride,
      enabled,
      updatedByUid: input.actorUid,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: platformOAuthConfigs.appId,
      set: {
        providerName,
        authStrategy,
        clientId,
        clientSecretCiphertext: secretPayload.ciphertext,
        clientSecretIv: secretPayload.iv,
        clientSecretAuthTag: secretPayload.authTag,
        clientSecretMasked: secretPayload.maskedHint,
        authorizeUrl,
        tokenUrl,
        profileUrl,
        apiBaseUrl,
        scopeSeparator,
        tokenAuthStyle,
        usePkce,
        githubAppSlug: githubAppSlug || null,
        githubAppId: githubAppId || null,
        privateKeyCiphertext: privateKeyPayload?.ciphertext ?? null,
        privateKeyIv: privateKeyPayload?.iv ?? null,
        privateKeyAuthTag: privateKeyPayload?.authTag ?? null,
        privateKeyMasked: privateKeyPayload?.maskedHint ?? null,
        webhookSecretCiphertext: webhookSecretPayload?.ciphertext ?? null,
        webhookSecretIv: webhookSecretPayload?.iv ?? null,
        webhookSecretAuthTag: webhookSecretPayload?.authTag ?? null,
        webhookSecretMasked: webhookSecretPayload?.maskedHint ?? null,
        scopesOverride,
        enabled,
        updatedByUid: input.actorUid,
        updatedAt: now,
      },
    })
    .run();

  recordOAuthAdminAudit({
    actorUid: input.actorUid,
    appId: cleanAppId,
    action: "oauth_provider.upsert",
    reason: `strategy=${authStrategy};enabled=${enabled};pkce=${usePkce};hasWebhookSecret=${Boolean(webhookSecretPayload)}`,
    risk: "privileged",
  });

  return listAdminOAuthProviderConfigs().find((item) => item.appId === cleanAppId) ?? null;
}

export function deleteAdminOAuthProviderConfig(appId: string, actorUid?: string): boolean {
  const cleanId = normalizeSlug(appId);
  const deleted = db
    .delete(platformOAuthConfigs)
    .where(eq(platformOAuthConfigs.appId, cleanId))
    .returning({ appId: platformOAuthConfigs.appId })
    .all();
  if (deleted.length > 0) {
    recordOAuthAdminAudit({
      ...(actorUid ? { actorUid } : {}),
      appId: cleanId,
      action: "oauth_provider.delete",
      reason: "removed-db-oauth-override",
      risk: "destructive",
    });
  }
  return deleted.length > 0;
}

export interface AdminOAuthVerificationResult {
  appId: string;
  name: string;
  valid: boolean;
  configured: boolean;
  enabled: boolean;
  source: "database" | "env" | "missing";
  authStrategy: AppOAuthStrategy;
  vaultDecryptOk: boolean;
  webhookSecretConfigured: boolean;
  webhookSecretDecryptOk: boolean;
  endpointsValid: boolean;
  endpointErrors: string[];
  redirectUri: string;
  socialRedirectUri: string | null;
}

export function verifyAdminOAuthProviderConfig(appId: string): AdminOAuthVerificationResult | null {
  const cleanId = normalizeSlug(appId);
  if (!cleanId) return null;
  const view = listAdminOAuthProviderConfigs().find((item) => item.appId === cleanId);
  const provider = getOAuthProviderConfig(cleanId);
  if (!view || !provider) return null;

  const creds = getOAuthProviderCredentials(provider);
  const dbRow = readDbOAuthConfigRow(cleanId);
  let vaultDecryptOk = true;
  if (dbRow && dbRow.enabled) {
    vaultDecryptOk = Boolean(creds && creds.source === "database");
  }

  let webhookSecretConfigured = false;
  let webhookSecretDecryptOk = true;
  if (dbRow?.webhookSecretCiphertext && dbRow.webhookSecretIv && dbRow.webhookSecretAuthTag) {
    try {
      const decrypted = decryptSecretValue({
        ciphertext: dbRow.webhookSecretCiphertext,
        iv: dbRow.webhookSecretIv,
        authTag: dbRow.webhookSecretAuthTag,
      }).trim();
      webhookSecretConfigured = Boolean(decrypted);
      webhookSecretDecryptOk = Boolean(decrypted);
    } catch {
      webhookSecretConfigured = false;
      webhookSecretDecryptOk = false;
    }
  } else if (cleanId === "github") {
    webhookSecretConfigured = Boolean(
      process.env["GITHUB_APP_WEBHOOK_SECRET"]?.trim() ||
        process.env["GITHUB_WEBHOOK_SECRET"]?.trim(),
    );
  }

  const endpointErrors: string[] = [];
  if (view.authStrategy === "oauth2") {
    try {
      validateOAuthHttpsUrl(provider.authorizeUrl, "authorize-url");
    } catch (err) {
      endpointErrors.push(err instanceof Error ? err.message : "invalid-authorize-url");
    }
    try {
      validateOAuthHttpsUrl(provider.tokenUrl, "token-url");
    } catch (err) {
      endpointErrors.push(err instanceof Error ? err.message : "invalid-token-url");
    }
  }
  if (provider.profileUrl) {
    try {
      validateOAuthHttpsUrl(provider.profileUrl, "profile-url");
    } catch (err) {
      endpointErrors.push(err instanceof Error ? err.message : "invalid-profile-url");
    }
  }
  if (provider.apiBaseUrl) {
    try {
      validateOAuthHttpsUrl(provider.apiBaseUrl, "api-base-url");
    } catch (err) {
      endpointErrors.push(err instanceof Error ? err.message : "invalid-api-base-url");
    }
  }

  const endpointsValid = endpointErrors.length === 0;
  const valid =
    Boolean(creds) && view.enabled && vaultDecryptOk && webhookSecretDecryptOk && endpointsValid;

  return {
    appId: view.appId,
    name: view.name,
    valid,
    configured: Boolean(creds),
    enabled: view.enabled,
    source: view.source,
    authStrategy: view.authStrategy,
    vaultDecryptOk,
    webhookSecretConfigured,
    webhookSecretDecryptOk,
    endpointsValid,
    endpointErrors,
    redirectUri: view.redirectUri,
    socialRedirectUri: view.socialRedirectUri,
  };
}

export function parseCookieHeader(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier, "utf8").digest("base64url");
  return { codeVerifier, codeChallenge };
}

export function createAppOAuthState(input: {
  userUid: string;
  appId: string;
  usePkce?: boolean;
}): { state: string; nonce: string; codeChallenge?: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }

  const state = crypto.randomBytes(32).toString("hex");
  const nonce = crypto.randomBytes(32).toString("hex");
  const pkce = input.usePkce ? createPkcePair() : undefined;

  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    userUid: input.userUid,
    appId: normalizeSlug(input.appId),
    ...(pkce ? { codeVerifier: pkce.codeVerifier } : {}),
    expiresAt: now + STATE_TTL_MS,
  });

  return {
    state,
    nonce,
    ...(pkce ? { codeChallenge: pkce.codeChallenge } : {}),
  };
}

export function consumeAppOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): PendingOAuthStateEntry | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState); // Single-use CSRF protection
  if (entry.expiresAt <= Date.now()) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, "utf8");
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), "utf8");
  if (expectedBuf.length !== actualBuf.length) return null;
  if (!crypto.timingSafeEqual(expectedBuf, actualBuf)) return null;
  return entry;
}

export function buildProviderAuthorizeUrl(
  provider: AppOAuthProviderConfig,
  clientId: string,
  state: string,
  redirectUri: string,
  codeChallenge?: string,
): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    state,
  });
  if (provider.scopes.length > 0) {
    params.set("scope", provider.scopes.join(provider.scopeSeparator));
  }
  if (provider.extraAuthorizeParams) {
    for (const [key, value] of Object.entries(provider.extraAuthorizeParams)) {
      params.set(key, value);
    }
  }
  if (codeChallenge) {
    params.set("code_challenge", codeChallenge);
    params.set("code_challenge_method", "S256");
  }
  return `${provider.authorizeUrl}?${params.toString()}`;
}

export interface ExchangedOAuthToken {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
  scopes: string[];
  raw?: Record<string, unknown>;
}

export async function exchangeOAuthCodeForProvider(
  provider: AppOAuthProviderConfig,
  creds: { clientId: string; clientSecret: string },
  code: string,
  redirectUri: string,
  codeVerifier?: string,
): Promise<ExchangedOAuthToken> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  let body: string;

  if (provider.tokenAuthStyle === "basic") {
    const basic = Buffer.from(`${creds.clientId}:${creds.clientSecret}`, "utf8").toString("base64");
    headers["Authorization"] = `Basic ${basic}`;
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      ...(codeVerifier ? { code_verifier: codeVerifier } : {}),
    });
  } else {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    const form = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      code,
      redirect_uri: redirectUri,
    });
    if (codeVerifier) form.set("code_verifier", codeVerifier);
    body = form.toString();
  }

  const resp = await fetch(provider.tokenUrl, {
    method: "POST",
    headers,
    body,
    signal: AbortSignal.timeout(12_000),
  });

  const text = await resp.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`Token endpoint returned non-JSON response (HTTP ${resp.status})`);
  }

  if (!resp.ok || data["ok"] === false || typeof data["access_token"] !== "string" || !data["access_token"]) {
    const errMsg =
      typeof data["error_description"] === "string"
        ? data["error_description"]
        : typeof data["error"] === "string"
          ? data["error"]
          : `Token exchange failed (HTTP ${resp.status})`;
    throw new Error(errMsg);
  }

  const expiresIn = typeof data["expires_in"] === "number" ? data["expires_in"] : undefined;
  const scopeStr = typeof data["scope"] === "string" ? data["scope"] : "";
  const scopes = scopeStr ? parseScopesList(scopeStr) : provider.scopes;

  return {
    accessToken: data["access_token"],
    ...(typeof data["refresh_token"] === "string" && data["refresh_token"]
      ? { refreshToken: data["refresh_token"] }
      : {}),
    ...(expiresIn ? { expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString() } : {}),
    scopes,
    raw: data,
  };
}

export async function refreshOAuthTokenForProvider(
  provider: AppOAuthProviderConfig,
  creds: { clientId: string; clientSecret: string },
  refreshToken: string,
): Promise<ExchangedOAuthToken> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  let body: string;

  if (provider.tokenAuthStyle === "basic") {
    const basic = Buffer.from(`${creds.clientId}:${creds.clientSecret}`, "utf8").toString("base64");
    headers["Authorization"] = `Basic ${basic}`;
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
  } else {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    const form = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: refreshToken,
    });
    body = form.toString();
  }

  const resp = await fetch(provider.tokenUrl, {
    method: "POST",
    headers,
    body,
    signal: AbortSignal.timeout(12_000),
  });

  const text = await resp.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`Refresh endpoint returned non-JSON response (HTTP ${resp.status})`);
  }

  if (!resp.ok || data["ok"] === false || typeof data["access_token"] !== "string" || !data["access_token"]) {
    const errMsg =
      typeof data["error_description"] === "string"
        ? data["error_description"]
        : typeof data["error"] === "string"
          ? data["error"]
          : `Token refresh failed (HTTP ${resp.status})`;
    throw new Error(errMsg);
  }

  const expiresIn = typeof data["expires_in"] === "number" ? data["expires_in"] : undefined;
  const scopeStr = typeof data["scope"] === "string" ? data["scope"] : "";
  const scopes = scopeStr ? parseScopesList(scopeStr) : provider.scopes;

  return {
    accessToken: data["access_token"],
    ...(typeof data["refresh_token"] === "string" && data["refresh_token"]
      ? { refreshToken: data["refresh_token"] }
      : {}),
    ...(expiresIn ? { expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString() } : {}),
    scopes,
    raw: data,
  };
}

export function verifyWebhookSignature(
  rawBody: string,
  secret: string,
  headers: Record<string, string | string[] | undefined>,
): boolean {
  const headerVal = (name: string): string | undefined => {
    const raw = headers[name.toLowerCase()];
    if (Array.isArray(raw)) return raw[0]?.trim();
    return typeof raw === "string" ? raw.trim() : undefined;
  };

  const expectedHmac = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const expectedPrefixed = `sha256=${expectedHmac}`;

  const sigCandidate = headerVal("x-myshell-signature") || headerVal("x-hub-signature-256");
  if (sigCandidate) {
    const target = sigCandidate.startsWith("sha256=") ? expectedPrefixed : expectedHmac;
    const a = Buffer.from(sigCandidate, "utf8");
    const b = Buffer.from(target, "utf8");
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }

  const tokenCandidate = headerVal("x-gitlab-token");
  if (tokenCandidate) {
    const a = Buffer.from(tokenCandidate, "utf8");
    const b = Buffer.from(secret, "utf8");
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }

  return false;
}

export interface OAuthAccountProfile {
  externalAccountId: string;
  accountLabel: string;
  avatarUrl?: string;
}

export async function fetchOAuthAccountProfile(
  provider: AppOAuthProviderConfig,
  accessToken: string,
  tokenMeta?: Record<string, unknown>,
): Promise<OAuthAccountProfile> {
  const fallback: OAuthAccountProfile = {
    externalAccountId: `${provider.appId}-${crypto.createHash("sha256").update(accessToken).digest("hex").slice(0, 12)}`,
    accountLabel: `${provider.name} Account`,
  };

  try {
    if (provider.appId === "github") {
      const resp = await fetch("https://api.github.com/user", {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "MyShell-Platform",
        },
        signal: AbortSignal.timeout(8_000),
      });
      if (!resp.ok) return fallback;
      const user = (await resp.json()) as { id?: number; login?: string; name?: string; avatar_url?: string };
      return {
        externalAccountId: user.id !== undefined ? String(user.id) : fallback.externalAccountId,
        accountLabel: user.login ? `@${user.login}` : user.name || fallback.accountLabel,
        ...(typeof user.avatar_url === "string" ? { avatarUrl: user.avatar_url } : {}),
      };
    }

    if (provider.appId === "gitlab") {
      const resp = await fetch("https://gitlab.com/api/v4/user", {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        signal: AbortSignal.timeout(8_000),
      });
      if (!resp.ok) return fallback;
      const user = (await resp.json()) as { id?: number; username?: string; name?: string; avatar_url?: string };
      return {
        externalAccountId: user.id !== undefined ? String(user.id) : fallback.externalAccountId,
        accountLabel: user.username ? `@${user.username}` : user.name || fallback.accountLabel,
        ...(typeof user.avatar_url === "string" ? { avatarUrl: user.avatar_url } : {}),
      };
    }

    if (provider.appId === "slack") {
      const team = tokenMeta?.["team"] as { id?: string; name?: string } | undefined;
      if (team?.id && team?.name) {
        return { externalAccountId: team.id, accountLabel: team.name };
      }
      const resp = await fetch("https://slack.com/api/auth.test", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        signal: AbortSignal.timeout(8_000),
      });
      if (!resp.ok) return fallback;
      const data = (await resp.json()) as { ok?: boolean; team_id?: string; user_id?: string; team?: string; user?: string };
      if (!data.ok) return fallback;
      return {
        externalAccountId: data.team_id || data.user_id || fallback.externalAccountId,
        accountLabel: data.team ? `${data.team}${data.user ? ` (${data.user})` : ""}` : data.user || fallback.accountLabel,
      };
    }

    if (provider.appId === "linear") {
      const resp = await fetch("https://api.linear.app/graphql", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query: "{ viewer { id name email avatarUrl } }" }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!resp.ok) return fallback;
      const json = (await resp.json()) as {
        data?: { viewer?: { id?: string; name?: string; email?: string; avatarUrl?: string } };
      };
      const viewer = json.data?.viewer;
      if (!viewer) return fallback;
      return {
        externalAccountId: viewer.id || fallback.externalAccountId,
        accountLabel: viewer.email || viewer.name || fallback.accountLabel,
        ...(typeof viewer.avatarUrl === "string" ? { avatarUrl: viewer.avatarUrl } : {}),
      };
    }

    if (provider.appId === "notion") {
      const workspaceName =
        typeof tokenMeta?.["workspace_name"] === "string" ? tokenMeta["workspace_name"] : undefined;
      const workspaceId =
        typeof tokenMeta?.["workspace_id"] === "string" ? tokenMeta["workspace_id"] : undefined;
      const workspaceIcon =
        typeof tokenMeta?.["workspace_icon"] === "string" && tokenMeta["workspace_icon"].startsWith("http")
          ? tokenMeta["workspace_icon"]
          : undefined;
      if (workspaceId && workspaceName) {
        return {
          externalAccountId: workspaceId,
          accountLabel: workspaceName,
          ...(workspaceIcon ? { avatarUrl: workspaceIcon } : {}),
        };
      }
      const resp = await fetch("https://api.notion.com/v1/users/me", {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Notion-Version": "2022-06-28",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(8_000),
      });
      if (!resp.ok) return fallback;
      const me = (await resp.json()) as { id?: string; name?: string; avatar_url?: string };
      return {
        externalAccountId: me.id || fallback.externalAccountId,
        accountLabel: me.name || fallback.accountLabel,
        ...(typeof me.avatar_url === "string" ? { avatarUrl: me.avatar_url } : {}),
      };
    }

    if (provider.appId === "discord") {
      const resp = await fetch("https://discord.com/api/v10/users/@me", {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        signal: AbortSignal.timeout(8_000),
      });
      if (!resp.ok) return fallback;
      const user = (await resp.json()) as { id?: string; username?: string; global_name?: string; avatar?: string };
      const avatarUrl =
        user.id && user.avatar
          ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png`
          : undefined;
      return {
        externalAccountId: user.id || fallback.externalAccountId,
        accountLabel: user.global_name || (user.username ? `@${user.username}` : fallback.accountLabel),
        ...(avatarUrl ? { avatarUrl } : {}),
      };
    }

    if (provider.appId === "google") {
      const resp = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
        signal: AbortSignal.timeout(8_000),
      });
      if (!resp.ok) return fallback;
      const user = (await resp.json()) as {
        sub?: string;
        email?: string;
        name?: string;
        picture?: string;
      };
      return {
        externalAccountId: user.sub || fallback.externalAccountId,
        accountLabel: user.email || user.name || fallback.accountLabel,
        ...(typeof user.picture === "string" ? { avatarUrl: user.picture } : {}),
      };
    }

    // Dynamic OAuth provider generic profile lookup
    if (provider.profileUrl) {
      const check = validateServiceEndpointUrl(provider.profileUrl, "direct-http");
      if (!check.ok) return fallback;
      const resp = await fetch(check.url.toString(), {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
          "User-Agent": "MyShell-Platform",
        },
        signal: AbortSignal.timeout(8_000),
      });
      if (!resp.ok) return fallback;
      const data = (await resp.json()) as Record<string, unknown>;
      const rawId = data["id"] ?? data["sub"] ?? data["user_id"] ?? data["uid"];
      const rawLabel =
        data["email"] ?? data["username"] ?? data["login"] ?? data["name"] ?? data["display_name"];
      const rawAvatar = data["avatar_url"] ?? data["picture"] ?? data["avatar"];
      return {
        externalAccountId:
          rawId !== undefined && rawId !== null ? String(rawId) : fallback.externalAccountId,
        accountLabel:
          typeof rawLabel === "string" && rawLabel.trim() ? rawLabel.trim() : fallback.accountLabel,
        ...(typeof rawAvatar === "string" && /^https:\/\//i.test(rawAvatar)
          ? { avatarUrl: rawAvatar }
          : {}),
      };
    }
  } catch {
    return fallback;
  }

  return fallback;
}

export function renderOAuthCallbackHtml(
  success: boolean,
  options?: { appId?: string; accountLabel?: string; error?: string },
): string {
  const payload = success
    ? {
        type: "OAUTH_AUTH_SUCCESS",
        ...(options?.appId ? { appId: options.appId } : {}),
        ...(options?.accountLabel ? { accountLabel: options.accountLabel } : {}),
      }
    : {
        type: "OAUTH_AUTH_ERROR",
        ...(options?.appId ? { appId: options.appId } : {}),
        error: options?.error || "Authentication failed",
      };

  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const titleText = success ? "Authorization Complete" : "Authorization Failed";
  const bodyText = success
    ? "Connected successfully. This window will close automatically."
    : "Authorization could not be completed. You can close this window and try again.";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${titleText}</title>
    <style>
      body{font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;background:#f8fafc;color:#0f172a;text-align:center}
      .card{max-width:360px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:24px}
      h1{font-size:18px;margin:0 0 8px}
      p{font-size:14px;color:#475569;margin:0}
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${titleText}</h1>
      <p>${bodyText}</p>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        try {
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage(msg, window.location.origin);
            setTimeout(function () { window.close(); }, 300);
          } else {
            setTimeout(function () { window.location.href = '/apps'; }, 1200);
          }
        } catch (e) {
          // Ignore cross-origin opener errors
        }
      })();
    </script>
  </body>
</html>`;
}
