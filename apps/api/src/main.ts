import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter } from "@nestjs/platform-fastify";
import { AppModule } from "./app.module.js";
import { loadApiConfig } from "./config.js";
import { createStructuredLogger, StructuredNestLogger } from "./logger.js";

export async function bootstrap(): Promise<void> {
  const config = loadApiConfig();
  const logger = createStructuredLogger(config.logLevel);
  const app = await NestFactory.create(
    AppModule,
    new FastifyAdapter(),
    { logger: new StructuredNestLogger(logger) },
  );

  app.enableShutdownHooks();
  await app.listen(config.port, config.host);
  logger.info({ host: config.host, port: config.port }, "MyShell API started");
}

if (process.env.NODE_ENV !== "test") {
  bootstrap().catch((error: unknown) => {
    const logger = createStructuredLogger("error");
    logger.fatal({ error }, "MyShell API failed to start");
    process.exitCode = 1;
  });
}
