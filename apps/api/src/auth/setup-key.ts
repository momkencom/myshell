import { timingSafeEqual } from "node:crypto";

/** Compare the first-admin bootstrap key without leaking character-by-character timing. */
export function isValidAdminSetupKey(suppliedKey: string, configuredKey: string | undefined): boolean {
  if (!configuredKey || configuredKey.length < 32 || !suppliedKey) return false;
  const expected = Buffer.from(configuredKey, "utf8");
  const supplied = Buffer.from(suppliedKey, "utf8");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
