import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

const ALL_SCOPES = [
  "devices:read",
  "files:read",
  "files:write",
  "processes:read",
  "browser:read",
  "browser:write",
  "jobs:read",
  "jobs:write",
  "terminal:exec",
  "security:read",
  "services:read",
  "services:invoke",
  "env:read",
  "docker:read",
  "nginx:read",
  "systemctl:read",
];

function resolveOrigin(req: Request): string {
  const protoHeader = req.headers["x-forwarded-proto"];
  const proto =
    typeof protoHeader === "string" ? protoHeader.split(",")[0]?.trim() || "https" : req.protocol;
  const hostHeader = req.headers["x-forwarded-host"] ?? req.headers.host ?? "127.0.0.1:3000";
  const host = typeof hostHeader === "string" ? hostHeader.split(",")[0]?.trim() : "127.0.0.1:3000";
  return `${proto}://${host}`;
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

  @Get(".well-known/oauth-protected-resource/mcp/gw/:slug")
  gatewayProtectedResourceMetadata(@Req() req: Request, @Param("slug") slug: string) {
    const origin = resolveOrigin(req);
    const cleanSlug = /^[a-zA-Z0-9_-]{2,48}$/.test(slug) ? slug : "default";
    return {
      resource: `${origin}/mcp/gw/${cleanSlug}`,
      authorization_servers: [origin],
      scopes_supported: ALL_SCOPES,
      bearer_methods_supported: ["header"],
      resource_documentation: `${origin}/documentation/mcp`,
    };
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
    };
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
    if (codeChallengeMethod && codeChallengeMethod !== "S256") {
      res.status(400).json({ error: "invalid_request", error_description: "S256 PKCE required" });
      return;
    }

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: codeChallenge,
      scope: scope || "devices:read files:read jobs:read security:read",
    });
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
    const scopes = Array.isArray(body.scopes)
      ? body.scopes.filter((s) => ALL_SCOPES.includes(s))
      : ["devices:read", "files:read", "jobs:read", "security:read"];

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
