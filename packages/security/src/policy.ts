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
function isWithinAllowedPath(candidate: string, allowed: string): boolean {
  const c = candidate.replace(/\\/g, "/").replace(/\/+$/, "");
  const a = allowed.replace(/\\/g, "/").replace(/\/+$/, "");
  return c === a || c.startsWith(a + "/");
}

/** Fail-closed policy primitive. Not an OS sandbox; adapters must enforce OS boundaries too. */
export function evaluateDevicePolicy(policy: DevicePolicy, request: PolicyRequest): PolicyDecision {
  if (!KNOWN_RISKS.has(request.risk)) return { allowed: false, reason: "unknown-risk" };
  if (policy.mode === "read-only" && request.risk !== "read") return { allowed: false, reason: "read-only" };
  if (request.command !== undefined) {
    if (!policy.shellEnabled) return { allowed: false, reason: "shell-disabled" };
    const normalized = request.command.trim().toLowerCase();
    if (policy.blockedCommands.some((blocked) => normalized === blocked.toLowerCase() || normalized.startsWith(blocked.toLowerCase() + " "))) return { allowed: false, reason: "blocked-command" };
  }
  if (request.path !== undefined && !policy.allowedPaths.some((allowed) => isWithinAllowedPath(request.path!, allowed))) return { allowed: false, reason: "path-outside-allowlist" };
  if (policy.requireApprovalFor.includes(request.risk) && request.approvalGranted !== true) return { allowed: false, reason: "approval-required" };
  return { allowed: true, reason: "permitted" };
}