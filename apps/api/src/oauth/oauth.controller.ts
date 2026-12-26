import crypto from "node:crypto";
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Request, Response } from "express";
import type { TrustLevel } from "@myshell/contracts";
import { filterAllowedMcpScopes, isValidTrustLevel } from "@myshell/security";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import {
  getMcpScopeCatalogMetadata,
  MCP_SUPPORTED_SCOPES,
} from "../mcp/mcp-http.handler.js";
import { MyShellStore } from "../store/myshell.store.js";

const ALL_SCOPES = [...MCP_SUPPORTED_SCOPES];
const LOCAL_PKCE_TTL_MS = 10 * 60_000;
const MAX_LOCAL_PKCE_ENTRIES = 200;

interface PendingLocalPkce {
  uid: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeVerifier: string;
  requestedScopes: string[];
  expiresAtMs: number;
}

const pendingLocalPkce = new Map<string, PendingLocalPkce>();

function pruneExpiredLocalPkce(nowMs = Date.now()): void {
  for (const [key, entry] of pendingLocalPkce.entries()) {
    if (entry.expiresAtMs <= nowMs) {
      pendingLocalPkce.delete(key);
    }
  }
  while (pendingLocalPkce.size >= MAX_LOCAL_PKCE_ENTRIES) {
    const oldest = pendingLocalPkce.keys().next().value;
    if (oldest === undefined) break;
    pendingLocalPkce.delete(oldest);
  }
}

function resolveOrigin(req: Request): string {
  const protoHeader = req.headers["x-forwarded-proto"];
  const proto =
    typeof protoHeader === "string" ? protoHeader.split(",")[0]?.trim() || "https" : req.protocol;
  const hostHeader = req.headers["x-forwarded-host"] ?? req.headers.host ?? "127.0.0.1:3000";
  const host = typeof hostHeader === "string" ? hostHeader.split(",")[0]?.trim() : "127.0.0.1:3000";
  return `${proto}://${host}`;
}

function resolveOAuthScopes(raw: unknown, defaultAll: boolean): string[] {
  if (raw === undefined && defaultAll) return [...ALL_SCOPES];
  let values: unknown[];
  if (typeof raw === "string") {
    values = raw.trim() ? raw.trim().split(/[\\s,]+/).filter(Boolean) : [];
  } else if (Array.isArray(raw)) {
    values = raw;
  } else {
    throw new BadRequestException({ error: "invalid-scope-request" });
  }
  if (values.length === 0) throw new BadRequestException({ error: "unsupported-scope" });
  if (values.some((value) => typeof value !== "string" || !value.trim())) {
    throw new BadRequestException({ error: "invalid-scope-request" });
  }
  const requested = [...new Set((values as string[]).map((value) => value.trim()))];
  const allowed = filterAllowedMcpScopes(requested);
  if (allowed.length !== requested.length) {
    throw new BadRequestException({
      error: "unsupported-scope",
      error_description: "Every requested scope must be supported",
    });
  }
  return allowed;
}

function isAllowedRedirectUri(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    if (parsed.protocol === "https:") return true;
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

@Controller()
export class OAuthController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get(".well-known/oauth-protected-resource")
  protectedResourceMetadata(@Req() req: Request) {
    const origin = resolveOrigin(req);
    return {
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      scopes_supported: ALL_SCOPES,
      bearer_methods_supported: ["header"],
      resource_documentation: `${origin}/documentation/mcp`,
    };
  }

  @Get(".well-known/oauth-protected-resource/mcp")
  mcpProtectedResourceMetadata(@Req() req: Request) {
    return this.protectedResourceMetadata(req);
  }

  @Get(".well-known/oauth-authorization-server")
  authorizationServerMetadata(@Req() req: Request) {
    const origin = resolveOrigin(req);
    return {
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      scopes_supported: ALL_SCOPES,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      service_documentation: `${origin}/documentation/mcp`,
      ui_locales_supported: ["en", "ar"],
    };
  }

  @Get("v1/oauth/scopes")
  getSupportedScopes() {
    return getMcpScopeCatalogMetadata();
  }

  @Post("oauth/register")
  @HttpCode(201)
  async registerClient(
    @Body()
    body: {
      client_name?: string;
      redirect_uris?: unknown;
    },
  ) {
    const rawUris = Array.isArray(body?.redirect_uris) ? body.redirect_uris : [];
    const validUris = rawUris.filter(
      (u): u is string => typeof u === "string" && isAllowedRedirectUri(u),
    );
    if (validUris.length === 0 || validUris.length !== rawUris.length) {
      throw new BadRequestException({
        error: "invalid_redirect_uri",
        error_description: "All redirect_uris must be valid https:// or localhost http:// URLs",
      });
    }

    const registered = await this.store.registerOAuthClient({
      clientName: typeof body?.client_name === "string" ? body.client_name : "MCP Client",
      redirectUris: validUris,
    });
    return {
      ...registered,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code"],
      response_types: ["code"],
    };
  }

  @Get("oauth/authorize")
  authorizeRedirect(
    @Query("client_id") clientId: string | undefined,
    @Query("redirect_uri") redirectUri: string | undefined,
    @Query("response_type") responseType: string | undefined,
    @Query("scope") scope: string | undefined,
    @Query("state") state: string | undefined,
    @Query("code_challenge") codeChallenge: string | undefined,
    @Query("code_challenge_method") codeChallengeMethod: string | undefined,
    @Res() res: Response,
  ) {
    if (!clientId || !redirectUri || !codeChallenge || responseType !== "code") {
      res.status(400).json({ error: "invalid_request" });
      return;
    }
    if (!isAllowedRedirectUri(redirectUri)) {
      res.status(400).json({ error: "invalid_request", error_description: "Invalid redirect_uri" });
      return;
    }
    if (codeChallengeMethod !== "S256") {
      res.status(400).json({ error: "invalid_request", error_description: "S256 PKCE required" });
      return;
    }

    let effectiveScopes: string[];
    try {
      effectiveScopes = resolveOAuthScopes(scope, true);
    } catch {
      res.status(400).json({ error: "invalid_scope", error_description: "Requested scopes are invalid or unsupported" });
      return;
    }

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: codeChallenge,
      scope: effectiveScopes.join(" "),
    });
    if (scope && scope.trim()) {
      params.set("requested_scope", scope.trim().slice(0, 512));
    }
    if (state) params.set("state", state);
    res.redirect(302, `/oauth/consent?${params.toString()}`);
  }

  @Get("v1/oauth/client-info")
  async getClientInfo(@Query("client_id") clientId: string | undefined) {
    if (!clientId) throw new BadRequestException({ error: "client_id-required" });
    const client = await this.store.getOAuthClient(clientId);
    if (!client) throw new BadRequestException({ error: "invalid-client" });
    return { clientName: client.clientName, redirectUris: client.redirectUris };
  }

  @UseGuards(LocalSessionGuard)
  @Post("v1/oauth/local-client/start")
  async startLocalClientOAuth(
    @CurrentUid() uid: string,
    @Req() req: Request,
    @Body()
    body: {
      clientName?: string;
      scopes?: unknown;
    },
  ) {
    const origin = resolveOrigin(req);
    const redirectUri = `${origin}/oauth/callback`;
    if (!isAllowedRedirectUri(redirectUri)) {
      throw new BadRequestException({ error: "invalid-origin-redirect" });
    }
    const rawName = typeof body?.clientName === "string" ? body.clientName.trim() : "";
    const clientName = (rawName || "MyShell Local MCP Client").slice(0, 80);

    const scopes = resolveOAuthScopes(body?.scopes, true);

    const registered = await this.store.registerOAuthClient({
      clientName,
      redirectUris: [redirectUri],
    });

    const state = crypto.randomBytes(24).toString("base64url");
    const codeVerifier = crypto.randomBytes(32).toString("base64url");
    const codeChallenge = crypto
      .createHash("sha256")
      .update(codeVerifier)
      .digest("base64url");

    pruneExpiredLocalPkce();
    pendingLocalPkce.set(state, {
      uid,
      clientId: registered.client_id,
      clientName: registered.client_name,
      redirectUri,
      codeVerifier,
      requestedScopes: scopes,
      expiresAtMs: Date.now() + LOCAL_PKCE_TTL_MS,
    });

    const authParams = new URLSearchParams({
      client_id: registered.client_id,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: scopes.join(" "),
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
    });

    return {
      authorizeUrl: `/oauth/authorize?${authParams.toString()}`,
      clientId: registered.client_id,
      clientName: registered.client_name,
      redirectUri,
      state,
      requestedScopes: scopes,
    };
  }

  @UseGuards(LocalSessionGuard)
  @Post("v1/oauth/local-client/exchange")
  async exchangeLocalClientOAuth(
    @CurrentUid() uid: string,
    @Body()
    body: {
      code?: string;
      state?: string;
    },
  ) {
    const code = typeof body?.code === "string" ? body.code.trim() : "";
    const state = typeof body?.state === "string" ? body.state.trim() : "";
    if (!code || !state) {
      throw new BadRequestException({ error: "code-and-state-required" });
    }

    const pending = pendingLocalPkce.get(state);
    if (!pending) {
      throw new BadRequestException({ error: "invalid-or-expired-oauth-state" });
    }
    pendingLocalPkce.delete(state);

    if (pending.uid !== uid || pending.expiresAtMs <= Date.now()) {
      throw new BadRequestException({ error: "invalid-or-expired-oauth-state" });
    }

    const result = await this.store.exchangeOAuthCode({
      code,
      clientId: pending.clientId,
      redirectUri: pending.redirectUri,
      codeVerifier: pending.codeVerifier,
    });
    if ("error" in result) {
      throw new BadRequestException(result);
    }

    const extended = result as typeof result & {
      token_id?: string;
      trust_level?: TrustLevel | null;
    };

    return {
      accessToken: result.access_token,
      tokenType: result.token_type,
      expiresIn: result.expires_in,
      scope: result.scope,
      grantedScopes: result.scope.split(/\s+/).filter(Boolean),
      clientId: pending.clientId,
      clientName: pending.clientName,
      connectedAt: new Date().toISOString(),
      ...(extended.token_id ? { tokenId: extended.token_id } : {}),
      ...(extended.trust_level !== undefined ? { trustLevel: extended.trust_level } : {}),
    };
  }

  @UseGuards(LocalSessionGuard)
  @Patch("v1/oauth/local-client/trust")
  async updateLocalClientTrust(
    @CurrentUid() uid: string,
    @Body()
    body: {
      tokenId?: string;
      accessToken?: string;
      trustLevel?: TrustLevel | null;
    },
  ) {
    const raw = body?.trustLevel;
    if (raw !== null && raw !== undefined && !isValidTrustLevel(raw)) {
      throw new BadRequestException({ error: "invalid-trust-level" });
    }
    const level = raw === undefined ? null : raw;
    let updated;
    if (typeof body?.tokenId === "string" && body.tokenId.trim()) {
      updated = await this.store.updateMcpTokenTrustLevel(uid, body.tokenId.trim(), level);
    } else if (typeof body?.accessToken === "string" && body.accessToken.trim()) {
      updated = await this.store.updateMcpTokenTrustLevelByRawToken(
        uid,
        body.accessToken.trim(),
        level,
      );
    } else {
      throw new BadRequestException({ error: "token-identifier-required" });
    }
    if (!updated) {
      throw new NotFoundException({ error: "token-not-found" });
    }
    return { ok: true, id: updated.id, token: updated, trustLevel: updated.trustLevel ?? null };
  }

  @UseGuards(LocalSessionGuard)
  @Post("v1/oauth/consent")
  async approveConsent(
    @CurrentUid() uid: string,
    @Body()
    body: {
      clientId?: string;
      redirectUri?: string;
      scopes?: string[];
      codeChallenge?: string;
      state?: string;
    },
  ) {
    if (!body?.clientId || !body?.redirectUri || !body?.codeChallenge) {
      throw new BadRequestException({ error: "invalid-consent-payload" });
    }
    if (!isAllowedRedirectUri(body.redirectUri)) {
      throw new BadRequestException({ error: "invalid-redirect-uri" });
    }
    const scopes = resolveOAuthScopes(body.scopes, true);

    const issued = await this.store.issueOAuthAuthorizationCode(uid, {
      clientId: body.clientId,
      redirectUri: body.redirectUri,
      scopes,
      codeChallenge: body.codeChallenge,
    });
    if (!issued.code) {
      throw new BadRequestException({ error: issued.error ?? "code-issue-failed" });
    }

    const target = new URL(body.redirectUri);
    target.searchParams.set("code", issued.code);
    if (body.state) target.searchParams.set("state", body.state);
    return { redirectTo: target.toString() };
  }

  @Post("oauth/token")
  @HttpCode(200)
  async exchangeToken(
    @Body()
    body: {
      grant_type?: string;
      code?: string;
      client_id?: string;
      redirect_uri?: string;
      code_verifier?: string;
    },
  ) {
    if (
      body?.grant_type !== "authorization_code" ||
      !body?.code ||
      !body?.client_id ||
      !body?.redirect_uri ||
      !body?.code_verifier
    ) {
      throw new BadRequestException({ error: "invalid_request" });
    }
    const result = await this.store.exchangeOAuthCode({
      code: body.code,
      clientId: body.client_id,
      redirectUri: body.redirect_uri,
      codeVerifier: body.code_verifier,
    });
    if ("error" in result) {
      throw new BadRequestException(result);
    }
    return result;
  }
}
