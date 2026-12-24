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
});
