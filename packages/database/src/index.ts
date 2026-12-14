export const DATABASE_PROVIDER = "sqlite" as const;
export const ORM = "drizzle-orm" as const;
export { MyShellSqliteRepository, MyShellSqliteRepository as MyShellPostgresRepository, hashMcpToken } from "./postgres.js";
