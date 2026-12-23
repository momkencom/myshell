import { describe, expect, it, vi } from "vitest";
import type { Request } from "express";
import { BadRequestException } from "@nestjs/common";
import { OAuthController } from "./oauth.controller.js";
import type { MyShellStore } from "../store/myshell.store.js";

function controllerWithStore() {
  const issueOAuthAuthorizationCode = vi.fn().mockResolvedValue({ code: "authorization-code" });
  const store = { issueOAuthAuthorizationCode } as unknown as MyShellStore;
  return { controller: new OAuthController(store), issueOAuthAuthorizationCode };
}

describe("MCP OAuth resource metadata and scopes", () => {
  it("publishes the MCP resource-specific metadata with read-only scope", () => {
    const { controller } = controllerWithStore();
    const req = {
      protocol: "https",
      headers: { host: "shell.momken.com" },
    } as unknown as Request;
    expect(controller.mcpProtectedResourceMetadata(req)).toMatchObject({
      resource: "https://shell.momken.com/mcp",
      scopes_supported: ["devices:read"],
      bearer_methods_supported: ["header"],
    });
  });

  it("defaults consent to the supported devices:read scope only", async () => {
    const { controller, issueOAuthAuthorizationCode } = controllerWithStore();
    await controller.approveConsent("user-a", {
      clientId: "client-a",
      redirectUri: "https://client.example/callback",
      codeChallenge: "pkce-challenge",
    });
    expect(issueOAuthAuthorizationCode).toHaveBeenCalledWith("user-a", expect.objectContaining({
      scopes: ["devices:read"],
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

  it("drops legacy scopes and grants only the supported read scope", async () => {
    const { controller, issueOAuthAuthorizationCode } = controllerWithStore();
    await controller.approveConsent("user-a", {
      clientId: "client-a",
      redirectUri: "https://client.example/callback",
      codeChallenge: "pkce-challenge",
      scopes: ["devices:read", "jobs:read"],
    });
    expect(issueOAuthAuthorizationCode).toHaveBeenCalledWith("user-a", expect.objectContaining({
      scopes: ["devices:read"],
    }));
  });
});
