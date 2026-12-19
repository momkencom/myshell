import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import {
  authSessions,
  db,
  decryptSecretValue,
  platformOAuthConfigs,
  users,
} from "@myshell/database";
import { getAppUrl } from "../services/app-oauth.js";
import { hashPassword, type LocalAuthUser } from "./local-auth.js";

export type SocialAuthProviderId = "github" | "google";

export const SOCIAL_CALLBACK_PATH = "/auth/social/callback";
export const SOCIAL_STATE_COOKIE_NAME = "myshell_oauth_login_nonce";
const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface SocialProviderDef {
  id: SocialAuthProviderId;
  name: string;
  authorizeUrl: string;
  tokenUrl: string;
  clientIdEnvVar: string;
  clientSecretEnvVar: string;
  scopes: string[];
  usePkce: boolean;
  setupUrl: string;
}

const SOCIAL_PROVIDERS: Record<SocialAuthProviderId, SocialProviderDef> = {
  github: {
    id: "github",
    name: "GitHub",
    authorizeUrl: "https://github.com/login/oauth/authorize",
    tokenUrl: "https://github.com/login/oauth/access_token",
    clientIdEnvVar: "GITHUB_CLIENT_ID",
    clientSecretEnvVar: "GITHUB_CLIENT_SECRET",
    scopes: ["read:user", "user:email"],
    usePkce: false,
    setupUrl: "https://github.com/settings/developers",
  },
  google: {
    id: "google",
    name: "Google",
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    clientIdEnvVar: "GOOGLE_CLIENT_ID",
    clientSecretEnvVar: "GOOGLE_CLIENT_SECRET",
    scopes: ["openid", "email", "profile"],
    usePkce: true,
    setupUrl: "https://console.cloud.google.com/apis/credentials",
  },
};

export interface SocialAuthProviderStatus {
  id: SocialAuthProviderId;
  name: string;
  configured: boolean;
  source: "database" | "env" | "missing";
  clientIdEnvVar: string;
  clientSecretEnvVar: string;
  redirectUri: string;
  setupUrl: string;
}

interface PendingSocialState {
  nonceHash: string;
  provider: SocialAuthProviderId;
  codeVerifier?: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __myshellSocialAuthStates?: Map<string, PendingSocialState>;
};

const pendingSocialStates = (globalStore.__myshellSocialAuthStates ??= new Map());

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function hashSessionToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function getSocialRedirectUri(): string {
  return `${getAppUrl()}${SOCIAL_CALLBACK_PATH}`;
}

export function isSocialProviderId(raw: string): raw is SocialAuthProviderId {
  return raw === "github" || raw === "google";
}

function readProviderCredentials(
  def: SocialProviderDef,
): { clientId: string; clientSecret: string; source: "database" | "env" } | null {
  try {
    const row = db
      .select()
      .from(platformOAuthConfigs)
      .where(eq(platformOAuthConfigs.appId, def.id))
      .limit(1)
      .get();
    if (
      row &&
      row.enabled &&
      row.clientId.trim() &&
      row.clientSecretCiphertext &&
      row.clientSecretIv &&
      row.clientSecretAuthTag
    ) {
      const secret = decryptSecretValue({
        ciphertext: row.clientSecretCiphertext,
        iv: row.clientSecretIv,
        authTag: row.clientSecretAuthTag,
      });
      if (secret.trim()) {
        return {
          clientId: row.clientId.trim(),
          clientSecret: secret.trim(),
          source: "database",
        };
      }
    }
  } catch {
    // Fall back to environment variables
  }

  const envId = process.env[def.clientIdEnvVar]?.trim();
  const envSecret = process.env[def.clientSecretEnvVar]?.trim();
  if (envId && envSecret) {
    return { clientId: envId, clientSecret: envSecret, source: "env" };
  }
  return null;
}

export function listSocialAuthProviders(): SocialAuthProviderStatus[] {
  const redirectUri = getSocialRedirectUri();
  return Object.values(SOCIAL_PROVIDERS).map((def) => {
    const creds = readProviderCredentials(def);
    return {
      id: def.id,
      name: def.name,
      configured: Boolean(creds),
      source: creds?.source ?? "missing",
      clientIdEnvVar: def.clientIdEnvVar,
      clientSecretEnvVar: def.clientSecretEnvVar,
      redirectUri,
      setupUrl: def.setupUrl,
    };
  });
}

function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeVerifier, codeChallenge };
}

export function buildSocialAuthorizeUrl(provider: SocialAuthProviderId):
  | {
      ok: true;
      url: string;
      nonce: string;
      redirectUri: string;
      provider: SocialAuthProviderId;
    }
  | {
      ok: false;
      error: "social-provider-not-configured";
      clientIdEnvVar: string;
      clientSecretEnvVar: string;
      redirectUri: string;
      setupUrl: string;
    } {
  const def = SOCIAL_PROVIDERS[provider];
  const redirectUri = getSocialRedirectUri();
  const creds = readProviderCredentials(def);
  if (!creds) {
    return {
      ok: false,
      error: "social-provider-not-configured",
      clientIdEnvVar: def.clientIdEnvVar,
      clientSecretEnvVar: def.clientSecretEnvVar,
      redirectUri,
      setupUrl: def.setupUrl,
    };
  }

  const now = Date.now();
  for (const [k, entry] of pendingSocialStates.entries()) {
    if (entry.expiresAt <= now) pendingSocialStates.delete(k);
  }
  while (pendingSocialStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingSocialStates.keys().next().value;
    if (!oldest) break;
    pendingSocialStates.delete(oldest);
  }

  const state = crypto.randomBytes(32).toString("hex");
  const nonce = crypto.randomBytes(32).toString("hex");
  const pkce = def.usePkce ? createPkcePair() : undefined;

  pendingSocialStates.set(state, {
    nonceHash: sha256Hex(nonce),
    provider,
    ...(pkce ? { codeVerifier: pkce.codeVerifier } : {}),
    expiresAt: now + STATE_TTL_MS,
  });

  const params = new URLSearchParams({
    client_id: creds.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: def.scopes.join(" "),
    state,
  });
  if (pkce) {
    params.set("code_challenge", pkce.codeChallenge);
    params.set("code_challenge_method", "S256");
  }
  if (provider === "google") {
    params.set("access_type", "online");
    params.set("prompt", "select_account");
  }

  return {
    ok: true,
    url: `${def.authorizeUrl}?${params.toString()}`,
    nonce,
    redirectUri,
    provider,
  };
}

export function consumeSocialAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): PendingSocialState | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingSocialStates.get(incomingState);
  if (!entry) return null;
  pendingSocialStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, "utf8");
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), "utf8");
  if (expectedBuf.length !== actualBuf.length) return null;
  if (!crypto.timingSafeEqual(expectedBuf, actualBuf)) return null;
  return entry;
}

async function fetchSocialProfile(
  provider: SocialAuthProviderId,
  accessToken: string,
): Promise<{ email: string; displayName: string | null }> {
  if (provider === "google") {
    const resp = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!resp.ok) throw new Error("google-userinfo-failed");
    const profile = (await resp.json()) as {
      email?: string;
      email_verified?: boolean;
      name?: string;
    };
    if (!profile.email || !profile.email_verified) {
      throw new Error("verified-email-required");
    }
    return {
      email: profile.email.trim().toLowerCase(),
      displayName: profile.name?.trim().slice(0, 100) || null,
    };
  }

  // GitHub
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "MyShell-Platform",
  };
  const [userResp, emailsResp] = await Promise.all([
    fetch("https://api.github.com/user", { headers, signal: AbortSignal.timeout(10_000) }),
    fetch("https://api.github.com/user/emails", { headers, signal: AbortSignal.timeout(10_000) }),
  ]);
  if (!userResp.ok) throw new Error("github-user-failed");
  const userJson = (await userResp.json()) as {
    name?: string | null;
    login?: string;
    email?: string | null;
  };
  let verifiedEmail = "";
  if (emailsResp.ok) {
    const emails = (await emailsResp.json()) as Array<{
      email?: string;
      primary?: boolean;
      verified?: boolean;
    }>;
    const primary = emails.find((e) => e.primary && e.verified && e.email);
    const anyVerified = emails.find((e) => e.verified && e.email);
    verifiedEmail = (primary?.email || anyVerified?.email || "").trim().toLowerCase();
  }
  if (!verifiedEmail && userJson.email) {
    verifiedEmail = userJson.email.trim().toLowerCase();
  }
  if (!verifiedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(verifiedEmail)) {
    throw new Error("verified-email-required");
  }
  const displayName = (userJson.name || userJson.login || "").trim().slice(0, 100) || null;
  return { email: verifiedEmail, displayName };
}

export async function completeSocialLoginCallback(input: {
  provider: SocialAuthProviderId;
  code: string;
  codeVerifier?: string;
}): Promise<{ user: LocalAuthUser; sessionToken: string }> {
  const def = SOCIAL_PROVIDERS[input.provider];
  const creds = readProviderCredentials(def);
  if (!creds) {
    throw new Error("social-provider-not-configured");
  }

  const tokenParams = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    code: input.code,
    redirect_uri: getSocialRedirectUri(),
  });
  if (input.codeVerifier) {
    tokenParams.set("code_verifier", input.codeVerifier);
  }

  const tokenResp = await fetch(def.tokenUrl, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: tokenParams,
    signal: AbortSignal.timeout(10_000),
  });
  const tokenData = (await tokenResp.json().catch(() => null)) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  } | null;
  if (!tokenResp.ok || !tokenData?.access_token) {
    throw new Error(tokenData?.error_description || tokenData?.error || "oauth-token-exchange-failed");
  }

  const profile = await fetchSocialProfile(input.provider, tokenData.access_token);
  const now = new Date();
  const nowIso = now.toISOString();
  const sessionToken = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  const existing = db
    .select({
      uid: users.uid,
      email: users.email,
      displayName: users.displayName,
      role: users.role,
    })
    .from(users)
    .where(eq(users.email, profile.email))
    .limit(1)
    .get();

  let user: LocalAuthUser;
  if (existing) {
    user = {
      uid: existing.uid,
      email: existing.email,
      displayName: existing.displayName,
      isAdmin: existing.role === "admin",
    };
  } else {
    // Always provision social sign-ups with least-privilege "member" role.
    const uid = crypto.randomBytes(18).toString("base64url");
    const randomUnusablePassword = crypto.randomBytes(48).toString("hex");
    const passwordHash = await hashPassword(randomUnusablePassword);
    db.insert(users)
      .values({
        uid,
        email: profile.email,
        displayName: profile.displayName,
        passwordHash,
        role: "member",
        createdAt: nowIso,
      })
      .run();
    user = {
      uid,
      email: profile.email,
      displayName: profile.displayName,
      isAdmin: false,
    };
  }

  db.insert(authSessions)
    .values({
      id: crypto.randomBytes(16).toString("hex"),
      userUid: user.uid,
      tokenHash: hashSessionToken(sessionToken),
      expiresAt,
      createdAt: nowIso,
    })
    .run();

  return { user, sessionToken };
}

export function renderSocialAuthCallbackHtml(
  success: boolean,
  detail?: { provider?: string; error?: string },
): string {
  const payload = success
    ? { type: "MYSHELL_SOCIAL_AUTH_SUCCESS", provider: detail?.provider }
    : {
        type: "MYSHELL_SOCIAL_AUTH_ERROR",
        provider: detail?.provider,
        error: detail?.error || "Authentication failed",
      };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const statusText = success
    ? "Sign-in successful. This window will close automatically."
    : "Sign-in failed. You can close this window and try again.";

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Sign-In Callback</title></head>
  <body>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
