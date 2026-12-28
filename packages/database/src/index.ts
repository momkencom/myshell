export const DATABASE_PROVIDER = "sqlite" as const;
export const ORM = "drizzle-orm" as const;
export { db, sqliteDatabase, getSqliteFilePath, type MyShellDb } from "./connection.js";
export * from "./schema.js";
export { applySqliteMigrations } from "./migrate.js";
export { getOrCreateUser } from "./users.js";
export { MyShellSqliteRepository, hashMcpToken } from "./sqlite.js";
export {
  bootstrapPersistentVaultKey,
  getVaultKeySource,
  encryptSecretValue,
  decryptSecretValue,
  maskSecretValue,
  type EncryptedSecretPayload,
  type VaultKeySource,
} from "./vault-crypto.js";
export * from "./mcp-registry.js";
export * from "./device-verification.js";
export * from "./discovered-assets.js";
export * from "./gateway-repository.js";

