import { describe, expect, it } from "vitest";
import { redactSensitiveOutput } from "./redaction.js";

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
