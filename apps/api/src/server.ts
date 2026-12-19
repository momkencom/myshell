import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { ExpressAdapter } from "@nestjs/platform-express";
import type { Express } from "express";
import { bootstrapPersistentVaultKey, getSqliteFilePath, seedDemoAccounts } from "@myshell/database";
import { AppModule } from "./app.module.js";
import { ApiExceptionFilter } from "./auth/http-exception.filter.js";
import { MyShellStore } from "./store/myshell.store.js";

export { MyShellStore };

export async function mountNestApi(expressApp: Express): Promise<INestApplication> {
  if (process.env["VITEST"] !== "true") {
    bootstrapPersistentVaultKey(getSqliteFilePath());
  }
  if (process.env["MYSHELL_SEED_DEMO"] !== "false" && process.env["VITEST"] !== "true") {
    await seedDemoAccounts();
  }
  const nestApp = await NestFactory.create(AppModule, new ExpressAdapter(expressApp), {
    logger: ["error", "warn"],
  });
  nestApp.getHttpAdapter().getInstance().set("trust proxy", 1);
  nestApp.useGlobalFilters(new ApiExceptionFilter());
  await nestApp.init();
  return nestApp;
}
