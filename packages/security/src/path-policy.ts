import path from "node:path";

/**
 * Lexically checks a path against absolute allowlist roots.
 * This does not resolve symlinks; callers must additionally use realpath/openat-style
 * OS controls where an attacker can modify directory entries.
 */
export function isPathAllowed(candidate: string, allowedRoots: readonly string[]): boolean {
  if (candidate.includes("\\0") || candidate.trim() === "") return false;

  const implementation = isWindowsPath(candidate) ? path.win32 : path.posix;
  if (!implementation.isAbsolute(candidate)) return false;

  const normalizedCandidate = implementation.normalize(candidate);
  for (const root of allowedRoots) {
    if (root.includes("\\0") || !implementation.isAbsolute(root)) continue;
    const normalizedRoot = implementation.normalize(root);
    const relative = implementation.relative(normalizedRoot, normalizedCandidate);
    if (relative === "" || (!relative.startsWith("..") && !implementation.isAbsolute(relative))) {
      return true;
    }
  }
  return false;
}

function isWindowsPath(value: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith("\\\\");
}
