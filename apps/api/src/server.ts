import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { ExpressAdapter } from "@nestjs/platform-express";
import type { Express } from "express";
import { bootstrapPersistentVaultKey, getSqliteFilePath } from "@myshell/database";
import { AppModule } from "./app.module.js";
import { ApiExceptionFilter } from "./auth/http-exception.filter.js";
import { MyShellStore } from "./store/myshell.store.js";
import { HostDeviceService } from "./devices/host-device.service.js";
import { TriggersService } from "./triggers/triggers.service.js";

export { MyShellStore, HostDeviceService, TriggersService };

export async function mountNestApi(expressApp: Express): Promise<INestApplication> {
  if (process.env["VITEST"] !== "true") {
    bootstrapPersistentVaultKey(getSqliteFilePath());
  }
  const nestApp = await NestFactory.create(AppModule, new ExpressAdapter(expressApp), {
    logger: ["error", "warn"],
  });
  nestApp.getHttpAdapter().getInstance().set("trust proxy", 1);
  nestApp.useGlobalFilters(new ApiExceptionFilter());
  await nestApp.init();
  return nestApp;
}
