import { describe, expect, it } from "vitest";
import {
  extractVaultPlaceholderRefs,
  redactDynamicValues,
  redactSensitiveOutput,
} from "./redaction.js";

describe("redactSensitiveOutput", () => {
  it("redacts Bearer tokens, API keys, and env secrets", () => {
    const raw =
      "Authorization: Bearer abc123SECRET\nOPENAI=sk-proj1234567890abcdef\nDATABASE_URL=postgres://user:pass@host/db";
    const result = redactSensitiveOutput(raw);
    expect(result.redactedCount).toBe(3);
    expect(result.text).not.toContain("abc123SECRET");
    expect(result.text).not.toContain("sk-proj1234567890abcdef");
    expect(result.text).not.toContain("postgres://user:pass@host/db");
    expect(result.text).toContain("[REDACTED]");
  });

  it("caps output size when exceeding maxChars", () => {
    const long = "x".repeat(500);
    const result = redactSensitiveOutput(long, 100);
    expect(result.truncated).toBe(true);
    expect(result.text).toContain("truncated 400 chars");
  });
});

describe("extractVaultPlaceholderRefs", () => {
  it("extracts unique {{vault:...}} references from text or command payloads", () => {
    const text = 'curl -H "X-Key: {{vault:/prod/api_key}}" {{vault:staging/stripe}} and repeat {{vault:/prod/api_key}}';
    const refs = extractVaultPlaceholderRefs(text);
    expect(refs).toEqual(["vault:/prod/api_key", "vault:/staging/stripe"]);
  });

  it("returns empty array when no placeholders exist or are empty", () => {
    expect(extractVaultPlaceholderRefs("curl https://example.com")).toEqual([]);
    expect(extractVaultPlaceholderRefs("{{vault:}} {{other:val}}")).toEqual([]);
  });
});

describe("redactDynamicValues", () => {
  it("scrubs exact secrets and their base64 and url-encoded variants", () => {
    const superSecret = "super-secret-token-xyz-12345";
    const b64Secret = Buffer.from(superSecret).toString("base64");
    const output = `Executed with key=${superSecret} and token_b64=${b64Secret}`;

    const redacted = redactDynamicValues(output, [superSecret]);
    expect(redacted.text).not.toContain(superSecret);
    expect(redacted.text).not.toContain(b64Secret);
    expect(redacted.text).toContain("[REDACTED_SECRET]");
    expect(redacted.redactedCount).toBeGreaterThanOrEqual(2);
  });

  it("ignores very short or empty values to avoid accidental over-redaction", () => {
    const output = "ls -la /tmp";
    const redacted = redactDynamicValues(output, ["", "a", "ls"]);
    expect(redacted.text).toBe("ls -la /tmp");
    expect(redacted.redactedCount).toBe(0);
  });
});

