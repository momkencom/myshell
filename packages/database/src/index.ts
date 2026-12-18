export const DATABASE_PROVIDER = "sqlite" as const;
export const ORM = "drizzle-orm" as const;
export { db, type MyShellDb } from "./connection.js";
export * from "./schema.js";
export { applySqliteMigrations } from "./migrate.js";
export { getOrCreateUser } from "./users.js";
export { MyShellSqliteRepository, hashMcpToken } from "./sqlite.js";
export { DEMO_ACCOUNT_SEEDS, seedDemoAccounts, type DemoAccountSeed } from "./seed.js";
export {
  encryptSecretValue,
  decryptSecretValue,
  maskSecretValue,
  type EncryptedSecretPayload,
} from "./vault-crypto.js";

