interface ParsedPath { root: string; segments: string[]; }

function parseAbsolutePath(value: string): ParsedPath | undefined {
  if (value.includes("\\0") || value.trim() === "") return undefined;
  const normalized = value.replace(/\\\\/g, "/");
  let root: string;
  let remainder: string;

  const drive = /^([a-zA-Z]):\//.exec(normalized);
  if (drive) {
    root = drive[1]!.toLowerCase() + ":/";
    remainder = normalized.slice(drive[0].length);
  } else if (normalized.startsWith("/") && !normalized.startsWith("//")) {
    root = "/";
    remainder = normalized.slice(1);
  } else {
    return undefined;
  }

  const segments: string[] = [];
  for (const segment of remainder.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (segments.length === 0) return undefined;
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  return { root, segments };
}

/**
 * Lexically checks a path against absolute allowlist roots.
 * This does not resolve symlinks; adapters must additionally enforce OS-level
 * boundaries (for example realpath/openat checks) before touching the filesystem.
 */
export function isPathAllowed(candidate: string, allowedRoots: readonly string[]): boolean {
  const target = parseAbsolutePath(candidate);
  if (!target) return false;

  return allowedRoots.some((root) => {
    const allowed = parseAbsolutePath(root);
    if (!allowed || allowed.root.toLowerCase() !== target.root.toLowerCase()) return false;
    if (allowed.segments.length > target.segments.length) return false;
    return allowed.segments.every((segment, index) =>
      segment.toLowerCase() === target.segments[index]?.toLowerCase()
    );
  });
}
