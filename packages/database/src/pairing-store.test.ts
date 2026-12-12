import { describe, expect, it } from "vitest";
import { constantTimeDigestEqual } from "./pairing-store.js";

describe("pairing digest comparison", () => {
  it("accepts matching SHA-256 hex digests", () => {
    const digest = "ab".repeat(32);
    expect(constantTimeDigestEqual(digest, digest)).toBe(true);
  });

  it("rejects a different valid digest", () => {
    expect(constantTimeDigestEqual("ab".repeat(32), "ac".repeat(32))).toBe(false);
  });

  it("rejects malformed or wrong-length digests", () => {
    expect(constantTimeDigestEqual("bad", "bad")).toBe(false);
    expect(constantTimeDigestEqual("ab".repeat(32), "AB".repeat(32))).toBe(false);
  });
});
