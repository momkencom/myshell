import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  db,
  decryptSecretValue,
  encryptSecretValue,
  mcpOAuthConfigs,
  mcpServers,
} from "@myshell/database";
import { fetchDirectService } from "../proxy-transport.js";
import { validateServiceEndpointUrl } from "../proxy-security.js";

export type McpOAuthGrant = "client_credentials" | "authorization_code";

export interface ConfigureMcpOAuthInput {
  userUid: string;
  serverId: string;
  grantType: McpOAuthGrant;
  tokenEndpoint: string;
  clientId: string;
  clientSecret?: string;
  scopes?: string;
  authorizationEndpoint?: string;
  redirectUri?: string;
}

function safeEndpoint(value: string): string {
  const checked = validateServiceEndpointUrl(value, "direct-http");
  if (!checked.ok || checked.url.protocol !== "https:" || checked.url.username || checked.url.password || checked.url.search || checked.url.hash) {
    throw new Error("invalid-mcp-oauth-endpoint");
  }
  return checked.url.toString();
}

function seal(value: string) {
  return encryptSecretValue(value);
}

function open(ciphertext: string | null, iv: string | null, authTag: string | null): string {
  if (!ciphertext || !iv || !authTag) throw new Error("mcp-oauth-secret-unavailable");
  return decryptSecretValue({ ciphertext, iv, authTag });
}

function saveToken(serverId: string, userUid: string, token: string, refreshToken: string | undefined, expiresIn: number | undefined) {
  const access = seal(token);
  const refresh = refreshToken ? seal(refreshToken) : undefined;
  const expiresAt = Number.isFinite(expiresIn) && expiresIn! > 0
    ? new Date(Date.now() + Math.min(expiresIn!, 31_536_000) * 1000).toISOString()
    : null;
  db.update(mcpOAuthConfigs).set({
    accessTokenCiphertext: access.ciphertext,
    accessTokenIv: access.iv,
    accessTokenAuthTag: access.authTag,
    ...(refresh ? {
      refreshTokenCiphertext: refresh.ciphertext,
      refreshTokenIv: refresh.iv,
      refreshTokenAuthTag: refresh.authTag,
    } : {}),
    expiresAt,
    updatedAt: new Date().toISOString(),
  }).where(and(eq(mcpOAuthConfigs.userUid, userUid), eq(mcpOAuthConfigs.serverId, serverId))).run();
}

async function tokenRequest(endpoint: string, body: URLSearchParams, clientId: string, clientSecret?: string) {
  const { response, truncated } = await fetchDirectService(endpoint, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/x-www-form-urlencoded",
      ...(clientSecret ? { authorization: "Basic " + Buffer.from(clientId + ":" + clientSecret).toString("base64") } : {}),
    },
    body: body.toString(),
    maxResponseBytes: 64 * 1024,
    signal: AbortSignal.timeout(15_000),
  });
  if (truncated) throw new Error("mcp-oauth-response-too-large");
  if (!response.ok) throw new Error("mcp-oauth-token-endpoint-" + response.status);
  let payload: unknown;
  try { payload = await response.json(); } catch { throw new Error("mcp-oauth-invalid-token-response"); }
  if (!payload || typeof payload !== "object") throw new Error("mcp-oauth-invalid-token-response");
  const data = payload as Record<string, unknown>;
  if (typeof data.access_token !== "string" || !data.access_token || data.access_token.length > 16_384) {
    throw new Error("mcp-oauth-access-token-missing");
  }
  if (data.token_type && String(data.token_type).toLowerCase() !== "bearer") {
    throw new Error("mcp-oauth-token-type-unsupported");
  }
  return {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === "string" ? data.refresh_token : undefined,
    expiresIn: typeof data.expires_in === "number" ? data.expires_in : undefined,
  };
}

export function configureMcpOAuth(input: ConfigureMcpOAuthInput) {
  const server = db.select({ id: mcpServers.id }).from(mcpServers)
    .where(and(eq(mcpServers.id, input.serverId), eq(mcpServers.userUid, input.userUid))).get();
  if (!server) throw new Error("mcp-server-not-found");
  if (input.grantType !== "client_credentials" && input.grantType !== "authorization_code") {
    throw new Error("unsupported-mcp-oauth-grant");
  }
  if (input.grantType === "authorization_code" && (!input.authorizationEndpoint || !input.redirectUri)) {
    throw new Error("mcp-oauth-authorization-endpoint-and-redirect-required");
  }
  if (!input.clientId.trim() || input.clientId.length > 512 || (input.clientSecret && input.clientSecret.length > 16_384) || (input.grantType === "client_credentials" && !input.clientSecret)) {
    throw new Error("invalid-mcp-oauth-client-credentials");
  }
  const tokenEndpoint = safeEndpoint(input.tokenEndpoint);
  const authorizationEndpoint = input.authorizationEndpoint ? safeEndpoint(input.authorizationEndpoint) : null;
  const redirectUri = input.redirectUri ? new URL(input.redirectUri).toString() : null;
  if (redirectUri && ((new URL(redirectUri).protocol !== "https:" && new URL(redirectUri).hostname !== "localhost") || new URL(redirectUri).username || new URL(redirectUri).password || new URL(redirectUri).hash)) {
    throw new Error("invalid-mcp-oauth-redirect-uri");
  }
  const secret = input.clientSecret ? seal(input.clientSecret) : null;
  const now = new Date().toISOString();
  db.insert(mcpOAuthConfigs).values({
    serverId: input.serverId,
    userUid: input.userUid,
    grantType: input.grantType,
    tokenEndpoint,
    authorizationEndpoint,
    clientId: input.clientId.trim(),
    clientSecretCiphertext: secret?.ciphertext ?? null,
    clientSecretIv: secret?.iv ?? null,
    clientSecretAuthTag: secret?.authTag ?? null,
    scopes: (input.scopes ?? "").trim(),
    redirectUri,
    createdAt: now,
    updatedAt: now,
  }).onConflictDoUpdate({
    target: mcpOAuthConfigs.serverId,
    set: {
      grantType: input.grantType,
      tokenEndpoint,
      authorizationEndpoint,
      clientId: input.clientId.trim(),
      clientSecretCiphertext: secret?.ciphertext ?? null,
      clientSecretIv: secret?.iv ?? null,
      clientSecretAuthTag: secret?.authTag ?? null,
      scopes: (input.scopes ?? "").trim(),
      redirectUri,
      accessTokenCiphertext: null,
      accessTokenIv: null,
      accessTokenAuthTag: null,
      refreshTokenCiphertext: null,
      refreshTokenIv: null,
      refreshTokenAuthTag: null,
      expiresAt: null,
      stateHash: null,
      codeVerifierCiphertext: null,
      codeVerifierIv: null,
      codeVerifierAuthTag: null,
      updatedAt: now,
    },
  }).run();
  return { serverId: input.serverId, grantType: input.grantType, configured: true };
}

export function beginMcpOAuthAuthorization(userUid: string, serverId: string) {
  const config = db.select().from(mcpOAuthConfigs)
    .where(and(eq(mcpOAuthConfigs.userUid, userUid), eq(mcpOAuthConfigs.serverId, serverId))).get();
  if (!config || config.grantType !== "authorization_code" || !config.authorizationEndpoint || !config.redirectUri) {
    throw new Error("mcp-oauth-authorization-not-configured");
  }
  const state = crypto.randomBytes(32).toString("base64url");
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const encrypted = seal(verifier);
  db.update(mcpOAuthConfigs).set({
    stateHash: crypto.createHash("sha256").update(state).digest("hex"),
    codeVerifierCiphertext: encrypted.ciphertext,
    codeVerifierIv: encrypted.iv,
    codeVerifierAuthTag: encrypted.authTag,
    updatedAt: new Date().toISOString(),
  }).where(and(eq(mcpOAuthConfigs.userUid, userUid), eq(mcpOAuthConfigs.serverId, serverId))).run();
  const url = new URL(config.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  const callbackUri = new URL(config.redirectUri);
  callbackUri.searchParams.set("serverId", serverId);
  url.searchParams.set("redirect_uri", callbackUri.toString());
  if (config.scopes) url.searchParams.set("scope", config.scopes);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return { authorizationUrl: url.toString() };
}

export async function completeMcpOAuthAuthorization(serverId: string, code: string, state: string) {
  if (!code || code.length > 4096 || !state || state.length > 256) throw new Error("invalid-mcp-oauth-callback");
  const config = db.select().from(mcpOAuthConfigs).where(eq(mcpOAuthConfigs.serverId, serverId)).get();
  const stateHash = crypto.createHash("sha256").update(state).digest("hex");
  if (!config || config.grantType !== "authorization_code" || !config.stateHash ||
      !crypto.timingSafeEqual(Buffer.from(stateHash), Buffer.from(config.stateHash)) ||
      !Number.isFinite(Date.parse(config.updatedAt)) || Date.now() - Date.parse(config.updatedAt) > 10 * 60_000) {
    throw new Error("mcp-oauth-state-invalid");
  }
  const consumed = db.update(mcpOAuthConfigs).set({ stateHash: null, updatedAt: new Date().toISOString() })
    .where(and(eq(mcpOAuthConfigs.serverId, serverId), eq(mcpOAuthConfigs.stateHash, stateHash))).run();
  if (consumed.changes !== 1) throw new Error("mcp-oauth-state-invalid");
  const verifier = open(config.codeVerifierCiphertext, config.codeVerifierIv, config.codeVerifierAuthTag);
  const clientSecret = config.clientSecretCiphertext ? open(config.clientSecretCiphertext, config.clientSecretIv, config.clientSecretAuthTag) : undefined;
  const token = await tokenRequest(config.tokenEndpoint, new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: (() => { const callback = new URL(config.redirectUri ?? ""); callback.searchParams.set("serverId", serverId); return callback.toString(); })(),
    code_verifier: verifier,
    ...(!clientSecret ? { client_id: config.clientId } : {}),
  }), config.clientId, clientSecret);
  saveToken(config.serverId, config.userUid, token.accessToken, token.refreshToken, token.expiresIn);
  db.update(mcpOAuthConfigs).set({ codeVerifierCiphertext: null, codeVerifierIv: null, codeVerifierAuthTag: null })
    .where(eq(mcpOAuthConfigs.serverId, serverId)).run();
  return { connected: true };
}

export async function getMcpOAuthAccessToken(userUid: string, serverId: string): Promise<string> {
  const config = db.select().from(mcpOAuthConfigs)
    .where(and(eq(mcpOAuthConfigs.userUid, userUid), eq(mcpOAuthConfigs.serverId, serverId))).get();
  if (!config) throw new Error("mcp-oauth-config-not-found");
  const clientSecret = config.clientSecretCiphertext
    ? open(config.clientSecretCiphertext, config.clientSecretIv, config.clientSecretAuthTag)
    : undefined;

  if (config.grantType === "client_credentials") {
    if (config.expiresAt && Date.parse(config.expiresAt) > Date.now() + 60_000 &&
        config.accessTokenCiphertext && config.accessTokenIv && config.accessTokenAuthTag) {
      return open(config.accessTokenCiphertext, config.accessTokenIv, config.accessTokenAuthTag);
    }
    const token = await tokenRequest(config.tokenEndpoint, new URLSearchParams({
      grant_type: "client_credentials",
      ...(config.scopes ? { scope: config.scopes } : {}),
    }), config.clientId, clientSecret);
    saveToken(serverId, userUid, token.accessToken, token.refreshToken, token.expiresIn);
    return token.accessToken;
  }

  if (config.expiresAt && Date.parse(config.expiresAt) <= Date.now() + 60_000 &&
      config.refreshTokenCiphertext && config.refreshTokenIv && config.refreshTokenAuthTag) {
    const refreshToken = open(config.refreshTokenCiphertext, config.refreshTokenIv, config.refreshTokenAuthTag);
    const token = await tokenRequest(config.tokenEndpoint, new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      ...(!clientSecret ? { client_id: config.clientId } : {}),
    }), config.clientId, clientSecret);
    saveToken(serverId, userUid, token.accessToken, token.refreshToken ?? refreshToken, token.expiresIn);
    return token.accessToken;
  }
  if (config.expiresAt && Date.parse(config.expiresAt) <= Date.now()) {
    throw new Error("mcp-oauth-token-expired");
  }
  return open(config.accessTokenCiphertext, config.accessTokenIv, config.accessTokenAuthTag);
}
