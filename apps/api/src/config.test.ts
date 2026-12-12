import { describe, expect, it } from "vitest";
import { loadApiConfig } from "./config.js";

describe("loadApiConfig", () => {
  it("uses safe development defaults", () => {
    expect(loadApiConfig({})).toEqual({
      environment: "development",
      host: "127.0.0.1",
      port: 3000,
      logLevel: "info",
    });
  });

  it("parses explicit runtime settings", () => {
    expect(loadApiConfig({
      NODE_ENV: "production",
      HOST: "0.0.0.0",
      PORT: "8443",
      LOG_LEVEL: "warn",
    })).toEqual({
      environment: "production",
      host: "0.0.0.0",
      port: 8443,
      logLevel: "warn",
    });
  });

  it.each(["0", "-1", "65536", "3.14", "abc", ""])(
    "rejects invalid PORT value %j",
    (port) => {
      expect(() => loadApiConfig({ PORT: port })).toThrow(/PORT/);
    },
  );

  it("rejects an unsupported environment", () => {
    expect(() => loadApiConfig({ NODE_ENV: "staging" })).toThrow(/NODE_ENV/);
  });

  it("rejects an unsupported log level", () => {
    expect(() => loadApiConfig({ LOG_LEVEL: "verbose" })).toThrow(/LOG_LEVEL/);
  });

  it("rejects a blank host", () => {
    expect(() => loadApiConfig({ HOST: "   " })).toThrow(/HOST/);
  });
});
