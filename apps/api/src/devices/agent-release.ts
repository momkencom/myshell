import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const ALLOWED_BINARY_ARTIFACTS = new Set([
  "myshell-agent-linux-amd64",
  "myshell-agent-linux-arm64",
  "myshell-agent-darwin-amd64",
  "myshell-agent-darwin-arm64",
]);

export const SOURCE_TARBALL_NAME = "myshell-agent-go-src.tar.gz";

export type AgentVersionComparison = "up-to-date" | "outdated" | "ahead" | "unknown";

export interface AgentArtifactInfo {
  name: string;
  platform: "linux" | "darwin";
  arch: "amd64" | "arm64";
  sha256: string;
  sizeBytes: number;
  downloadPath: string;
}

export interface AgentReleaseInfo {
  latestVersion: string;
  tag: string;
  releasedAt: string;
  serverUrl: string;
  sourceTarballAvailable: boolean;
  sourceTarballPath: string;
  artifacts: AgentArtifactInfo[];
}

export interface AgentVersionComparisonResult {
  installedVersion: string;
  latestVersion: string;
  comparison: AgentVersionComparison;
  updateAvailable: boolean;
}

export function getAgentGoDir(): string {
  const candidates = [
    path.resolve(process.cwd(), "apps/agent-go"),
    path.resolve(process.cwd(), "../agent-go"),
    path.resolve(process.cwd(), "../../apps/agent-go"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "go.mod"))) {
      return dir;
    }
  }
  return candidates[0]!;
}

export function getAgentDistDir(): string {
  const configuredDir = process.env["MYSHELL_AGENT_DIST_DIR"]?.trim();
  return configuredDir ? path.resolve(configuredDir) : path.join(getAgentGoDir(), "dist");
}

/**
 * Resolves the latest client agent release version from environment override or
 * `apps/agent-go/internal/config/config.go` (`DefaultVersion`), falling back to `1.1.0-go`.
 */
export function resolveLatestAgentVersion(): string {
  const envVersion = process.env["MYSHELL_LATEST_AGENT_VERSION"]?.trim();
  if (envVersion) {
    return envVersion.replace(/^v/i, "");
  }

  try {
    const configPath = path.join(getAgentGoDir(), "internal", "config", "config.go");
    if (fs.existsSync(configPath)) {
      const content = fs.readFileSync(configPath, "utf8");
      const match = content.match(/DefaultVersion\s*=\s*"([^"]+)"/);
      if (match?.[1]?.trim()) {
        return match[1].trim().replace(/^v/i, "");
      }
    }
  } catch {
    // Fallback below
  }

  return "1.1.0-go";
}

function parseChecksumMap(distDir: string): Map<string, string> {
  const map = new Map<string, string>();
  const sumsPath = path.join(distDir, "SHA256SUMS.txt");
  if (!fs.existsSync(sumsPath)) return map;
  try {
    const raw = fs.readFileSync(sumsPath, "utf8");
    for (const line of raw.split("\n")) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 2) continue;
      const hash = parts[0]?.toLowerCase() ?? "";
      const name = (parts[1] ?? "").replace(/^\*/, "");
      if (/^[a-f0-9]{64}$/.test(hash) && name) {
        map.set(name, hash);
      }
    }
  } catch {
    // Ignore malformed SHA256SUMS
  }
  return map;
}

export function buildChecksumsManifest(distDir: string): string {
  if (!fs.existsSync(distDir)) return "";
  const lines: string[] = [];
  for (const name of [...ALLOWED_BINARY_ARTIFACTS].sort()) {
    const filePath = path.join(distDir, name);
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) continue;
    const hash = createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
    lines.push(`${hash}  ${name}`);
  }
  return lines.join("\n") + (lines.length > 0 ? "\n" : "");
}

export function getLatestAgentReleaseInfo(serverUrl = "https://shell.momken.com"): AgentReleaseInfo {
  const cleanServerUrl = /^https?:\/\/[a-zA-Z0-9.:-]+(?:\/[^\s"'`$\\]*)?$/.test(serverUrl)
    ? serverUrl.replace(/\/+$/, "")
    : "https://shell.momken.com";
  const latestVersion = resolveLatestAgentVersion();
  const agentGoDir = getAgentGoDir();
  const distDir = getAgentDistDir();
  const checksumMap = parseChecksumMap(distDir);

  let latestMtime = 0;
  const artifacts: AgentArtifactInfo[] = [];

  for (const name of [...ALLOWED_BINARY_ARTIFACTS].sort()) {
    const filePath = path.join(distDir, name);
    if (!fs.existsSync(filePath)) continue;
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) continue;
    if (stat.mtimeMs > latestMtime) latestMtime = stat.mtimeMs;

    const match = name.match(/^myshell-agent-(linux|darwin)-(amd64|arm64)$/);
    if (!match) continue;
    const sha256 =
      checksumMap.get(name) ??
      createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");

    artifacts.push({
      name,
      platform: match[1] as "linux" | "darwin",
      arch: match[2] as "amd64" | "arm64",
      sha256,
      sizeBytes: stat.size,
      downloadPath: `/install/releases/${name}`,
    });
  }

  const configPath = path.join(agentGoDir, "internal", "config", "config.go");
  if (latestMtime === 0 && fs.existsSync(configPath)) {
    try {
      latestMtime = fs.statSync(configPath).mtimeMs;
    } catch {
      // ignore
    }
  }

  const sourceTarballAvailable = fs.existsSync(path.join(agentGoDir, "go.mod"));
  const releasedAt =
    latestMtime > 0 ? new Date(latestMtime).toISOString() : new Date().toISOString();

  return {
    latestVersion,
    tag: `v${latestVersion}`,
    releasedAt,
    serverUrl: cleanServerUrl,
    sourceTarballAvailable,
    sourceTarballPath: `/install/releases/${SOURCE_TARBALL_NAME}`,
    artifacts,
  };
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
}

const CHANNEL_SUFFIXES = new Set(["go", "node", "host", "static"]);

function parseAgentSemver(raw: string | undefined | null): ParsedSemver | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/^v/i, "");
  if (!trimmed) return null;
  const [versionPart, suffixPart] = trimmed.split("-", 2);
  if (!versionPart) return null;
  const nums = versionPart.split(".");
  if (nums.length < 2 || nums.length > 3) return null;
  const major = Number(nums[0]);
  const minor = Number(nums[1]);
  const patch = nums[2] !== undefined ? Number(nums[2]) : 0;
  if (!Number.isInteger(major) || !Number.isInteger(minor) || !Number.isInteger(patch)) {
    return null;
  }
  if (major < 0 || minor < 0 || patch < 0) return null;

  const cleanSuffix = suffixPart?.trim().toLowerCase() ?? "";
  const prerelease =
    cleanSuffix && !CHANNEL_SUFFIXES.has(cleanSuffix) ? cleanSuffix : null;

  return { major, minor, patch, prerelease };
}

export function compareAgentVersions(
  installedRaw: string | undefined | null,
  latestRaw: string,
): AgentVersionComparisonResult {
  const installedVersion = (installedRaw ?? "").trim().replace(/^v/i, "") || "unknown";
  const latestVersion = latestRaw.trim().replace(/^v/i, "") || "1.1.0-go";

  const a = parseAgentSemver(installedRaw);
  const b = parseAgentSemver(latestRaw);
  if (!a || !b) {
    return {
      installedVersion,
      latestVersion,
      comparison: "unknown",
      updateAvailable: false,
    };
  }

  let cmp = 0;
  if (a.major !== b.major) cmp = a.major > b.major ? 1 : -1;
  else if (a.minor !== b.minor) cmp = a.minor > b.minor ? 1 : -1;
  else if (a.patch !== b.patch) cmp = a.patch > b.patch ? 1 : -1;
  else if (a.prerelease && !b.prerelease) cmp = -1;
  else if (!a.prerelease && b.prerelease) cmp = 1;
  else if (a.prerelease && b.prerelease && a.prerelease !== b.prerelease) {
    cmp = a.prerelease > b.prerelease ? 1 : -1;
  }

  const comparison: AgentVersionComparison =
    cmp < 0 ? "outdated" : cmp > 0 ? "ahead" : "up-to-date";

  return {
    installedVersion,
    latestVersion,
    comparison,
    updateAvailable: comparison === "outdated",
  };
}
