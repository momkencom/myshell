import { describe, expect, it } from "vitest";
import { isValidAdminSetupKey } from "./setup-key.js";

describe("admin setup key", () => {
  const configured = "a".repeat(64);

  it("accepts the exact configured key", () => {
    expect(isValidAdminSetupKey(configured, configured)).toBe(true);
  });

  it("rejects a wrong key and keys with a different byte length", () => {
    expect(isValidAdminSetupKey("b".repeat(64), configured)).toBe(false);
    expect(isValidAdminSetupKey("a".repeat(63), configured)).toBe(false);
  });

  it("rejects missing or weak server configuration", () => {
    expect(isValidAdminSetupKey(configured, undefined)).toBe(false);
    expect(isValidAdminSetupKey(configured, "too-short")).toBe(false);
    expect(isValidAdminSetupKey("", configured)).toBe(false);
  });
});
