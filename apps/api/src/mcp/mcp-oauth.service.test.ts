import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchDirectServiceMock } = vi.hoisted(() => ({ fetchDirectServiceMock: vi.fn() }));
vi.mock("../proxy-transport.js", () => ({ fetchDirectService: fetchDirectServiceMock }));
import { db, mcpOAuthConfigs, registerMcpServer, users } from "@myshell/database";
import {
  beginMcpOAuthAuthorization,
  completeMcpOAuthAuthorization,
  configureMcpOAuth,
  getMcpOAuthAccessToken,
} from "./mcp-oauth.service.js";

const uid = "mcp-upstream-oauth-user";

beforeEach(() => {
  process.env["MYSHELL_VAULT_KEY"] ??= "test-mcp-oauth-vault-key";
  fetchDirectServiceMock.mockReset();
  db.insert(users).values({ uid, email: uid + "@example.test" }).onConflictDoNothing().run();
});

describe("per-server MCP OAuth configuration", () => {
  it("stores the client secret encrypted and binds the config to its owner and server", () => {
    const server = registerMcpServer({
      userUid: uid,
      name: "oauth-client-credentials",
      transport: "streamable-http",
      endpoint: "https://mcp.example.test/mcp",
    })!;
    configureMcpOAuth({
      userUid: uid,
      serverId: server.id,
      grantType: "client_credentials",
      tokenEndpoint: "https://identity.example.test/oauth/token",
      clientId: "client-123",
      clientSecret: "secret-value-not-stored-in-plain-text",
      scopes: "tools.read tools.write",
    });
    const config = db.select().from(mcpOAuthConfigs).all().find((row) => row.serverId === server.id);
    expect(config?.userUid).toBe(uid);
    expect(config?.clientSecretCiphertext).not.toBe("secret-value-not-stored-in-plain-text");
    expect(config?.clientSecretCiphertext).toBeTruthy();
    expect(config?.clientSecretIv).toBeTruthy();
    expect(config?.clientSecretAuthTag).toBeTruthy();
  });

  it("creates an S256 PKCE authorization request with a one-time state", () => {
    const server = registerMcpServer({
      userUid: uid,
      name: "oauth-authorization-code",
      transport: "streamable-http",
      endpoint: "https://mcp.example.test/mcp",
    })!;
    configureMcpOAuth({
      userUid: uid,
      serverId: server.id,
      grantType: "authorization_code",
      tokenEndpoint: "https://identity.example.test/oauth/token",
      authorizationEndpoint: "https://identity.example.test/oauth/authorize",
      redirectUri: "https://shell.example.test/v1/mcp/oauth/callback",
      clientId: "client-123",
      clientSecret: "secret-value",
      scopes: "tools.read",
    });
    const result = beginMcpOAuthAuthorization(uid, server.id);
    const url = new URL(result.authorizationUrl);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get("state")).toBeTruthy();
    expect(url.searchParams.get("redirect_uri")).toBe("https://shell.example.test/v1/mcp/oauth/callback");
  });

  it("exchanges a PKCE code once and rejects state replay", async () => {
    const server = registerMcpServer({
      userUid: uid,
      name: "oauth-pkce-callback",
      transport: "streamable-http",
      endpoint: "https://mcp.example.test/mcp",
    })!;
    configureMcpOAuth({
      userUid: uid,
      serverId: server.id,
      grantType: "authorization_code",
      tokenEndpoint: "https://identity.example.test/oauth/token",
      authorizationEndpoint: "https://identity.example.test/oauth/authorize",
      redirectUri: "https://shell.example.test/v1/mcp/oauth/callback",
      clientId: "client-123",
      clientSecret: "secret-value",
    });
    const authorization = await beginMcpOAuthAuthorization(uid, server.id);
    const state = new URL(authorization.authorizationUrl).searchParams.get("state")!;
    fetchDirectServiceMock.mockResolvedValue({
      response: new Response(JSON.stringify({ access_token: "pkce-access-token", refresh_token: "pkce-refresh-token", expires_in: 1800 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
      truncated: false,
    });
    await expect(completeMcpOAuthAuthorization("authorization-code", state)).resolves.toEqual({ connected: true });
    await expect(completeMcpOAuthAuthorization("authorization-code", state)).rejects.toThrow("mcp-oauth-state-invalid");
    expect(fetchDirectServiceMock).toHaveBeenCalledOnce();
  });

  it("uses client_secret_basic and reuses a cached client-credentials token", async () => {
    const server = registerMcpServer({
      userUid: uid,
      name: "oauth-token-cache",
      transport: "streamable-http",
      endpoint: "https://mcp.example.test/mcp",
    })!;
    configureMcpOAuth({
      userUid: uid,
      serverId: server.id,
      grantType: "client_credentials",
      tokenEndpoint: "https://identity.example.test/oauth/token",
      clientId: "client:123",
      clientSecret: "secret+value",
    });
    fetchDirectServiceMock.mockResolvedValue({
      response: new Response(JSON.stringify({ access_token: "access-token-value", token_type: "Bearer", expires_in: 3600 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
      truncated: false,
    });
    await expect(getMcpOAuthAccessToken(uid, server.id)).resolves.toBe("access-token-value");
    await expect(getMcpOAuthAccessToken(uid, server.id)).resolves.toBe("access-token-value");
    expect(fetchDirectServiceMock).toHaveBeenCalledOnce();
    const request = fetchDirectServiceMock.mock.calls[0]?.[1] as { headers: Record<string, string>; body: string };
    const encodedClientId = new URLSearchParams([["v", "client:123"]]).toString().slice(2);
    const encodedClientSecret = new URLSearchParams([["v", "secret+value"]]).toString().slice(2);
    expect(request.headers.authorization).toBe("Basic " + Buffer.from(encodedClientId + ":" + encodedClientSecret).toString("base64"));
    expect(request.body).toContain("grant_type=client_credentials");
    expect(request.body).not.toContain("secret+value");
  });

  it("rejects OAuth configuration for another workspace's server", () => {
    const server = registerMcpServer({
      userUid: uid,
      name: "oauth-tenant-boundary",
      transport: "streamable-http",
      endpoint: "https://mcp.example.test/mcp",
    })!;
    expect(() => configureMcpOAuth({
      userUid: "different-workspace",
      serverId: server.id,
      grantType: "client_credentials",
      tokenEndpoint: "https://identity.example.test/oauth/token",
      clientId: "client-123",
      clientSecret: "secret-value",
    })).toThrow("mcp-server-not-found");
  });
});
