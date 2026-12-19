import type { OperationRisk } from "./policy.js";

export type GatewayDefaultDecision = "allow" | "deny";
export type GatewayDecisionOutcome = "permitted" | "denied" | "approval-required";

const RISK_RANK: Record<OperationRisk, number> = {
  read: 0,
  write: 1,
  destructive: 2,
  privileged: 3,
};

export function riskRank(risk: OperationRisk): number {
  return RISK_RANK[risk] ?? 3;
}

export function sanitizeGatewaySlug(raw: string): string | undefined {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!cleaned || cleaned.length < 2 || cleaned.length > 48) return undefined;
  return cleaned;
}

export function sanitizeToolPrefix(raw: string): string | undefined {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
  if (!cleaned || !/^[a-z0-9][a-z0-9_]{0,23}$/.test(cleaned)) return undefined;
  return cleaned;
}

export function buildFederatedToolName(prefix: string, rawToolName: string): string {
  const cleanPrefix = sanitizeToolPrefix(prefix) ?? "srv";
  const cleanTool = rawToolName.trim().replace(/[^a-zA-Z0-9_.-]/g, "_");
  return `${cleanPrefix}__${cleanTool}`.slice(0, 64);
}

export function inferToolRisk(toolName: string, explicitRisk?: OperationRisk): OperationRisk {
  if (explicitRisk && explicitRisk in RISK_RANK) return explicitRisk;
  const lower = toolName.toLowerCase();
  if (
    /(^|[._-])(exec|shell|sudo|run_command|terminal|process_start|admin|chmod|chown|systemctl)/.test(
      lower,
    )
  ) {
    return "privileged";
  }
  if (
    /(^|[._-])(delete|destroy|drop|purge|remove|terminate|kill|revoke|wipe|reset)/.test(
      lower,
    )
  ) {
    return "destructive";
  }
  if (
    /(^|[._-])(create|update|write|patch|edit|post|put|send|trigger|deploy|restart|start|stop|set|add|merge|publish|invoke)/.test(
      lower,
    )
  ) {
    return "write";
  }
  return "read";
}

export interface GatewayPolicyServerRule {
  enabled: boolean;
  aiEnabled?: boolean;
  allowedTools: string[];
  blockedTools: string[];
  requireApprovalTools: string[];
  maxRisk: OperationRisk;
}

export interface GatewayPolicyConfig {
  enabled: boolean;
  defaultDecision: GatewayDefaultDecision;
  maxRisk: OperationRisk;
  requireApprovalFor: OperationRisk[];
  rateLimitPerMin: number;
  allowedTokenIds: string[];
}

export interface GatewayPolicyEvaluationRequest {
  gateway: GatewayPolicyConfig;
  server?: GatewayPolicyServerRule;
  toolName: string;
  explicitRisk?: OperationRisk;
  tokenId?: string;
  recentCallsInWindow?: number;
  approvalGranted?: boolean;
}

export interface GatewayPolicyEvaluationResult {
  decision: GatewayDecisionOutcome;
  reason: string;
  effectiveRisk: OperationRisk;
}

/**
 * Pure fail-closed policy evaluation for every tool call entering the MCP Gateway.
 */
export function evaluateGatewayToolPolicy(
  input: GatewayPolicyEvaluationRequest,
): GatewayPolicyEvaluationResult {
  const effectiveRisk = inferToolRisk(input.toolName, input.explicitRisk);
  const { gateway, server } = input;

  if (!gateway.enabled) {
    return { decision: "denied", reason: "gateway-disabled", effectiveRisk };
  }

  if (
    gateway.allowedTokenIds.length > 0 &&
    (!input.tokenId || !gateway.allowedTokenIds.includes(input.tokenId))
  ) {
    return {
      decision: "denied",
      reason: "token-not-authorized-for-gateway",
      effectiveRisk,
    };
  }

  if (
    typeof input.recentCallsInWindow === "number" &&
    input.recentCallsInWindow >= gateway.rateLimitPerMin
  ) {
    return { decision: "denied", reason: "rate-limit-exceeded", effectiveRisk };
  }

  if (server) {
    if (!server.enabled) {
      return { decision: "denied", reason: "upstream-server-disabled", effectiveRisk };
    }
    if (server.aiEnabled === false) {
      return { decision: "denied", reason: "ai-access-disabled-for-service", effectiveRisk };
    }
    if (server.blockedTools.includes(input.toolName)) {
      return { decision: "denied", reason: "tool-explicitly-blocked", effectiveRisk };
    }
    if (server.allowedTools.length > 0) {
      if (!server.allowedTools.includes(input.toolName)) {
        return { decision: "denied", reason: "tool-not-in-allowlist", effectiveRisk };
      }
    } else if (gateway.defaultDecision === "deny") {
      return { decision: "denied", reason: "default-deny-policy", effectiveRisk };
    }
  }

  const ceilingRank = server
    ? Math.min(riskRank(gateway.maxRisk), riskRank(server.maxRisk))
    : riskRank(gateway.maxRisk);

  if (riskRank(effectiveRisk) > ceilingRank) {
    return { decision: "denied", reason: "exceeds-max-risk", effectiveRisk };
  }

  const needsApproval =
    (server?.requireApprovalTools.includes(input.toolName) ?? false) ||
    gateway.requireApprovalFor.includes(effectiveRisk);

  if (needsApproval && input.approvalGranted !== true) {
    return {
      decision: "approval-required",
      reason: "approval-required",
      effectiveRisk,
    };
  }

  return { decision: "permitted", reason: "permitted", effectiveRisk };
}

export function isUpstreamToolAdvertised(
  gateway: GatewayPolicyConfig,
  server: GatewayPolicyServerRule,
  toolName: string,
  explicitRisk?: OperationRisk,
): boolean {
  if (!gateway.enabled || !server.enabled || server.aiEnabled === false) return false;
  if (server.blockedTools.includes(toolName)) return false;
  if (server.allowedTools.length > 0 && !server.allowedTools.includes(toolName)) return false;
  if (server.allowedTools.length === 0 && gateway.defaultDecision === "deny") return false;
  const effectiveRisk = inferToolRisk(toolName, explicitRisk);
  const ceilingRank = Math.min(riskRank(gateway.maxRisk), riskRank(server.maxRisk));
  return riskRank(effectiveRisk) <= ceilingRank;
}
