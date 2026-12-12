import { isPathAllowed } from "./path-policy.js";

export type OperationRisk = "read" | "write" | "destructive" | "privileged";
export interface DevicePolicy {
  mode: "read-only" | "restricted" | "full";
  shellEnabled: boolean;
  allowedPaths: string[];
  blockedCommands: string[];
  requireApprovalFor: OperationRisk[];
}
export interface PolicyRequest {
  risk: OperationRisk;
  command?: string;
  path?: string;
  approvalGranted?: boolean;
}
export type PolicyDecision =
  | { allowed: true; reason: "permitted" }
  | { allowed: false; reason: "read-only" | "shell-disabled" | "blocked-command" | "path-outside-allowlist" | "approval-required" | "unknown-risk" };

const KNOWN_RISKS = new Set<OperationRisk>(["read", "write", "destructive", "privileged"]);

/** Fail-closed policy primitive. Not an OS sandbox; adapters must enforce OS boundaries too. */
export function evaluateDevicePolicy(policy: DevicePolicy, request: PolicyRequest): PolicyDecision {
  if (!KNOWN_RISKS.has(request.risk)) return { allowed: false, reason: "unknown-risk" };
  if (policy.mode === "read-only" && request.risk !== "read") return { allowed: false, reason: "read-only" };
  if (request.command !== undefined) {
    if (!policy.shellEnabled) return { allowed: false, reason: "shell-disabled" };
    const normalized = request.command.trim();
    // This policy accepts one executable plus arguments, never shell composition.
    // A future runner must pass argv directly to spawn/execFile with shell:false.
    if (!normalized || /[;&|<>`$()\r\n\0]/.test(normalized)) return { allowed: false, reason: "blocked-command" };
    const executable = normalized.split(/\s+/, 1)[0]!.split(/[\\/]/).pop()!.replace(/\.exe$/i, "").toLowerCase();
    if (policy.blockedCommands.some((blocked) => executable === blocked.toLowerCase())) return { allowed: false, reason: "blocked-command" };
  }
  if (request.path !== undefined && !isPathAllowed(request.path, policy.allowedPaths)) return { allowed: false, reason: "path-outside-allowlist" };
  if (policy.requireApprovalFor.includes(request.risk) && request.approvalGranted !== true) return { allowed: false, reason: "approval-required" };
  return { allowed: true, reason: "permitted" };
}