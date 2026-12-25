export type OperationRisk = "read" | "write" | "destructive" | "privileged";
export interface DevicePolicy {
  mode: "read-only" | "restricted" | "full";
  shellEnabled: boolean;
  allowedPaths: string[];
  blockedCommands: string[];
  allowedCommands?: string[];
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
  | {
      allowed: false;
      reason:
        | "read-only"
        | "shell-disabled"
        | "blocked-command"
        | "command-not-allowlisted"
        | "path-outside-allowlist"
        | "approval-required"
        | "unknown-risk";
    };

const KNOWN_RISKS = new Set<OperationRisk>(["read", "write", "destructive", "privileged"]);
const SHELL_METACHAR_PATTERN = /[;&|`$<>()\n\r\0]/;

const MODE_RESTRICTIVENESS: Record<DevicePolicy["mode"], number> = {
  "read-only": 0,
  restricted: 1,
  full: 2,
};

function normalizePolicyPath(value: string): string {
  const slashed = value.split(String.fromCharCode(92)).join("/");
  const normalized = slashed.startsWith("/")
    ? `/${slashed.slice(1).split("/").filter(Boolean).reduce<string[]>((parts, part) => {
        if (part === ".") return parts;
        if (part === "..") { parts.pop(); return parts; }
        parts.push(part);
        return parts;
      }, []).join("/")}`
    : slashed.split("/").filter(Boolean).reduce<string[]>((parts, part) => {
        if (part === ".") return parts;
        if (part === "..") { parts.pop(); return parts; }
        parts.push(part);
        return parts;
      }, []).join("/");
  return normalized || (slashed.startsWith("/") ? "/" : ".");
}

function isUniversalAllowedPath(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === "/" || normalized === "*" || normalized === "all" || normalized === "root";
}

function pathContains(parent: string, child: string): boolean {
  if (isUniversalAllowedPath(parent)) return true;
  const p = normalizePolicyPath(parent);
  const c = normalizePolicyPath(child);
  if (p === "/") return c.startsWith("/");
  return c === p || c.startsWith(p + "/");
}

function normalizeCommandEntry(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function commandMatchesRule(normalizedCommand: string, rawRule: string): boolean {
  const rule = normalizeCommandEntry(rawRule);
  if (!rule) return false;
  return normalizedCommand === rule || normalizedCommand.startsWith(rule + " ");
}

/**
 * Combines cloud policy with the device-local ceiling. The more restrictive
 * mode wins, shell must be enabled by both policies, paths and command
 * allowlists are intersected, and deny/approval lists are unioned.
 */
export function mergeDevicePolicies(local: DevicePolicy, cloud: DevicePolicy): DevicePolicy {
  const mode =
    MODE_RESTRICTIVENESS[local.mode] <= MODE_RESTRICTIVENESS[cloud.mode]
      ? local.mode
      : cloud.mode;
  const allowedPaths = [...new Set(
    local.allowedPaths.flatMap((localPath) =>
      cloud.allowedPaths.flatMap((cloudPath) => {
        if (pathContains(localPath, cloudPath)) return [normalizePolicyPath(cloudPath)];
        if (pathContains(cloudPath, localPath)) return [normalizePolicyPath(localPath)];
        return [];
      }),
    ),
  )];

  let allowedCommands: string[] | undefined;
  if (local.allowedCommands !== undefined && cloud.allowedCommands !== undefined) {
    allowedCommands = [...new Set(
      local.allowedCommands.flatMap((localCmd) =>
        cloud.allowedCommands!.flatMap((cloudCmd) => {
          const l = normalizeCommandEntry(localCmd);
          const c = normalizeCommandEntry(cloudCmd);
          if (!l || !c) return [];
          if (l === c || c.startsWith(l + " ")) return [c];
          if (l.startsWith(c + " ")) return [l];
          return [];
        }),
      ),
    )];
  } else if (local.allowedCommands !== undefined) {
    allowedCommands = [...new Set(local.allowedCommands.map(normalizeCommandEntry).filter(Boolean))];
  } else if (cloud.allowedCommands !== undefined) {
    allowedCommands = [...new Set(cloud.allowedCommands.map(normalizeCommandEntry).filter(Boolean))];
  }

  return {
    mode,
    shellEnabled: local.shellEnabled && cloud.shellEnabled && mode !== "read-only",
    allowedPaths,
    blockedCommands: [...new Set([...local.blockedCommands, ...cloud.blockedCommands].map((v) => v.toLowerCase()))],
    ...(allowedCommands !== undefined ? { allowedCommands } : {}),
    requireApprovalFor: [...new Set([...local.requireApprovalFor, ...cloud.requireApprovalFor])],
  };
}
function isWithinAllowedPath(candidate: string, allowed: string): boolean {
  if (isUniversalAllowedPath(allowed)) return true;
  const c = normalizePolicyPath(candidate);
  const a = normalizePolicyPath(allowed);
  if (a === "/") return c.startsWith("/");
  return c === a || c.startsWith(a + "/");
}

/** Fail-closed policy primitive. Not an OS sandbox; adapters must enforce OS boundaries too. */
export function evaluateDevicePolicy(policy: DevicePolicy, request: PolicyRequest): PolicyDecision {
  if (!KNOWN_RISKS.has(request.risk)) return { allowed: false, reason: "unknown-risk" };
  if (policy.mode === "read-only" && request.risk !== "read") return { allowed: false, reason: "read-only" };
  if (request.command !== undefined) {
    if (!policy.shellEnabled) return { allowed: false, reason: "shell-disabled" };
    const trimmed = request.command.trim();
    if (!trimmed || SHELL_METACHAR_PATTERN.test(trimmed)) {
      return { allowed: false, reason: "blocked-command" };
    }
    const normalized = trimmed.toLowerCase().replace(/\s+/g, " ");
    if (policy.blockedCommands.some((blocked) => commandMatchesRule(normalized, blocked))) {
      return { allowed: false, reason: "blocked-command" };
    }
    if (policy.allowedCommands !== undefined) {
      const permitted = policy.allowedCommands.some((allowed) => commandMatchesRule(normalized, allowed));
      if (!permitted) return { allowed: false, reason: "command-not-allowlisted" };
    }
  }
  if (request.path !== undefined && !policy.allowedPaths.some((allowed) => isWithinAllowedPath(request.path!, allowed))) return { allowed: false, reason: "path-outside-allowlist" };
  if (policy.requireApprovalFor.includes(request.risk) && request.approvalGranted !== true) return { allowed: false, reason: "approval-required" };
  return { allowed: true, reason: "permitted" };
}
/** Infer a conservative operation risk from a tool's public name. */
export function inferToolRisk(toolName: string, explicitRisk?: OperationRisk): OperationRisk {
  if (explicitRisk && KNOWN_RISKS.has(explicitRisk)) return explicitRisk;
  const lower = toolName.toLowerCase();
  if (/(^|[._-])(exec|shell|sudo|run_command|terminal|process_start|admin|chmod|chown|systemctl)/.test(lower)) return "privileged";
  if (/(^|[._-])(delete|destroy|drop|purge|remove|terminate|kill|revoke|wipe|reset)/.test(lower)) return "destructive";
  if (/(^|[._-])(create|update|write|patch|edit|post|put|send|trigger|deploy|restart|start|stop|set|add|merge|publish|invoke)/.test(lower)) return "write";
  return "read";
}
