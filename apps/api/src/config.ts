export type ApiEnvironment = "development" | "test" | "production";
export type ApiLogLevel = "trace" | "debug" | "info" | "warn" | "error" | "fatal";

export interface ApiConfig {
  environment: ApiEnvironment;
  host: string;
  port: number;
  logLevel: ApiLogLevel;
}

const ENVIRONMENTS = new Set<ApiEnvironment>(["development", "test", "production"]);
const LOG_LEVELS = new Set<ApiLogLevel>(["trace", "debug", "info", "warn", "error", "fatal"]);

type Environment = Readonly<Record<string, string | undefined>>;

/**
 * Parse process environment values once at startup. Invalid configuration fails
 * closed with a variable-specific error rather than silently coercing values.
 */
export function loadApiConfig(env: Environment = process.env): ApiConfig {
  const rawEnvironment = env.NODE_ENV ?? "development";
  if (!ENVIRONMENTS.has(rawEnvironment as ApiEnvironment)) {
    throw new Error("NODE_ENV must be development, test, or production.");
  }

  const host = (env.HOST ?? "127.0.0.1").trim();
  if (!host) {
    throw new Error("HOST must be a non-empty hostname or IP address.");
  }

  const rawPort = env.PORT ?? "3000";
  if (!/^\d+$/.test(rawPort)) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }
  const port = Number(rawPort);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }

  const rawLogLevel = env.LOG_LEVEL ?? "info";
  if (!LOG_LEVELS.has(rawLogLevel as ApiLogLevel)) {
    throw new Error("LOG_LEVEL must be trace, debug, info, warn, error, or fatal.");
  }

  return {
    environment: rawEnvironment as ApiEnvironment,
    host,
    port,
    logLevel: rawLogLevel as ApiLogLevel,
  };
}
