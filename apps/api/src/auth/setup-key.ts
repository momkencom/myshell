import { timingSafeEqual } from "node:crypto";

const ADMIN_SETUP_PASSWORD_PATTERN = /^[0-9]{9}$/;

/** Return true when the configured setup password is strictly 9 ASCII digits. */
export function isValidAdminSetupPasswordFormat(value: string | undefined): value is string {
  return typeof value === "string" && ADMIN_SETUP_PASSWORD_PATTERN.test(value);
}

/** Compare the 9-digit first-admin setup password without leaking character-by-character timing. */
export function isValidAdminSetupPassword(
  suppliedPassword: string,
  configuredPassword: string | undefined,
): boolean {
  if (
    !isValidAdminSetupPasswordFormat(configuredPassword) ||
    !isValidAdminSetupPasswordFormat(suppliedPassword)
  ) {
    return false;
  }
  const expected = Buffer.from(configuredPassword, "utf8");
  const supplied = Buffer.from(suppliedPassword, "utf8");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
