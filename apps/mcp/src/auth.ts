import {
  getOAuthProtectedResourceMetadataUrl,
  OAuthError,
  OAuthErrorCode,
  requireBearerAuth,
  type OAuthTokenVerifier,
} from "@modelcontextprotocol/server";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { createMyShellMcpHandler } from "./server.js";

export interface JwtVerifierConfig {
  issuer: string;
  jwksUrl: string;
  audience: string;
}

type JwtKeyResolver = Parameters<typeof jwtVerify>[1];

function assertSafeAuthUrl(value: string, label: string): URL {
  const url = new URL(value);
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new Error(label + " must use HTTPS (HTTP is allowed only for localhost development).");
  }
  return url;
}

export function createJwtTokenVerifier(
  config: JwtVerifierConfig,
  jwks?: JwtKeyResolver,
): OAuthTokenVerifier {
  const issuer = assertSafeAuthUrl(config.issuer, "OAuth issuer");
  const jwksUrl = assertSafeAuthUrl(config.jwksUrl, "JWKS URL");
  const audience = assertSafeAuthUrl(config.audience, "MCP audience");
  const keySet = jwks ?? createRemoteJWKSet(jwksUrl);
  return {
    async verifyAccessToken(token) {
      try {
        const { payload } = await jwtVerify(token, keySet, {
          issuer: issuer.href.replace(/\/$/, ""),
          audience: audience.href,
          algorithms: ["RS256", "ES256", "EdDSA"],
        });
        if (typeof payload.sub !== "string" || typeof payload.exp !== "number") {
          throw new Error("JWT must include subject and expiry.");
        }
        const scopeClaim = payload.scope ?? payload.scp ?? payload.scopes;
        const scopes = typeof scopeClaim === "string"
          ? scopeClaim.split(/\s+/).filter(Boolean)
          : Array.isArray(scopeClaim)
            ? scopeClaim.filter((scope): scope is string => typeof scope === "string")
            : [];
        const clientId = typeof payload.client_id === "string" ? payload.client_id : payload.sub;
        return {
          token,
          clientId,
          scopes,
          expiresAt: payload.exp,
          resource: audience,
        };
      } catch {
        throw new OAuthError(OAuthErrorCode.InvalidToken, "The access token is invalid, expired, or not issued for MyShell.");
      }
    },
  };
}

export function protectMcpHandler(
  handler: ReturnType<typeof createMyShellMcpHandler>,
  verifier: OAuthTokenVerifier,
  resourceUrl: URL,
  requiredScopes: string[] = ["myshell:access"],
) {
  const metadataUrl = getOAuthProtectedResourceMetadataUrl(resourceUrl);
  const authorize = requireBearerAuth({
    verifier,
    expectedResource: resourceUrl,
    requiredScopes,
    resourceMetadataUrl: metadataUrl,
  });

  return {
    async fetch(request: Request): Promise<Response> {
      const authInfo = await authorize(request);
      if (authInfo instanceof Response) return authInfo;
      return handler.fetch(request, { authInfo });
    },
    close: () => handler.close(),
  };
}
