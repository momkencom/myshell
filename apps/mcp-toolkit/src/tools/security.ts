import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { redactSensitiveOutput } from "@myshell/security";

export interface ToolkitToolResult {
  ok: boolean;
  text: string;
  isError?: boolean;
  redactedCount?: number;
}

export interface ToolkitToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    additionalProperties: false;
    required?: string[];
    properties: Record<string, unknown>;
  };
}

const MAX_INPUT_TEXT = 128 * 1024;
const HASH_ALGORITHMS = new Set(["sha256", "sha384", "sha512", "sha1", "md5"]);
const SECRET_PATTERNS: Array<{ id: string; label: string; regex: RegExp }> = [
  { id: "private-key", label: "Private Key Block", regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g },
  { id: "aws-access-key", label: "AWS Access Key ID", regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { id: "github-pat", label: "GitHub Token", regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g },
  { id: "github-fine-pat", label: "GitHub Fine-Grained Token", regex: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/g },
  { id: "openai-sk", label: "API Secret Key (sk-)", regex: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { id: "slack-token", label: "Slack Token", regex: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g },
  { id: "jwt", label: "JSON Web Token", regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  {
    id: "generic-secret-assign",
    label: "Hardcoded Credential Assignment",
    regex: /\b(?:password|passwd|secret|api_key|apikey|access_token)\s*[:=]\s*["']?[^\s"']{8,}["']?/gi,
  },
];

export const SECURITY_TOOL_DEFINITIONS: ToolkitToolDefinition[] = [
  {
    name: "util_hash_digest",
    description:
      "Compute a cryptographic hash (sha256, sha384, sha512, sha1, md5) or HMAC digest for text input.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["text"],
      properties: {
        text: { type: "string", maxLength: MAX_INPUT_TEXT },
        algorithm: {
          type: "string",
          enum: ["sha256", "sha384", "sha512", "sha1", "md5"],
          description: "Defaults to sha256",
        },
        hmacKey: {
          type: "string",
          maxLength: 4096,
          description: "Optional HMAC secret key; computes HMAC when provided",
        },
        encoding: {
          type: "string",
          enum: ["hex", "base64", "base64url"],
          description: "Defaults to hex",
        },
      },
    },
  },
  {
    name: "util_uuid_generate",
    description: "Generate cryptographically random UUID v4 values or URL-safe random tokens.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        mode: { type: "string", enum: ["uuid", "token", "hex"], description: "Defaults to uuid" },
        count: { type: "integer", minimum: 1, maximum: 20, description: "Defaults to 1" },
        bytes: {
          type: "integer",
          minimum: 16,
          maximum: 64,
          description: "Byte length for token/hex mode (defaults to 32)",
        },
      },
    },
  },
  {
    name: "util_base64",
    description: "Encode or decode UTF-8 text using standard Base64 or URL-safe Base64URL.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["action", "input"],
      properties: {
        action: { type: "string", enum: ["encode", "decode"] },
        input: { type: "string", maxLength: MAX_INPUT_TEXT },
        urlSafe: { type: "boolean", description: "Use base64url instead of standard base64" },
      },
    },
  },
  {
    name: "util_jwt_decode",
    description:
      "Decode a JWT header and payload claims without verifying its cryptographic signature, reporting expiry status.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["token"],
      properties: {
        token: { type: "string", maxLength: 16_384 },
      },
    },
  },
  {
    name: "util_secret_scan",
    description:
      "Scan text, configs, or diffs for leaked tokens, private keys, and credential assignments (returns redacted summary only).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["text"],
      properties: {
        text: { type: "string", maxLength: MAX_INPUT_TEXT },
      },
    },
  },
  {
    name: "util_password_entropy",
    description:
      "Estimate entropy bits, character classes, and strength grade of a password or key without echoing the raw value.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["value"],
      properties: {
        value: { type: "string", maxLength: 512 },
      },
    },
  },
];

function checkAllowedKeys(args: Record<string, unknown>, allowed: string[]): string | null {
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) return `Unexpected argument '${key}'`;
  }
  return null;
}

export function executeSecurityTool(name: string, args: Record<string, unknown>): ToolkitToolResult | null {
  if (name === "util_hash_digest") {
    const err = checkAllowedKeys(args, ["text", "algorithm", "hmacKey", "encoding"]);
    if (err || typeof args["text"] !== "string" || args["text"].length > MAX_INPUT_TEXT) {
      return { ok: false, isError: true, text: err ?? "Invalid 'text' argument for util_hash_digest" };
    }
    const algorithm = typeof args["algorithm"] === "string" ? args["algorithm"].toLowerCase() : "sha256";
    if (!HASH_ALGORITHMS.has(algorithm)) {
      return { ok: false, isError: true, text: `Unsupported hash algorithm '${algorithm}'` };
    }
    const encoding =
      args["encoding"] === "base64" || args["encoding"] === "base64url" ? args["encoding"] : "hex";
    const hmacKey = typeof args["hmacKey"] === "string" ? args["hmacKey"] : undefined;
    const hasher = hmacKey !== undefined ? createHmac(algorithm, hmacKey) : createHash(algorithm);
    hasher.update(args["text"], "utf8");
    const digest = hasher.digest(encoding);
    return {
      ok: true,
      text: JSON.stringify(
        {
          algorithm,
          mode: hmacKey !== undefined ? "hmac" : "hash",
          encoding,
          inputBytes: Buffer.byteLength(args["text"], "utf8"),
          digest,
        },
        null,
        2,
      ),
    };
  }

  if (name === "util_uuid_generate") {
    const err = checkAllowedKeys(args, ["mode", "count", "bytes"]);
    if (err) return { ok: false, isError: true, text: err };
    const mode = args["mode"] === "token" || args["mode"] === "hex" ? args["mode"] : "uuid";
    const rawCount = typeof args["count"] === "number" ? args["count"] : 1;
    const count = Math.min(20, Math.max(1, Math.trunc(rawCount)));
    const rawBytes = typeof args["bytes"] === "number" ? args["bytes"] : 32;
    const bytes = Math.min(64, Math.max(16, Math.trunc(rawBytes)));
    const values: string[] = [];
    for (let i = 0; i < count; i++) {
      if (mode === "uuid") values.push(randomUUID());
      else if (mode === "token") values.push(randomBytes(bytes).toString("base64url"));
      else values.push(randomBytes(bytes).toString("hex"));
    }
    return {
      ok: true,
      text: JSON.stringify({ mode, count, ...(mode === "uuid" ? {} : { bytes }), values }, null, 2),
    };
  }

  if (name === "util_base64") {
    const err = checkAllowedKeys(args, ["action", "input", "urlSafe"]);
    if (
      err ||
      (args["action"] !== "encode" && args["action"] !== "decode") ||
      typeof args["input"] !== "string" ||
      args["input"].length > MAX_INPUT_TEXT
    ) {
      return { ok: false, isError: true, text: err ?? "Invalid arguments for util_base64" };
    }
    const encoding = args["urlSafe"] === true ? "base64url" : "base64";
    try {
      const output =
        args["action"] === "encode"
          ? Buffer.from(args["input"], "utf8").toString(encoding)
          : Buffer.from(args["input"], encoding).toString("utf8");
      const redacted = redactSensitiveOutput(output);
      return {
        ok: true,
        redactedCount: redacted.redactedCount,
        text: JSON.stringify({ action: args["action"], encoding, output: redacted.text }, null, 2),
      };
    } catch {
      return { ok: false, isError: true, text: "Failed to decode Base64 input" };
    }
  }

  if (name === "util_jwt_decode") {
    const err = checkAllowedKeys(args, ["token"]);
    if (err || typeof args["token"] !== "string" || args["token"].length > 16_384) {
      return { ok: false, isError: true, text: err ?? "Invalid 'token' argument for util_jwt_decode" };
    }
    const cleaned = args["token"].trim().replace(/^Bearer\s+/i, "");
    const parts = cleaned.split(".");
    if (parts.length !== 3 || !parts[0] || !parts[1]) {
      return { ok: false, isError: true, text: "Input does not have 3 dot-separated JWT segments" };
    }
    try {
      const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8")) as Record<string, unknown>;
      const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
      const nowSec = Math.floor(Date.now() / 1000);
      const exp = typeof payload["exp"] === "number" ? payload["exp"] : null;
      const nbf = typeof payload["nbf"] === "number" ? payload["nbf"] : null;
      const iat = typeof payload["iat"] === "number" ? payload["iat"] : null;
      const expired = exp !== null ? nowSec >= exp : null;
      const notYetValid = nbf !== null ? nowSec < nbf : null;

      return {
        ok: true,
        text: JSON.stringify(
          {
            signatureVerified: false,
            warning: "Header and payload decoded only; cryptographic signature was NOT verified.",
            header,
            payload,
            timestamps: {
              ...(iat !== null ? { issuedAt: new Date(iat * 1000).toISOString() } : {}),
              ...(nbf !== null ? { notBefore: new Date(nbf * 1000).toISOString() } : {}),
              ...(exp !== null ? { expiresAt: new Date(exp * 1000).toISOString() } : {}),
            },
            expired,
            notYetValid,
          },
          null,
          2,
        ),
      };
    } catch {
      return { ok: false, isError: true, text: "Invalid Base64URL JSON inside JWT header or payload" };
    }
  }

  if (name === "util_secret_scan") {
    const err = checkAllowedKeys(args, ["text"]);
    if (err || typeof args["text"] !== "string" || args["text"].length > MAX_INPUT_TEXT) {
      return { ok: false, isError: true, text: err ?? "Invalid 'text' argument for util_secret_scan" };
    }
    const text = args["text"];
    const findings: Array<{ id: string; label: string; count: number; lines: number[] }> = [];
    for (const pattern of SECRET_PATTERNS) {
      const regex = new RegExp(pattern.regex.source, pattern.regex.flags);
      let count = 0;
      const lineSet = new Set<number>();
      let match: RegExpExecArray | null;
      while ((match = regex.exec(text)) !== null) {
        count += 1;
        const line = text.slice(0, match.index).split("\n").length;
        if (lineSet.size < 10) lineSet.add(line);
        if (count >= 100) break;
      }
      if (count > 0) {
        findings.push({ id: pattern.id, label: pattern.label, count, lines: [...lineSet] });
      }
    }
    const redacted = redactSensitiveOutput(text);
    return {
      ok: true,
      redactedCount: redacted.redactedCount,
      text: JSON.stringify(
        {
          clean: findings.length === 0 && redacted.redactedCount === 0,
          totalFindings: findings.reduce((sum, f) => sum + f.count, 0),
          redactorMatches: redacted.redactedCount,
          findings,
        },
        null,
        2,
      ),
    };
  }

  if (name === "util_password_entropy") {
    const err = checkAllowedKeys(args, ["value"]);
    if (err || typeof args["value"] !== "string" || args["value"].length > 512) {
      return { ok: false, isError: true, text: err ?? "Invalid 'value' argument for util_password_entropy" };
    }
    const value = args["value"];
    const hasLower = /[a-z]/.test(value);
    const hasUpper = /[A-Z]/.test(value);
    const hasDigit = /\d/.test(value);
    const hasSymbol = /[^a-zA-Z0-9]/.test(value);
    let pool = 0;
    if (hasLower) pool += 26;
    if (hasUpper) pool += 26;
    if (hasDigit) pool += 10;
    if (hasSymbol) pool += 33;
    const entropyBits = value.length > 0 && pool > 0 ? Math.round(value.length * Math.log2(pool) * 10) / 10 : 0;
    const warnings: string[] = [];
    if (value.length < 12) warnings.push("Shorter than 12 characters");
    if (/^(.)\1+$/.test(value)) warnings.push("Single repeated character");
    if (/(?:1234|abcd|qwerty|password)/i.test(value)) warnings.push("Contains common sequence or word");
    const grade =
      entropyBits >= 80 && warnings.length === 0
        ? "strong"
        : entropyBits >= 60
          ? "good"
          : entropyBits >= 40
            ? "fair"
            : "weak";

    return {
      ok: true,
      text: JSON.stringify(
        {
          length: value.length,
          characterClasses: { lower: hasLower, upper: hasUpper, digit: hasDigit, symbol: hasSymbol },
          poolSize: pool,
          entropyBits,
          grade,
          warnings,
        },
        null,
        2,
      ),
    };
  }

  return null;
}
