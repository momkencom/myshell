export type AgentVersionComparison = "up-to-date" | "outdated" | "ahead" | "unknown";

export interface AgentReleaseArtifact {
  name: string;
  platform: "linux" | "darwin";
  arch: "amd64" | "arm64";
  sha256: string;
  sizeBytes: number;
  downloadPath: string;
}

export interface AgentReleaseSummary {
  latestVersion: string;
  tag: string;
  releasedAt: string;
  serverUrl: string;
  sourceTarballAvailable: boolean;
  sourceTarballPath: string;
  artifacts: AgentReleaseArtifact[];
}

export interface AgentVersionCheckResult {
  ok: boolean;
  deviceId: string;
  installedVersion: string;
  latestVersion: string;
  comparison: AgentVersionComparison;
  updateAvailable: boolean;
  isHostEmbedded: boolean;
  liveTunnelConnected: boolean;
  source: "live-tunnel" | "recorded";
  checkedAt: string;
  release: AgentReleaseSummary;
  cliUpgradeCommand: string;
  installerUpgradeCommand: string;
  error?: string;
}

export interface AgentUpgradeResult {
  ok: boolean;
  status: "upgraded" | "up-to-date" | "host-embedded" | "offline" | "revoked" | "error";
  previousVersion: string;
  targetVersion: string;
  artifact?: string;
  sha256?: string;
  source?: string;
  restartScheduled?: boolean;
  cliUpgradeCommand: string;
  installerUpgradeCommand: string;
  error?: string;
}

const CHANNEL_SUFFIXES = new Set(["go", "node", "host", "static"]);

function parseSemver(raw: string | undefined | null) {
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
  const prerelease = cleanSuffix && !CHANNEL_SUFFIXES.has(cleanSuffix) ? cleanSuffix : null;
  return { major, minor, patch, prerelease };
}

export function compareClientAgentVersions(
  installedRaw: string | undefined | null,
  latestRaw: string | undefined | null,
): { comparison: AgentVersionComparison; updateAvailable: boolean } {
  const a = parseSemver(installedRaw);
  const b = parseSemver(latestRaw);
  if (!a || !b) {
    return { comparison: "unknown", updateAvailable: false };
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
    comparison,
    updateAvailable: comparison === "outdated",
  };
}
