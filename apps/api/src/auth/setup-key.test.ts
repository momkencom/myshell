import { describe, expect, it } from "vitest";
import {
  isValidAdminSetupPassword,
  isValidAdminSetupPasswordFormat,
} from "./setup-key.js";

describe("admin setup password (9 digits)", () => {
  const configured = "482917365";

  it("accepts the exact configured 9-digit password", () => {
    expect(isValidAdminSetupPasswordFormat(configured)).toBe(true);
    expect(isValidAdminSetupPassword(configured, configured)).toBe(true);
  });

  it("rejects wrong passwords, wrong lengths, and non-digit characters", () => {
    expect(isValidAdminSetupPassword("482917366", configured)).toBe(false);
    expect(isValidAdminSetupPassword("48291736", configured)).toBe(false);
    expect(isValidAdminSetupPassword("4829173650", configured)).toBe(false);
    expect(isValidAdminSetupPassword("48291a365", configured)).toBe(false);
    expect(isValidAdminSetupPassword(" 482917365", configured)).toBe(false);
    expect(isValidAdminSetupPassword("٤٨٢٩١٧٣٦٥", configured)).toBe(false);
  });

  it("rejects missing or non-9-digit server configuration", () => {
    expect(isValidAdminSetupPassword(configured, undefined)).toBe(false);
    expect(isValidAdminSetupPassword(configured, "12345678")).toBe(false);
    expect(isValidAdminSetupPassword(configured, "1234567890")).toBe(false);
    expect(isValidAdminSetupPassword(configured, "a".repeat(64))).toBe(false);
    expect(isValidAdminSetupPassword("", configured)).toBe(false);
    expect(isValidAdminSetupPasswordFormat("abc123456")).toBe(false);
  });
});
