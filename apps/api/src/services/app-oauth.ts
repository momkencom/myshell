import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import type { AppOAuthProviderStatus } from "@myshell/contracts";
import {
  db,
  decryptSecretValue,
  encryptSecretValue,
  maskSecretValue,
  platformOAuthConfigs,
} from "@myshell/database";

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;

export const OAUTH_STATE_COOKIE_NAME = "oauth_state_nonce";
export const OAUTH_CALLBACK_PATH = "/auth/callback";

export interface AppOAuthProviderConfig {
  appId: string;
  name: string;
  clientIdEnvVar: string;
  clientSecretEnvVar: string;
  authorizeUrl: string;
  tokenUrl: string;
  apiBaseUrl: string;
  scopes: string[];
  scopeSeparator: string;
  tokenAuthStyle: "body" | "basic";
  usePkce?: boolean;
  extraAuthorizeParams?: Record<string, string>;
  setupUrl: string;
}

export const APP_OAUTH_PROVIDERS: Record<string, AppOAuthProviderConfig> = {
  github: {
    appId: "github",
    name: "GitHub",
    clientIdEnvVar: "GITHUB_CLIENT_ID",
    clientSecretEnvVar: "GITHUB_CLIENT_SECRET",
    authorizeUrl: "https://github.com/login/oauth/authorize",
    tokenUrl: "https://github.com/login/oauth/access_token",
    apiBaseUrl: "https://api.github.com",
    scopes: ["repo", "read:user"],
    scopeSeparator: " ",
    tokenAuthStyle: "body",
    setupUrl: "https://github.com/settings/developers",
  },
  gitlab: {
    appId: "gitlab",
    name: "GitLab",
    clientIdEnvVar: "GITLAB_CLIENT_ID",
    clientSecretEnvVar: "GITLAB_CLIENT_SECRET",
    authorizeUrl: "https://gitlab.com/oauth/authorize",
    tokenUrl: "https://gitlab.com/oauth/token",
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
    clientIdEnvVar: "DISCORD_CLIENT_ID",
    clientSecretEnvVar: "DISCORD_CLIENT_SECRET",
    authorizeUrl: "https://discord.com/api/oauth2/authorize",
    tokenUrl: "https://discord.com/api/oauth2/token",
    apiBaseUrl: "https://discord.com/api/v10",
    scopes: ["identify", "guilds"],
    scopeSeparator: " ",
    tokenAuthStyle: "body",
    setupUrl: "https://discord.com/developers/applications",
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

export function getOAuthProviderConfig(appId: string): AppOAuthProviderConfig | undefined {
  return APP_OAUTH_PROVIDERS[appId];
}

export function getAppUrl(): string {
  const raw = process.env["APP_URL"]?.trim() || "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

export function getOAuthRedirectUri(): string {
  return `${getAppUrl()}${OAUTH_CALLBACK_PATH}`;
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

export function getOAuthProviderCredentials(
  provider: AppOAuthProviderConfig,
): { clientId: string; clientSecret: string; source: "database" | "env"; scopesOverride?: string[] } | null {
  const dbRow = readDbOAuthConfigRow(provider.appId);
  if (dbRow) {
    if (!dbRow.enabled) return null;
    try {
      const clientSecret = decryptSecretValue({
        ciphertext: dbRow.clientSecretCiphertext,
        iv: dbRow.clientSecretIv,
        authTag: dbRow.clientSecretAuthTag,
      });
      const scopesOverride = dbRow.scopesOverride
        ? dbRow.scopesOverride
            .split(/[\s,]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
      return {
        clientId: dbRow.clientId,
        clientSecret,
        source: "database",
        ...(scopesOverride && scopesOverride.length > 0 ? { scopesOverride } : {}),
      };
    } catch {
      return null;
    }
  }

  const clientId = process.env[provider.clientIdEnvVar]?.trim();
  const clientSecret = process.env[provider.clientSecretEnvVar]?.trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret, source: "env" };
}

export function listOAuthProviderStatuses(): AppOAuthProviderStatus[] {
  return Object.values(APP_OAUTH_PROVIDERS).map((provider) => {
    const creds = getOAuthProviderCredentials(provider);
    return {
      appId: provider.appId,
      configured: Boolean(creds),
      source: creds?.source ?? "missing",
      clientIdEnvVar: provider.clientIdEnvVar,
      clientSecretEnvVar: provider.clientSecretEnvVar,
      scopes: creds?.scopesOverride ?? provider.scopes,
      callbackPath: OAUTH_CALLBACK_PATH,
      setupUrl: provider.setupUrl,
    };
  });
}

export interface AdminOAuthProviderView {
  appId: string;
  name: string;
  configured: boolean;
  source: "database" | "env" | "missing";
  enabled: boolean;
  clientIdMasked: string | null;
  clientSecretMasked: string | null;
  defaultScopes: string[];
  scopesOverride: string | null;
  clientIdEnvVar: string;
  clientSecretEnvVar: string;
  redirectUri: string;
  setupUrl: string;
  updatedAt: string | null;
}

export function listAdminOAuthProviderConfigs(): AdminOAuthProviderView[] {
  const redirectUri = getOAuthRedirectUri();
  let dbRows: Array<typeof platformOAuthConfigs.$inferSelect> = [];
  try {
    dbRows = db.select().from(platformOAuthConfigs).all();
  } catch {
    dbRows = [];
  }
  const byApp = new Map(dbRows.map((row) => [row.appId, row]));

  return Object.values(APP_OAUTH_PROVIDERS).map((provider) => {
    const dbRow = byApp.get(provider.appId);
    const envId = process.env[provider.clientIdEnvVar]?.trim();
    const envSecret = process.env[provider.clientSecretEnvVar]?.trim();
    const hasEnv = Boolean(envId && envSecret);

    if (dbRow) {
      let decryptable = true;
      try {
        decryptSecretValue({
          ciphertext: dbRow.clientSecretCiphertext,
          iv: dbRow.clientSecretIv,
          authTag: dbRow.clientSecretAuthTag,
        });
      } catch {
        decryptable = false;
      }
      return {
        appId: provider.appId,
        name: provider.name,
        configured: Boolean(dbRow.enabled && decryptable),
        source: "database",
        enabled: Boolean(dbRow.enabled),
        clientIdMasked: maskSecretValue(dbRow.clientId),
        clientSecretMasked: dbRow.clientSecretMasked,
        defaultScopes: provider.scopes,
        scopesOverride: dbRow.scopesOverride ?? null,
        clientIdEnvVar: provider.clientIdEnvVar,
        clientSecretEnvVar: provider.clientSecretEnvVar,
        redirectUri,
        setupUrl: provider.setupUrl,
        updatedAt: dbRow.updatedAt,
      };
    }

    return {
      appId: provider.appId,
      name: provider.name,
      configured: hasEnv,
      source: hasEnv ? "env" : "missing",
      enabled: hasEnv,
      clientIdMasked: envId ? maskSecretValue(envId) : null,
      clientSecretMasked: envSecret ? maskSecretValue(envSecret) : null,
      defaultScopes: provider.scopes,
      scopesOverride: null,
      clientIdEnvVar: provider.clientIdEnvVar,
      clientSecretEnvVar: provider.clientSecretEnvVar,
      redirectUri,
      setupUrl: provider.setupUrl,
      updatedAt: null,
    };
  });
}

export function upsertAdminOAuthProviderConfig(input: {
  actorUid: string;
  appId: string;
  clientId?: string;
  clientSecret?: string;
  scopesOverride?: string;
  enabled?: boolean;
}): AdminOAuthProviderView | null {
  const provider = getOAuthProviderConfig(input.appId);
  if (!provider) return null;

  const existing = readDbOAuthConfigRow(provider.appId);
  const clientId = input.clientId?.trim() || existing?.clientId;
  if (!clientId) {
    throw new Error("oauth-client-id-required");
  }

  let secretPayload:
    | { ciphertext: string; iv: string; authTag: string; maskedHint: string }
    | undefined;
  const rawSecret = input.clientSecret?.trim();
  if (rawSecret) {
    secretPayload = encryptSecretValue(rawSecret);
  } else if (existing) {
    secretPayload = {
      ciphertext: existing.clientSecretCiphertext,
      iv: existing.clientSecretIv,
      authTag: existing.clientSecretAuthTag,
      maskedHint: existing.clientSecretMasked,
    };
  } else {
    throw new Error("oauth-client-secret-required");
  }

  const now = new Date().toISOString();
  const enabled = input.enabled ?? existing?.enabled ?? true;
  const scopesOverride =
    input.scopesOverride !== undefined
      ? input.scopesOverride.trim() || null
      : existing?.scopesOverride ?? null;

  db.insert(platformOAuthConfigs)
    .values({
      appId: provider.appId,
      clientId,
      clientSecretCiphertext: secretPayload.ciphertext,
      clientSecretIv: secretPayload.iv,
      clientSecretAuthTag: secretPayload.authTag,
      clientSecretMasked: secretPayload.maskedHint,
      scopesOverride,
      enabled,
      updatedByUid: input.actorUid,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: platformOAuthConfigs.appId,
      set: {
        clientId,
        clientSecretCiphertext: secretPayload.ciphertext,
        clientSecretIv: secretPayload.iv,
        clientSecretAuthTag: secretPayload.authTag,
        clientSecretMasked: secretPayload.maskedHint,
        scopesOverride,
        enabled,
        updatedByUid: input.actorUid,
        updatedAt: now,
      },
    })
    .run();

  return listAdminOAuthProviderConfigs().find((item) => item.appId === provider.appId) ?? null;
}

export function deleteAdminOAuthProviderConfig(appId: string): boolean {
  const deleted = db
    .delete(platformOAuthConfigs)
    .where(eq(platformOAuthConfigs.appId, appId))
    .returning({ appId: platformOAuthConfigs.appId })
    .all();
  return deleted.length > 0;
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
    appId: input.appId,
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

  // Slack returns HTTP 200 with ok: false on error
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
  const scopes = scopeStr
    ? scopeStr.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)
    : provider.scopes;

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
  const scopes = scopeStr
    ? scopeStr.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)
    : provider.scopes;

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
