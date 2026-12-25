import type { DevicePolicyConfig, OperationRisk, Platform } from "@myshell/contracts";
import path from "node:path";
import { resolveBoundedPath } from "@myshell/platform-adapters";
import {
  evaluateDevicePolicy,
  hasWildcardAllowedRoot,
  redactSensitiveOutput,
  type PolicyDecision,
} from "@myshell/security";

export const SUPPORTED_PLATFORMS = ["linux", "windows", "darwin"] as const;
export const DEFAULT_DEVICE_MODE = "read-only" as const;
export const AGENT_STATUS = "policy-enforced-runtime" as const;

export interface AgentExecutionRequest {
  platform: Platform;
  policy: DevicePolicyConfig;
  risk: OperationRisk;
  toolName: string;
  command?: string;
  path?: string;
  approvalGranted?: boolean;
  source?: "mcp" | "console" | "internal";
}

export interface AgentExecutionResponse {
  allowed: boolean;
  decision: PolicyDecision;
  output?: string;
  redactedCount: number;
  truncated: boolean;
}

/**
 * Authoritative device-side agent evaluator.
 * Evaluates local policy and OS path boundaries before returning redacted output.
 */
export function executeAgentOperation(req: AgentExecutionRequest): AgentExecutionResponse {
  const policyReq: {
    risk: OperationRisk;
    command?: string;
    path?: string;
    approvalGranted?: boolean;
  } = { risk: req.risk };
  if (req.command !== undefined) policyReq.command = req.command;
  if (req.path !== undefined) policyReq.path = req.path;
  if (req.approvalGranted !== undefined) policyReq.approvalGranted = req.approvalGranted;

  const decision = evaluateDevicePolicy(req.policy, policyReq);
  if (!decision.allowed) {
    return {
      allowed: false,
      decision,
      redactedCount: 0,
      truncated: false,
    };
  }

  if (req.path !== undefined) {
    const allowedRoots = hasWildcardAllowedRoot(req.policy.allowedPaths)
      ? [path.parse(path.resolve(req.path)).root]
      : req.policy.allowedPaths;
    const pathCheck = resolveBoundedPath(req.path, allowedRoots);
    if (!pathCheck.ok) {
      return {
        allowed: false,
        decision: { allowed: false, reason: "path-outside-allowlist" },
        redactedCount: 0,
        truncated: false,
      };
    }
  }

  const rawOutput = `[agent:${req.platform}] policy-verified ${req.toolName} (${req.risk})${req.path ? ` path=${req.path}` : ""}${req.command ? ` cmd=${req.command}` : ""}`;

  const redacted = redactSensitiveOutput(rawOutput);
  return {
    allowed: true,
    decision,
    output: redacted.text,
    redactedCount: redacted.redactedCount,
    truncated: redacted.truncated,
  };
}

export { executeLocalOsOperation } from "./runtime.js";
export {
  closeAllBrowserSessions,
  executePlaywrightOperation,
  validateBrowserUrl,
} from "./browser.js";
export { AgentWebSocketClient, type AgentClientOptions, type AgentWireCommand } from "./client.js";
export { LinuxSecretServiceCredentialStore, type AgentCredentialStore } from "./credentials.js";
export { collectHostMetrics, sanitizeDeviceMetrics } from "./metrics.js";
export {
  parseMcpConfigJson,
  type McpConfigCandidate,
} from "./local-discovery.js";
export {
  executeDeviceBackupCreate,
  executeDeviceBackupPrune,
  executeDeviceBackupVerify,
  getAgentBackupRoot,
  verifyEncryptedBackupBuffer,
} from "./backup.js";
export {
  AgentTunnelManager,
  probeLoopbackTcpPort,
  type TunnelStreamInboundFrame,
  type TunnelStreamOutboundFrame,
} from "./tunnel.js";
