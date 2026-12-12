import { describe, expect, it } from "vitest";
import { getLivenessStatus, getReadinessStatus } from "./health.js";

describe("health status", () => {
  it("reports liveness without depending on downstream services", () => {
    expect(getLivenessStatus()).toEqual({
      status: "ok",
      service: "myshell-api",
      version: "0.1.0",
    });
  });

  it("reports ready when every declared dependency is ready", () => {
    expect(getReadinessStatus({ application: true, database: true })).toEqual({
      status: "ready",
      checks: { application: true, database: true },
    });
  });

  it("fails readiness when any dependency is unavailable", () => {
    expect(getReadinessStatus({ application: true, database: false })).toEqual({
      status: "not_ready",
      checks: { application: true, database: false },
    });
  });

  it("fails closed when no readiness checks are registered", () => {
    expect(getReadinessStatus({})).toEqual({
      status: "not_ready",
      checks: {},
    });
  });
});
