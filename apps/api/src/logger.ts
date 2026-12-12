import type { LoggerService } from "@nestjs/common";
import pino, { type Logger } from "pino";
import type { ApiLogLevel } from "./config.js";

export function createStructuredLogger(level: ApiLogLevel): Logger {
  return pino({
    level,
    base: { service: "myshell-api" },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: ["req.headers.authorization", "password", "token", "*.token"],
      censor: "[REDACTED]",
    },
  });
}

export class StructuredNestLogger implements LoggerService {
  constructor(private readonly logger: Logger) {}

  log(message: unknown, ...optionalParams: unknown[]): void {
    this.logger.info({ context: this.context(optionalParams) }, String(message));
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    const stack = optionalParams.find((value) => typeof value === "string" && value.includes("\n"));
    this.logger.error(
      { context: this.context(optionalParams), ...(stack ? { stack } : {}) },
      String(message),
    );
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.logger.warn({ context: this.context(optionalParams) }, String(message));
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    this.logger.debug({ context: this.context(optionalParams) }, String(message));
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    this.logger.trace({ context: this.context(optionalParams) }, String(message));
  }

  fatal(message: unknown, ...optionalParams: unknown[]): void {
    this.logger.fatal({ context: this.context(optionalParams) }, String(message));
  }

  private context(params: unknown[]): string | undefined {
    return params.find((value): value is string => typeof value === "string" && !value.includes("\n"));
  }
}
