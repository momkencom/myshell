import { Controller, Get, HttpCode, HttpStatus } from "@nestjs/common";
import { getLivenessStatus, getReadinessStatus } from "./health.js";

@Controller("health")
export class HealthController {
  @Get("live")
  @HttpCode(HttpStatus.OK)
  live() {
    return getLivenessStatus();
  }

  @Get("ready")
  ready() {
    // The API process is the only registered dependency in this foundation
    // slice. Database readiness is added when the persistence module is wired.
    return getReadinessStatus({ application: true });
  }
}
