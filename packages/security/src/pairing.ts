import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

const PAIRING_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const PAIRING_CODE_LENGTH = 12;
const MIN_PEPPER_LENGTH = 32;
const DIGEST_PATTERN = /^[a-f0-9]{64}$/;

function assertPepper(pepper: string): void {
  if (typeof pepper !== "string" || Buffer.byteLength(pepper, "utf8") < MIN_PEPPER_LENGTH) {
    throw new Error("Pairing pepper must contain at least 32 bytes.");
  }
}

function isValidPairingCode(code: string): boolean {
  return typeof code === "string"
    && code.length === PAIRING_CODE_LENGTH
    && [...code].every((character) => PAIRING_ALPHABET.includes(character));
}

/** Generates a 60-bit, human-readable one-time pairing secret. */
export function createPairingCode(): string {
  let code = "";
  for (let index = 0; index < PAIRING_CODE_LENGTH; index += 1) {
    code += PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)];
  }
  return code;
}

/** Returns an HMAC-SHA256 digest; persist only this digest, never the raw code. */
export function hashPairingCode(code: string, pepper: string): string {
  assertPepper(pepper);
  if (!isValidPairingCode(code)) throw new Error("Pairing code has an invalid format.");
  return createHmac("sha256", pepper)
    .update("myshell:device-pairing:v1:")
    .update(code, "utf8")
    .digest("hex");
}

/** Constant-time digest comparison for a candidate code. */
export function verifyPairingCode(code: string, pepper: string, expectedDigest: string): boolean {
  if (!isValidPairingCode(code) || !DIGEST_PATTERN.test(expectedDigest)) return false;
  try {
    const actual = Buffer.from(hashPairingCode(code, pepper), "hex");
    const expected = Buffer.from(expectedDigest, "hex");
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
