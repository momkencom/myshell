import path from "node:path";
import type { Platform } from "@myshell/contracts";

export const PLATFORM_ADAPTERS = ["linux", "windows", "darwin"] as const;

export interface BoundedPathResult {
  ok: boolean;
  normalizedPath?: string;
  reason?: "invalid-path" | "traversal-detected" | "outside-allowed-roots";
}

function normalizePosixLike(input: string): string {
  return input.replace(/\\/g, "/").replace(/\/+$/, "") || "/";
}

/** Enforces OS-level path normalization and rejects traversal outside allowlisted roots. */
export function resolveBoundedPath(
  candidate: string,
  allowedRoots: string[],
): BoundedPathResult {
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.includes("\0")) {
    return { ok: false, reason: "invalid-path" };
  }

  const slashNormalized = trimmed.replace(/\\/g, "/");
  if (slashNormalized.split("/").includes("..")) {
    return { ok: false, reason: "traversal-detected" };
  }

  const normalizedCandidate = normalizePosixLike(path.posix.normalize(slashNormalized));
  const withinRoot = allowedRoots.some((root) => {
    const normalizedRoot = normalizePosixLike(path.posix.normalize(root.replace(/\\/g, "/")));
    return (
      normalizedCandidate === normalizedRoot ||
      normalizedCandidate.startsWith(`${normalizedRoot}/`)
    );
  });

  if (!withinRoot) {
    return { ok: false, reason: "outside-allowed-roots" };
  }

  return { ok: true, normalizedPath: normalizedCandidate };
}

export function getPlatformDefaults(platform: Platform): {
  shellBinary: string;
  pathSeparator: "/" | "\\";
  defaultReadRoots: string[];
} {
  if (platform === "windows") {
    return {
      shellBinary: "powershell.exe",
      pathSeparator: "\\",
      defaultReadRoots: ["C:/Builds/artifacts", "C:/Logs"],
    };
  }
  if (platform === "darwin") {
    return {
      shellBinary: "/bin/zsh",
      pathSeparator: "/",
      defaultReadRoots: ["/Users/shared/myshell-ro"],
    };
  }
  return {
    shellBinary: "/bin/sh",
    pathSeparator: "/",
    defaultReadRoots: ["/var/log", "/srv/apps"],
  };
}