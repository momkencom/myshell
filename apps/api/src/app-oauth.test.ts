import crypto from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildProviderAuthorizeUrl,
  consumeAppOAuthState,
  createAppOAuthState,
  getOAuthProviderConfig,
  listOAuthProviderStatuses,
  parseCookieHeader,
  renderOAuthCallbackHtml,
  validateOAuthHttpsUrl,
  verifyWebhookSignature,
} from "./services/app-oauth.js";
import {
  buildGitHubAppInstallUrl,
  isValidGitHubAppSlug,
  signGitHubAppJwt,
} from "./services/github-app.js";

describe("app OAuth 2.0 helpers", () => {
  const originalGithubId = process.env["GITHUB_CLIENT_ID"];
  const originalGithubSecret = process.env["GITHUB_CLIENT_SECRET"];

  afterEach(() => {
    if (originalGithubId === undefined) delete process.env["GITHUB_CLIENT_ID"];
    else process.env["GITHUB_CLIENT_ID"] = originalGithubId;
    if (originalGithubSecret === undefined) delete process.env["GITHUB_CLIENT_SECRET"];
    else process.env["GITHUB_CLIENT_SECRET"] = originalGithubSecret;
  });

  it("enforces single-use state bound to browser nonce cookie", () => {
    const created = createAppOAuthState({ userUid: "u1", appId: "github" });
    expect(consumeAppOAuthState(created.state, "wrong-nonce")).toBeNull();
    // Single-use: even with correct nonce after failed lookup, state is invalidated
    expect(consumeAppOAuthState(created.state, created.nonce)).toBeNull();

    const fresh = createAppOAuthState({ userUid: "u1", appId: "gitlab", usePkce: true });
    expect(fresh.codeChallenge).toBeTruthy();
    const consumed = consumeAppOAuthState(fresh.state, fresh.nonce);
    expect(consumed?.userUid).toBe("u1");
    expect(consumed?.appId).toBe("gitlab");
    expect(consumed?.codeVerifier).toBeTruthy();
    expect(consumeAppOAuthState(fresh.state, fresh.nonce)).toBeNull();
  });

  it("builds dynamic provider authorize URLs with PKCE and extra params", () => {
    const github = getOAuthProviderConfig("github");
    expect(github).toBeDefined();
    if (!github) return;
    const ghUrl = new URL(
      buildProviderAuthorizeUrl(github, "gh-client-123", "state-abc", "https://app.example/auth/callback"),
    );
    expect(ghUrl.origin + ghUrl.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(ghUrl.searchParams.get("client_id")).toBe("gh-client-123");
    expect(ghUrl.searchParams.get("redirect_uri")).toBe("https://app.example/auth/callback");
    expect(ghUrl.searchParams.get("state")).toBe("state-abc");
    expect(ghUrl.searchParams.get("scope")).toBe("repo read:user");

    const notion = getOAuthProviderConfig("notion");
    expect(notion).toBeDefined();
    if (!notion) return;
    const notionUrl = new URL(
      buildProviderAuthorizeUrl(notion, "nt-1", "s2", "https://app.example/auth/callback"),
    );
    expect(notionUrl.searchParams.get("owner")).toBe("user");
  });

  it("reports provider configuration status without exposing secrets", () => {
    process.env["GITHUB_CLIENT_ID"] = "client-id";
    process.env["GITHUB_CLIENT_SECRET"] = "super-secret";
    const statuses = listOAuthProviderStatuses();
    const gh = statuses.find((s) => s.appId === "github");
    expect(gh?.configured).toBe(true);
    expect(JSON.stringify(gh)).not.toContain("super-secret");
    expect(JSON.stringify(gh)).not.toContain("client-id");
  });

  it("parses cookie headers and escapes script tags in callback HTML", () => {
    expect(parseCookieHeader("a=1; oauth_state_nonce=abc%2B123; c=3", "oauth_state_nonce")).toBe("abc+123");
    const html = renderOAuthCallbackHtml(false, { error: "</script><script>alert(1)</script>" });
    expect(html).not.toContain("</script><script>alert(1)</script>");
    expect(html).toContain("\\u003c/script>");
    expect(html).toContain("OAUTH_AUTH_ERROR");
  });

  it("verifies HMAC-SHA256 and GitLab webhook signatures with timing-safe comparison", () => {
    const secret = "whsec_test_secret_123";
    const body = JSON.stringify({ event: "issue.opened" });
    const sig = crypto.createHmac("sha256", secret).update(body, "utf8").digest("hex");

    expect(verifyWebhookSignature(body, secret, { "x-hub-signature-256": `sha256=${sig}` })).toBe(true);
    expect(verifyWebhookSignature(body, secret, { "x-myshell-signature": sig })).toBe(true);
    expect(verifyWebhookSignature(body, secret, { "x-gitlab-token": secret })).toBe(true);
    expect(verifyWebhookSignature(body, secret, { "x-hub-signature-256": "sha256=deadbeef" })).toBe(false);
    expect(verifyWebhookSignature(body, secret, {})).toBe(false);
  });

  it("validates dynamic OAuth URLs as HTTPS and blocks private/SSRF hosts", () => {
    expect(validateOAuthHttpsUrl("https://auth.example.com/oauth/authorize", "authorize")).toBe(
      "https://auth.example.com/oauth/authorize",
    );
    expect(() => validateOAuthHttpsUrl("http://auth.example.com/oauth", "authorize")).toThrow();
    expect(() => validateOAuthHttpsUrl("https://169.254.169.254/latest/meta-data", "token")).toThrow();
    expect(() => validateOAuthHttpsUrl("https://127.0.0.1/oauth", "token")).toThrow();
  });

  it("builds GitHub App installation URLs and signs verifiable RS256 JWTs", () => {
    expect(isValidGitHubAppSlug("myshell-platform")).toBe(true);
    expect(isValidGitHubAppSlug("../evil")).toBe(false);
    const installUrl = new URL(buildGitHubAppInstallUrl("myshell-platform", "state-xyz"));
    expect(installUrl.origin + installUrl.pathname).toBe(
      "https://github.com/apps/myshell-platform/installations/new",
    );
    expect(installUrl.searchParams.get("state")).toBe("state-xyz");

    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const privatePem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
    const jwt = signGitHubAppJwt("123456", privatePem);
    const parts = jwt.split(".");
    expect(parts).toHaveLength(3);
    const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
    const verifier = crypto.createVerify("RSA-SHA256");
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    expect(verifier.verify(publicKey, Buffer.from(sigB64, "base64url"))).toBe(true);
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
      iss: string;
      exp: number;
      iat: number;
    };
    expect(payload.iss).toBe("123456");
    expect(payload.exp).toBeGreaterThan(payload.iat);
  });
});
