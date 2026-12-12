import { describe, expect, it } from "vitest";
import { createPairingCode, hashPairingCode, verifyPairingCode } from "./pairing.js";

describe("device pairing credentials", () => {
  it("generates a high-entropy code in the documented unambiguous alphabet", () => {
    const code = createPairingCode();
    expect(code).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{12}$/);
  });

  it("stores a peppered digest rather than the raw pairing code", () => {
    const code = "23456789ABCD";
    const digest = hashPairingCode(code, "test-pepper-with-sufficient-length");
    expect(digest).not.toContain(code);
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("verifies only the matching code and pepper", () => {
    const code = "23456789ABCD";
    const pepper = "test-pepper-with-sufficient-length";
    const digest = hashPairingCode(code, pepper);
    expect(verifyPairingCode(code, pepper, digest)).toBe(true);
    expect(verifyPairingCode("23456789ABCE", pepper, digest)).toBe(false);
    expect(verifyPairingCode(code, "different-pepper-with-sufficient-length", digest)).toBe(false);
  });

  it("rejects malformed codes and weak server peppers", () => {
    expect(() => hashPairingCode("bad", "test-pepper-with-sufficient-length")).toThrow();
    expect(() => hashPairingCode("23456789ABCD", "short")).toThrow();
    expect(verifyPairingCode("bad", "test-pepper-with-sufficient-length", "0".repeat(64))).toBe(false);
  });
});
