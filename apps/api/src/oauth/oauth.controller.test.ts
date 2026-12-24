import { describe, expect, it, vi } from "vitest";
import type { Request } from "express";
import { BadRequestException } from "@nestjs/common";
import { OAuthController } from "./oauth.controller.js";
import { MCP_SUPPORTED_SCOPES } from "../mcp/mcp-http.handler.js";
import type { MyShellStore } from "../store/myshell.store.js";

function controllerWithStore() {
  const issueOAuthAuthorizationCode = vi.fn().mockResolvedValue({ code: "authorization-code" });
  const store = { issueOAuthAuthorizationCode } as unknown as MyShellStore;
  return { controller: new OAuthController(store), issueOAuthAuthorizationCode };
}

describe("MCP OAuth resource metadata and scopes", () => {
  it("publishes the MCP resource-specific metadata with least-privilege scopes", () => {
    const { controller } = controllerWithStore();
    const req = {
      protocol: "https",
      headers: { host: "shell.momken.com" },
    } as unknown as Request;
    expect(controller.mcpProtectedResourceMetadata(req)).toMatchObject({
      resource: "https://shell.momken.com/mcp",
      scopes_supported: [...MCP_SUPPORTED_SCOPES],
      bearer_methods_supported: ["header"],
    });
  });

  it("defaults consent to the supported least-privilege MCP scopes", async () => {
    const { controller, issueOAuthAuthorizationCode } = controllerWithStore();
    await controller.approveConsent("user-a", {
      clientId: "client-a",
      redirectUri: "https://client.example/callback",
      codeChallenge: "pkce-challenge",
    });
    expect(issueOAuthAuthorizationCode).toHaveBeenCalledWith("user-a", expect.objectContaining({
      scopes: [...MCP_SUPPORTED_SCOPES],
    }));
  });

  it("does not issue a token when consent contains no supported scope", async () => {
    const { controller, issueOAuthAuthorizationCode } = controllerWithStore();
    await expect(controller.approveConsent("user-a", {
      clientId: "client-a",
      redirectUri: "https://client.example/callback",
      codeChallenge: "pkce-challenge",
      scopes: ["jobs:write", "services:invoke"],
    })).rejects.toThrow(BadRequestException);
    expect(issueOAuthAuthorizationCode).not.toHaveBeenCalled();
  });

  it("drops unsafe legacy scopes and grants only supported scopes", async () => {
    const { controller, issueOAuthAuthorizationCode } = controllerWithStore();
    await controller.approveConsent("user-a", {
      clientId: "client-a",
      redirectUri: "https://client.example/callback",
      codeChallenge: "pkce-challenge",
      scopes: ["devices:read", "jobs:read", "services:read", "shell:exec"],
    });
    expect(issueOAuthAuthorizationCode).toHaveBeenCalledWith("user-a", expect.objectContaining({
      scopes: ["devices:read", "jobs:read"],
    }));
  });

  it("publishes full 25-scope and 130-tool metadata via getSupportedScopes", () => {
    const { controller } = controllerWithStore();
    const meta = controller.getSupportedScopes();
    expect(meta.totalTools).toBe(130);
    expect(meta.scopes.length).toBe(MCP_SUPPORTED_SCOPES.length);
  });

  it("falls back to all MCP scopes when /oauth/authorize receives empty or unknown scopes", () => {
    const { controller } = controllerWithStore();
    let redirectedUrl = "";
    let statusCode = 200;
    const res = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json: vi.fn(),
      redirect: (_code: number, url: string) => {
        redirectedUrl = url;
      },
    } as unknown as import("express").Response;

    controller.authorizeRedirect(
      "client-1",
      "https://client.example/cb",
      "code",
      "openid profile",
      "st-1",
      "challenge-1",
      "S256",
      res,
    );

    expect(statusCode).toBe(200);
    const parsed = new URL(`https://example.com${redirectedUrl}`);
    expect(parsed.pathname).toBe("/oauth/consent");
    expect(parsed.searchParams.get("scope")?.split(" ").length).toBe(MCP_SUPPORTED_SCOPES.length);
  });

  it("completes single-use local-client PKCE S256 start -> consent -> exchange flow", async () => {
    const registerOAuthClient = vi.fn().mockResolvedValue({
      client_id: "local-client-1",
      client_name: "MyShell Local MCP Client",
      redirect_uris: ["https://myshell.example/oauth/callback"],
    });
    const issueOAuthAuthorizationCode = vi.fn().mockResolvedValue({ code: "pkce-code-1" });
    const exchangeOAuthCode = vi.fn().mockResolvedValue({
      access_token: "msh_oauth_tok_123",
      token_type: "Bearer",
      expires_in: 3600,
      scope: MCP_SUPPORTED_SCOPES.join(" "),
    });
    const store = {
      registerOAuthClient,
      issueOAuthAuthorizationCode,
      exchangeOAuthCode,
    } as unknown as MyShellStore;
    const controller = new OAuthController(store);
    const req = {
      protocol: "https",
      headers: { host: "myshell.example" },
    } as unknown as Request;

    const startRes = await controller.startLocalClientOAuth("user-a", req, {
      clientName: "MyShell Local MCP Client",
    });
    expect(startRes.state).toBeTruthy();
    expect(startRes.authorizeUrl).toContain("/oauth/authorize?");
    expect(startRes.requestedScopes.length).toBe(MCP_SUPPORTED_SCOPES.length);

    const exchangeRes = await controller.exchangeLocalClientOAuth("user-a", {
      code: "pkce-code-1",
      state: startRes.state,
    });
    expect(exchangeRes.accessToken).toBe("msh_oauth_tok_123");
    expect(exchangeRes.grantedScopes.length).toBe(MCP_SUPPORTED_SCOPES.length);

    // State cannot be replayed twice
    await expect(
      controller.exchangeLocalClientOAuth("user-a", {
        code: "pkce-code-1",
        state: startRes.state,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it("allows editing trustLevel even after an MCP client is already authenticated", async () => {
    const updateMcpTokenTrustLevel = vi.fn().mockResolvedValue({
      id: "tok-oauth-1",
      name: "MyShell Local MCP Client",
      trustLevel: 4,
    });
    const updateMcpTokenTrustLevelByRawToken = vi.fn().mockResolvedValue({
      id: "tok-oauth-1",
      name: "MyShell Local MCP Client",
      trustLevel: null,
    });
    const store = {
      updateMcpTokenTrustLevel,
      updateMcpTokenTrustLevelByRawToken,
    } as unknown as MyShellStore;
    const controller = new OAuthController(store);

    const updatedById = await controller.updateLocalClientTrust("user-a", {
      tokenId: "tok-oauth-1",
      trustLevel: 4,
    });
    expect(updatedById).toMatchObject({ ok: true, id: "tok-oauth-1", trustLevel: 4 });

    const resetByToken = await controller.updateLocalClientTrust("user-a", {
      accessToken: "msh_oauth_tok_123",
      trustLevel: null,
    });
    expect(resetByToken).toMatchObject({ ok: true, id: "tok-oauth-1", trustLevel: null });

    await expect(
      controller.updateLocalClientTrust("user-a", {
        tokenId: "tok-oauth-1",
        trustLevel: 9 as unknown as import("@myshell/contracts").TrustLevel,
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
