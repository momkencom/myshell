import { describe, expect, it } from "vitest";
import {
  buildFederatedToolName,
  evaluateGatewayToolPolicy,
  inferToolRisk,
  isUpstreamToolAdvertised,
  sanitizeGatewaySlug,
  sanitizeToolPrefix,
  type GatewayPolicyConfig,
  type GatewayPolicyServerRule,
} from "./mcp-gateway-policy.js";

const baseGateway: GatewayPolicyConfig = {
  enabled: true,
  defaultDecision: "allow",
  maxRisk: "write",
  requireApprovalFor: ["destructive", "privileged"],
  rateLimitPerMin: 60,
  allowedTokenIds: [],
};

const baseServer: GatewayPolicyServerRule = {
  enabled: true,
  aiEnabled: true,
  allowedTools: [],
  blockedTools: [],
  requireApprovalTools: [],
  maxRisk: "write",
};

describe("MCP Gateway policy engine", () => {
  it("sanitizes gateway slugs and tool prefixes safely", () => {
    expect(sanitizeGatewaySlug("Eng Ops / Prod!")).toBe("eng-ops-prod");
    expect(sanitizeGatewaySlug("a")).toBeUndefined();
    expect(sanitizeToolPrefix("GitHub MCP Server")).toBe("github_mcp_server");
    expect(buildFederatedToolName("github-api", "create.issue")).toBe("github_api__create.issue");
  });

  it("infers risk levels from tool names unless explicitly overridden", () => {
    expect(inferToolRisk("list_repositories")).toBe("read");
    expect(inferToolRisk("create_pull_request")).toBe("write");
    expect(inferToolRisk("delete_branch")).toBe("destructive");
    expect(inferToolRisk("exec_shell_command")).toBe("privileged");
    expect(inferToolRisk("list_repositories", "destructive")).toBe("destructive");
  });

  it("fails closed when gateway kill-switch, token allowlist, or rate limit triggers", () => {
    expect(
      evaluateGatewayToolPolicy({
        gateway: { ...baseGateway, enabled: false },
        toolName: "list_issues",
      }),
    ).toMatchObject({ decision: "denied", reason: "gateway-disabled" });

    expect(
      evaluateGatewayToolPolicy({
        gateway: { ...baseGateway, allowedTokenIds: ["tok-1"] },
        tokenId: "tok-2",
        toolName: "list_issues",
      }),
    ).toMatchObject({ decision: "denied", reason: "token-not-authorized-for-gateway" });

    expect(
      evaluateGatewayToolPolicy({
        gateway: { ...baseGateway, rateLimitPerMin: 5 },
        recentCallsInWindow: 5,
        toolName: "list_issues",
      }),
    ).toMatchObject({ decision: "denied", reason: "rate-limit-exceeded" });
  });

  it("enforces upstream server state, blocklists, allowlists, and default-deny", () => {
    expect(
      evaluateGatewayToolPolicy({
        gateway: baseGateway,
        server: { ...baseServer, enabled: false },
        toolName: "list_issues",
      }),
    ).toMatchObject({ decision: "denied", reason: "upstream-server-disabled" });

    expect(
      evaluateGatewayToolPolicy({
        gateway: baseGateway,
        server: { ...baseServer, aiEnabled: false },
        toolName: "list_issues",
      }),
    ).toMatchObject({ decision: "denied", reason: "ai-access-disabled-for-service" });

    expect(
      evaluateGatewayToolPolicy({
        gateway: baseGateway,
        server: { ...baseServer, blockedTools: ["list_issues"] },
        toolName: "list_issues",
      }),
    ).toMatchObject({ decision: "denied", reason: "tool-explicitly-blocked" });

    expect(
      evaluateGatewayToolPolicy({
        gateway: baseGateway,
        server: { ...baseServer, allowedTools: ["get_issue"] },
        toolName: "list_issues",
      }),
    ).toMatchObject({ decision: "denied", reason: "tool-not-in-allowlist" });

    expect(
      evaluateGatewayToolPolicy({
        gateway: { ...baseGateway, defaultDecision: "deny" },
        server: { ...baseServer, allowedTools: [] },
        toolName: "list_issues",
      }),
    ).toMatchObject({ decision: "denied", reason: "default-deny-policy" });
  });

  it("enforces risk ceiling and approval gates before permitting execution", () => {
    expect(
      evaluateGatewayToolPolicy({
        gateway: { ...baseGateway, maxRisk: "read" },
        server: { ...baseServer, maxRisk: "write" },
        toolName: "create_issue",
      }),
    ).toMatchObject({ decision: "denied", reason: "exceeds-max-risk", effectiveRisk: "write" });

    expect(
      evaluateGatewayToolPolicy({
        gateway: { ...baseGateway, maxRisk: "privileged" },
        server: { ...baseServer, maxRisk: "privileged", requireApprovalTools: ["create_issue"] },
        toolName: "create_issue",
      }),
    ).toMatchObject({ decision: "approval-required", reason: "approval-required" });

    expect(
      evaluateGatewayToolPolicy({
        gateway: { ...baseGateway, maxRisk: "privileged" },
        server: { ...baseServer, maxRisk: "privileged", requireApprovalTools: ["create_issue"] },
        toolName: "create_issue",
        approvalGranted: true,
      }),
    ).toMatchObject({ decision: "permitted", reason: "permitted" });
  });

  it("filters advertised upstream tools consistently with policy ceilings", () => {
    const gw: GatewayPolicyConfig = { ...baseGateway, maxRisk: "write" };
    const srv: GatewayPolicyServerRule = {
      ...baseServer,
      blockedTools: ["secret_read"],
      maxRisk: "write",
    };

    expect(isUpstreamToolAdvertised(gw, srv, "list_repos")).toBe(true);
    expect(isUpstreamToolAdvertised(gw, srv, "create_repo")).toBe(true);
    expect(isUpstreamToolAdvertised(gw, srv, "secret_read")).toBe(false);
    expect(isUpstreamToolAdvertised(gw, srv, "delete_repo")).toBe(false);
  });
});
