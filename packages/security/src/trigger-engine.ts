import crypto from "node:crypto";

export interface WebhookSignatureCheck {
  valid: boolean;
  scheme: string;
  reason?: string;
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const aClean = aHex.trim().toLowerCase();
  const bClean = bHex.trim().toLowerCase();
  if (!/^[a-f0-9]+$/.test(aClean) || aClean.length !== bClean.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(aClean, "hex"), Buffer.from(bClean, "hex"));
}

function readHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== target) continue;
    if (Array.isArray(v)) return v[0];
    return v;
  }
  return undefined;
}

export function verifyWebhookSignature(
  rawBody: string,
  secret: string,
  headers: Record<string, string | string[] | undefined>,
): WebhookSignatureCheck {
  if (!secret) {
    return { valid: false, scheme: "none", reason: "missing-signing-secret" };
  }

  // 1. Timestamped `t=<sec>,v1=<hex>` (MyShell signed envelope or Stripe)
  const rawTimestampedSig =
    readHeader(headers, "x-myshell-signature") ?? readHeader(headers, "stripe-signature");
  if (rawTimestampedSig && rawTimestampedSig.includes("v1=") && rawTimestampedSig.includes("t=")) {
    const scheme = readHeader(headers, "x-myshell-signature") ? "myshell-t-v1" : "stripe-v1";
    const parts = Object.fromEntries(
      rawTimestampedSig.split(",").map((kv) => {
        const idx = kv.indexOf("=");
        return idx > 0 ? [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()] : ["", ""];
      }),
    );
    const ts = parts["t"];
    const v1 = parts["v1"];
    if (!ts || !v1) {
      return { valid: false, scheme, reason: "malformed-timestamped-signature" };
    }
    const expectedHex = crypto
      .createHmac("sha256", secret)
      .update(`${ts}.${rawBody}`, "utf8")
      .digest("hex");
    return timingSafeHexEqual(v1, expectedHex)
      ? { valid: true, scheme }
      : { valid: false, scheme, reason: "signature-mismatch" };
  }

  // 2. MyShell / GitHub standard SHA-256 HMAC: `sha256=<hex>`
  const myshellSig = readHeader(headers, "x-myshell-signature-256") ?? readHeader(headers, "x-myshell-signature");
  const githubSig = readHeader(headers, "x-hub-signature-256");
  const genericSig = myshellSig ?? githubSig;
  if (genericSig) {
    const scheme = myshellSig ? "myshell-hmac-sha256" : "github-sha256";
    const providedHex = genericSig.startsWith("sha256=") ? genericSig.slice(7) : genericSig;
    const expectedHex = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
    return timingSafeHexEqual(providedHex, expectedHex)
      ? { valid: true, scheme }
      : { valid: false, scheme, reason: "signature-mismatch" };
  }

  // 3. Slack format: `v0=<hex>` with `x-slack-request-timestamp`
  const slackSig = readHeader(headers, "x-slack-signature");
  const slackTs = readHeader(headers, "x-slack-request-timestamp");
  if (slackSig && slackTs) {
    const providedHex = slackSig.startsWith("v0=") ? slackSig.slice(3) : slackSig;
    const expectedHex = crypto
      .createHmac("sha256", secret)
      .update(`v0:${slackTs}:${rawBody}`, "utf8")
      .digest("hex");
    return timingSafeHexEqual(providedHex, expectedHex)
      ? { valid: true, scheme: "slack-v0" }
      : { valid: false, scheme: "slack-v0", reason: "signature-mismatch" };
  }

  return { valid: false, scheme: "missing", reason: "missing-signature-header" };
}

export function signOutboundWebhookPayload(
  rawBody: string,
  secret: string,
  timestampSec = Math.floor(Date.now() / 1000),
): { signatureHeader: string; timestampHeader: string } {
  const digest = crypto
    .createHmac("sha256", secret)
    .update(`${timestampSec}.${rawBody}`, "utf8")
    .digest("hex");
  return {
    signatureHeader: `t=${timestampSec},v1=${digest}`,
    timestampHeader: String(timestampSec),
  };
}

function getDotPath(payload: Record<string, unknown>, path: string): unknown {
  const parts = path.split(".").filter(Boolean);
  let cur: unknown = payload;
  for (const part of parts) {
    if (typeof cur !== "object" || cur === null || Array.isArray(cur)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

export function matchesEventFilter(
  filter: Record<string, unknown> | undefined | null,
  payload: unknown,
): boolean {
  if (!filter || Object.keys(filter).length === 0) return true;
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return false;
  }
  const obj = payload as Record<string, unknown>;
  for (const [key, expected] of Object.entries(filter)) {
    const actual = getDotPath(obj, key);
    if (expected && typeof expected === "object" && !Array.isArray(expected)) {
      const op = expected as {
        in?: unknown[];
        equals?: unknown;
        notEquals?: unknown;
        contains?: string;
        exists?: boolean;
      };
      if (op.exists !== undefined) {
        if (op.exists && actual === undefined) return false;
        if (!op.exists && actual !== undefined) return false;
      }
      if (op.equals !== undefined && actual !== op.equals) return false;
      if (op.notEquals !== undefined && actual === op.notEquals) return false;
      if (Array.isArray(op.in) && !op.in.includes(actual)) return false;
      if (typeof op.contains === "string") {
        if (typeof actual !== "string" || !actual.toLowerCase().includes(op.contains.toLowerCase())) {
          return false;
        }
      }
      continue;
    }
    if (Array.isArray(expected)) {
      if (!expected.includes(actual)) return false;
      continue;
    }
    if (actual !== expected) return false;
  }
  return true;
}

export function computeRetryDelayMs(attemptNumber: number, baseMs = 15_000, maxMs = 15 * 60_000): number {
  const exp = Math.max(0, Math.min(8, Math.floor(attemptNumber) - 1));
  return Math.min(maxMs, baseMs * 2 ** exp);
}
