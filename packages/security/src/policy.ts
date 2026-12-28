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
const CONTROL_CHAR_PATTERN = /[\x00-\x1f\x7f]/;
const WINDOWS_DRIVE_ROOT_PATTERN = /^[a-zA-Z]:[\\/]?$/;
const WINDOWS_ABSOLUTE_PATH_PATTERN = /^[a-zA-Z]:[\\/]/;

export const MAX_ALLOWED_ROOTS = 50;
export const MAX_ALLOWED_ROOT_LENGTH = 512;

export function isAllowedRootsWildcard(value: string): boolean {
  const trimmed = value.trim().toLowerCase();
  return (
    trimmed === "/" ||
    trimmed === "*" ||
    trimmed === "all" ||
    trimmed === "root" ||
    WINDOWS_DRIVE_ROOT_PATTERN.test(trimmed)
  );
}

export function hasWildcardAllowedRoot(paths: readonly string[]): boolean {
  return paths.some((entry) => typeof entry === "string" && isAllowedRootsWildcard(entry));
}

export function normalizeAllowedRootEntry(value: string): string {
  const trimmed = value.trim();
  const lower = trimmed.toLowerCase();
  if (lower === "/" || lower === "*" || lower === "all" || lower === "root") {
    return "/";
  }
  if (WINDOWS_DRIVE_ROOT_PATTERN.test(trimmed)) {
    return `${trimmed[0]!.toUpperCase()}:/`;
  }
  const slashed = trimmed.replaceAll("\\", "/").replace(/\/+/g, "/");
  if (slashed.length > 1 && slashed.endsWith("/")) {
    return slashed.slice(0, -1);
  }
  return slashed;
}

export function validateAllowedRootsList(
  raw: unknown,
  options?: { requireNonEmpty?: boolean; allowWildcard?: boolean },
): { ok: true; roots: string[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, error: "allowed-roots-must-be-array" };
  }
  if (raw.length > MAX_ALLOWED_ROOTS) {
    return { ok: false, error: "too-many-allowed-roots" };
  }
  const allowWildcard = options?.allowWildcard !== false;
  const deduped = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") {
      return { ok: false, error: "invalid-allowed-root-entry" };
    }
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed.length > MAX_ALLOWED_ROOT_LENGTH || CONTROL_CHAR_PATTERN.test(trimmed)) {
      return { ok: false, error: "invalid-allowed-root-entry" };
    }
    if (isAllowedRootsWildcard(trimmed)) {
      if (!allowWildcard) {
        return { ok: false, error: "wildcard-allowed-root-not-permitted" };
      }
      deduped.add(normalizeAllowedRootEntry(trimmed));
      continue;
    }
    const isPosixAbs = trimmed.startsWith("/");
    const isWinAbs = WINDOWS_ABSOLUTE_PATH_PATTERN.test(trimmed);
    if (!isPosixAbs && !isWinAbs) {
      return { ok: false, error: "allowed-root-must-be-absolute" };
    }
    const segments = trimmed.split(/[\\/]/);
    if (segments.includes("..")) {
      return { ok: false, error: "allowed-root-traversal-not-permitted" };
    }
    deduped.add(normalizeAllowedRootEntry(trimmed));
  }
  const roots = [...deduped];
  if (options?.requireNonEmpty && roots.length === 0) {
    return { ok: false, error: "allowed-roots-empty" };
  }
  return { ok: true, roots };
}

const MODE_RESTRICTIVENESS: Record<DevicePolicy["mode"], number> = {
  "read-only": 0,
  restricted: 1,
  full: 2,
};

function normalizePolicyPath(value: string): string {
  const trimmed = value.trim();
  const lower = trimmed.toLowerCase();
  if (lower === "*" || lower === "all" || lower === "root") return "/";
  if (WINDOWS_DRIVE_ROOT_PATTERN.test(trimmed)) return `${trimmed[0]!.toUpperCase()}:/`;
  const slashed = trimmed.split(String.fromCharCode(92)).join("/");
  const isWinAbs = WINDOWS_ABSOLUTE_PATH_PATTERN.test(slashed);
  if (isWinAbs) {
    const drive = `${slashed[0]!.toUpperCase()}:`;
    const rest = slashed
      .slice(2)
      .split("/")
      .filter(Boolean)
      .reduce<string[]>((parts, part) => {
        if (part === ".") return parts;
        if (part === "..") {
          parts.pop();
          return parts;
        }
        parts.push(part);
        return parts;
      }, [])
      .join("/");
    return rest ? `${drive}/${rest}` : `${drive}/`;
  }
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

function pathContains(parent: string, child: string): boolean {
  if (CONTROL_CHAR_PATTERN.test(parent) || CONTROL_CHAR_PATTERN.test(child)) return false;
  const trimmedParent = parent.trim();
  const p = normalizePolicyPath(trimmedParent);
  const c = normalizePolicyPath(child);
  if (p === "/") {
    return c.startsWith("/") || WINDOWS_ABSOLUTE_PATH_PATTERN.test(c);
  }
  if (WINDOWS_DRIVE_ROOT_PATTERN.test(p)) {
    return c.toLowerCase().startsWith(p.toLowerCase());
  }
  if (WINDOWS_ABSOLUTE_PATH_PATTERN.test(p) && WINDOWS_ABSOLUTE_PATH_PATTERN.test(c)) {
    const pl = p.toLowerCase();
    const cl = c.toLowerCase();
    return cl === pl || cl.startsWith(pl + "/");
  }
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
  if (!candidate || CONTROL_CHAR_PATTERN.test(candidate) || CONTROL_CHAR_PATTERN.test(allowed)) {
    return false;
  }
  const trimmedAllowed = allowed.trim();
  const lowerAllowed = trimmedAllowed.toLowerCase();
  if (lowerAllowed === "*" || lowerAllowed === "all" || lowerAllowed === "root") {
    return true;
  }
  if (WINDOWS_DRIVE_ROOT_PATTERN.test(trimmedAllowed)) {
    const c = normalizePolicyPath(candidate);
    const driveRoot = `${trimmedAllowed[0]!.toLowerCase()}:/`;
    return c.toLowerCase().startsWith(driveRoot);
  }
  const c = normalizePolicyPath(candidate);
  const a = normalizePolicyPath(trimmedAllowed);
  if (a === "/") return c.startsWith("/");
  if (WINDOWS_ABSOLUTE_PATH_PATTERN.test(a) && WINDOWS_ABSOLUTE_PATH_PATTERN.test(c)) {
    const cl = c.toLowerCase();
    const al = a.toLowerCase();
    return cl === al || cl.startsWith(al + "/");
  }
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
  if (request.path !== undefined) {
    if (
      !request.path ||
      CONTROL_CHAR_PATTERN.test(request.path) ||
      !policy.allowedPaths.some((allowed) => isWithinAllowedPath(request.path!, allowed))
    ) {
      return { allowed: false, reason: "path-outside-allowlist" };
    }
  }
  if (policy.mode !== "full" && policy.requireApprovalFor.includes(request.risk) && request.approvalGranted !== true) return { allowed: false, reason: "approval-required" };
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
