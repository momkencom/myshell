import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface EncryptedSecretPayload {
  ciphertext: string;
  iv: string;
  authTag: string;
  maskedHint: string;
}

export type VaultKeySource = "env" | "local-file" | "unset";

let detectedKeySource: VaultKeySource | null = null;

export function getVaultKeySource(): VaultKeySource {
  if (!process.env["MYSHELL_VAULT_KEY"]?.trim()) return "unset";
  return detectedKeySource ?? "env";
}

export function bootstrapPersistentVaultKey(sqlitePath: string | null): VaultKeySource {
  if (process.env["MYSHELL_VAULT_KEY"]?.trim()) {
    detectedKeySource = "env";
    return "env";
  }
  if (!sqlitePath || sqlitePath === ":memory:") {
    return "unset";
  }
  const keyFile = path.resolve(path.dirname(sqlitePath), ".myshell-vault.key");
  try {
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, "utf8").trim();
      if (existing.length >= 16) {
        process.env["MYSHELL_VAULT_KEY"] = existing;
        detectedKeySource = "local-file";
        return "local-file";
      }
    }
    fs.mkdirSync(path.dirname(keyFile), { recursive: true, mode: 0o700 });
    const generated = crypto.randomBytes(32).toString("base64url");
    try {
      fs.writeFileSync(keyFile, `${generated}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
      process.env["MYSHELL_VAULT_KEY"] = generated;
    } catch {
      const raced = fs.readFileSync(keyFile, "utf8").trim();
      if (raced.length >= 16) {
        process.env["MYSHELL_VAULT_KEY"] = raced;
      }
    }
    detectedKeySource = "local-file";
    return "local-file";
  } catch (err) {
    console.warn("Unable to bootstrap persistent local vault key:", err);
    return "unset";
  }
}

function resolveVaultKey(customKeyMaterial?: string): Buffer {
  const configured =
    customKeyMaterial?.trim() || process.env["MYSHELL_VAULT_KEY"]?.trim();
  if (!configured) {
    throw new Error(
      "MYSHELL_VAULT_KEY is required to encrypt or decrypt stored secrets. " +
        "Configure a stable key before using Vault, Service tokens, or secret environment variables.",
    );
  }
  return crypto.createHash("sha256").update(configured, "utf8").digest();
}

export function maskSecretValue(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (!trimmed) return "••••";
  if (trimmed.length <= 4) return "••••";
  const tail = trimmed.slice(-4);
  return `••••••••${tail}`;
}

export function encryptSecretValue(
  plaintext: string,
  customKeyMaterial?: string,
): EncryptedSecretPayload {
  const key = resolveVaultKey(customKeyMaterial);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    maskedHint: maskSecretValue(plaintext),
  };
}

export function decryptSecretValue(
  payload: { ciphertext: string; iv: string; authTag: string },
  customKeyMaterial?: string,
): string {
  const key = resolveVaultKey(customKeyMaterial);
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(payload.iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(payload.authTag, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, "base64")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}
