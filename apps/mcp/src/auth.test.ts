import { afterEach, describe, expect, it } from "vitest";
import { OAuthError, OAuthErrorCode, type OAuthTokenVerifier } from "@modelcontextprotocol/server";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { createMyShellMcpHandler } from "./server.js";
import { createJwtTokenVerifier, protectMcpHandler } from "./auth.js";

const resource = new URL("https://api.myshell.test/mcp");
const handlers: Array<ReturnType<typeof protectMcpHandler>> = [];
function protectedHandler(verifier: OAuthTokenVerifier) {
  const handler = protectMcpHandler(createMyShellMcpHandler(), verifier, resource);
  handlers.push(handler);
  return handler;
}
afterEach(async () => {
  await Promise.all(handlers.splice(0).map((handler) => handler.close()));
});

describe("MCP bearer authentication", () => {
  it("returns an OAuth resource challenge when the bearer token is missing", async () => {
    const handler = protectedHandler({ verifyAccessToken: async () => { throw new OAuthError(OAuthErrorCode.InvalidToken, "invalid token"); } });
    const response = await handler.fetch(new Request(resource, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("resource_metadata=");
  });

  it("rejects tokens that do not carry the required scope", async () => {
    const handler = protectedHandler({
      verifyAccessToken: async (token) => ({ token, clientId: "test-client", scopes: [], expiresAt: Math.floor(Date.now() / 1000) + 60, resource })
    });
    const response = await handler.fetch(new Request(resource, { method: "POST", headers: { authorization: "Bearer valid", "content-type": "application/json" }, body: "{}" }));
    expect(response.status).toBe(403);
  });

  it("rejects tokens issued for a different MCP resource", async () => {
    const handler = protectedHandler({
      verifyAccessToken: async (token) => ({ token, clientId: "test-client", scopes: ["myshell:access"], expiresAt: Math.floor(Date.now() / 1000) + 60, resource: new URL("https://other.example/mcp") })
    });
    const response = await handler.fetch(new Request(resource, { method: "POST", headers: { authorization: "Bearer valid", "content-type": "application/json" }, body: "{}" }));
    expect(response.status).toBe(401);
  });

  it("passes a verified scoped token to the MCP handler", async () => {
    const handler = protectedHandler({
      verifyAccessToken: async (token) => ({ token, clientId: "test-client", scopes: ["myshell:access"], expiresAt: Math.floor(Date.now() / 1000) + 60, resource })
    });
    const response = await handler.fetch(new Request(resource, {
      method: "POST",
      headers: { authorization: "Bearer valid", "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })
    }));
    expect(response.status).toBe(200);
    const raw = await response.text();
    const dataLine = raw.split("\n").find((line) => line.startsWith("data:"));
    const body = JSON.parse(dataLine ? dataLine.slice(5).trim() : raw) as { result?: { tools?: Array<{ name: string }> } };
    expect(body.result?.tools?.map((tool) => tool.name)).toContain("myshell_status");
  });

  it("verifies JWT signature, issuer, expiry, audience and scope from a JWKS", async () => {
    const issuer = "https://auth.myshell.test";
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const publicJwk = await exportJWK(publicKey);
    publicJwk.kid = "myshell-test-key";
    publicJwk.alg = "RS256";
    publicJwk.use = "sig";
    const localJwks = createLocalJWKSet({ keys: [publicJwk] });
    const verifier = createJwtTokenVerifier({
      issuer,
      jwksUrl: issuer + "/.well-known/jwks.json",
      audience: resource.href,
    }, localJwks);
    const token = await new SignJWT({ scope: "myshell:access", client_id: "test-client" })
      .setProtectedHeader({ alg: "RS256", kid: "myshell-test-key" })
      .setIssuer(issuer)
      .setAudience(resource.href)
      .setSubject("test-user")
      .setExpirationTime("2m")
      .sign(privateKey);

    const verified = await verifier.verifyAccessToken(token);
    expect(verified.clientId).toBe("test-client");
    expect(verified.scopes).toContain("myshell:access");
    expect(verified.resource?.href).toBe(resource.href);
    expect(verified.expiresAt).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });
});
