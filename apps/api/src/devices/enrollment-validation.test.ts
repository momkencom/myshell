import { describe, expect, it } from "vitest";
import { normalizeAgentEnrollmentMetadata } from "./enrollment-validation.js";

describe("normalizeAgentEnrollmentMetadata", () => {
  it("trims and accepts supported enrollment metadata", () => {
    expect(normalizeAgentEnrollmentMetadata({
      name: "  build host  ",
      hostname: "  build-01.local ",
      platform: "linux",
    })).toEqual({
      ok: true,
      value: { name: "build host", hostname: "build-01.local", platform: "linux" },
    });
  });

  it("omits blank optional labels", () => {
    expect(normalizeAgentEnrollmentMetadata({ name: "  ", hostname: "" })).toEqual({
      ok: true,
      value: {},
    });
  });

  it("rejects oversized or control-character names", () => {
    expect(normalizeAgentEnrollmentMetadata({ name: "x".repeat(65) })).toEqual({
      ok: false, error: "invalid-agent-name",
    });
    expect(normalizeAgentEnrollmentMetadata({ name: "host\\nforged" })).toEqual({
      ok: false, error: "invalid-agent-name",
    });
  });

  it("rejects oversized or control-character hostnames", () => {
    expect(normalizeAgentEnrollmentMetadata({ hostname: "x".repeat(256) })).toEqual({
      ok: false, error: "invalid-agent-hostname",
    });
    expect(normalizeAgentEnrollmentMetadata({ hostname: "host\\rforged" })).toEqual({
      ok: false, error: "invalid-agent-hostname",
    });
  });

  it("rejects platform values outside the Platform contract", () => {
    expect(normalizeAgentEnrollmentMetadata({ platform: "freebsd" })).toEqual({
      ok: false, error: "invalid-agent-platform",
    });
  });
});
