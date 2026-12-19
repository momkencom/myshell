import crypto from "node:crypto";

export interface GitHubAppCredentials {
  appId: string;
  appSlug: string;
  privateKeyPem: string;
}

export interface GitHubAppInstallationTokenResult {
  token: string;
  expiresAt: string;
  permissions: Record<string, string>;
  repositorySelection?: "all" | "selected";
}

export interface GitHubAppInstallationProfile {
  externalAccountId: string;
  accountLabel: string;
  avatarUrl?: string;
  selectedRepos: string[];
  scopes: string[];
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function normalizeGitHubAppPrivateKey(raw: string): string {
  return raw.trim().replace(/\\n/g, "\n");
}

export function isValidGitHubAppSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]?$/i.test(slug.trim());
}

/**
 * Builds the official GitHub App installation URL where users pick which
 * personal/organization account and which exact repositories to grant.
 */
export function buildGitHubAppInstallUrl(appSlug: string, state: string): string {
  const cleanSlug = appSlug.trim();
  if (!isValidGitHubAppSlug(cleanSlug)) {
    throw new Error("invalid-github-app-slug");
  }
  const params = new URLSearchParams({ state });
  return `https://github.com/apps/${encodeURIComponent(cleanSlug)}/installations/new?${params.toString()}`;
}

/**
 * Signs a short-lived RS256 JWT (9 minutes) for authenticating as the GitHub App itself.
 * Uses Node's built-in crypto module with zero external dependencies.
 */
export function signGitHubAppJwt(appId: string, privateKeyPem: string): string {
  const cleanAppId = appId.trim();
  if (!/^\d{1,20}$/.test(cleanAppId)) {
    throw new Error("invalid-github-app-id");
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iat: nowSec - 60,
      exp: nowSec + 9 * 60,
      iss: cleanAppId,
    }),
  );
  const signingInput = `${header}.${payload}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(normalizeGitHubAppPrivateKey(privateKeyPem));
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

/**
 * Exchanges a GitHub App installation_id for a short-lived (1-hour) installation access token.
 */
export async function exchangeGitHubInstallationToken(
  creds: { appId: string; privateKeyPem: string },
  installationId: string,
): Promise<GitHubAppInstallationTokenResult> {
  const cleanInstId = installationId.trim();
  if (!/^\d{1,20}$/.test(cleanInstId)) {
    throw new Error("invalid-installation-id");
  }
  const jwt = signGitHubAppJwt(creds.appId, creds.privateKeyPem);
  const resp = await fetch(`https://api.github.com/app/installations/${cleanInstId}/access_tokens`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${jwt}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "MyShell-Platform",
    },
    signal: AbortSignal.timeout(12_000),
  });

  const data = (await resp.json().catch(() => ({}))) as {
    token?: string;
    expires_at?: string;
    permissions?: Record<string, string>;
    repository_selection?: "all" | "selected";
    message?: string;
  };

  if (!resp.ok || typeof data.token !== "string" || !data.token) {
    throw new Error(data.message || `GitHub App token exchange failed (HTTP ${resp.status})`);
  }

  return {
    token: data.token,
    expiresAt:
      typeof data.expires_at === "string"
        ? data.expires_at
        : new Date(Date.now() + 55 * 60 * 1000).toISOString(),
    permissions: data.permissions && typeof data.permissions === "object" ? data.permissions : {},
    ...(data.repository_selection ? { repositorySelection: data.repository_selection } : {}),
  };
}

/**
 * Loads the installed GitHub account identity and granted repositories list.
 */
export async function fetchGitHubInstallationProfile(
  creds: { appId: string; privateKeyPem: string },
  installationId: string,
  installationToken: string,
  permissions: Record<string, string> = {},
): Promise<GitHubAppInstallationProfile> {
  const cleanInstId = installationId.trim();
  const fallback: GitHubAppInstallationProfile = {
    externalAccountId: `gh-inst-${cleanInstId}`,
    accountLabel: `GitHub App #${cleanInstId}`,
    selectedRepos: [],
    scopes: Object.entries(permissions).map(([k, v]) => `${k}:${v}`),
  };

  try {
    const jwt = signGitHubAppJwt(creds.appId, creds.privateKeyPem);
    const [instResp, reposResp] = await Promise.all([
      fetch(`https://api.github.com/app/installations/${cleanInstId}`, {
        headers: {
          Authorization: `Bearer ${jwt}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "MyShell-Platform",
        },
        signal: AbortSignal.timeout(8_000),
      }),
      fetch("https://api.github.com/installation/repositories?per_page=100", {
        headers: {
          Authorization: `Bearer ${installationToken}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "MyShell-Platform",
        },
        signal: AbortSignal.timeout(8_000),
      }),
    ]);

    let accountLabel = fallback.accountLabel;
    let externalAccountId = fallback.externalAccountId;
    let avatarUrl: string | undefined;
    let scopes = fallback.scopes;

    if (instResp.ok) {
      const inst = (await instResp.json()) as {
        id?: number;
        account?: { id?: number; login?: string; avatar_url?: string };
        permissions?: Record<string, string>;
      };
      if (inst.account?.login) {
        accountLabel = `@${inst.account.login}`;
      }
      if (inst.id !== undefined) {
        externalAccountId = `gh-inst-${inst.id}`;
      } else if (inst.account?.id !== undefined) {
        externalAccountId = `gh-inst-${inst.account.id}`;
      }
      if (typeof inst.account?.avatar_url === "string") {
        avatarUrl = inst.account.avatar_url;
      }
      if (inst.permissions && typeof inst.permissions === "object") {
        scopes = Object.entries(inst.permissions).map(([k, v]) => `${k}:${v}`);
      }
    }

    const selectedRepos: string[] = [];
    if (reposResp.ok) {
      const repoPayload = (await reposResp.json()) as {
        repositories?: Array<{ full_name?: string }>;
      };
      if (Array.isArray(repoPayload.repositories)) {
        for (const repo of repoPayload.repositories) {
          if (typeof repo.full_name === "string" && repo.full_name) {
            selectedRepos.push(repo.full_name);
          }
        }
      }
    }

    return {
      externalAccountId,
      accountLabel,
      ...(avatarUrl ? { avatarUrl } : {}),
      selectedRepos,
      scopes,
    };
  } catch {
    return fallback;
  }
}
