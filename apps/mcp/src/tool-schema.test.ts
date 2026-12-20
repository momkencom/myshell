import { describe, expect, it } from "vitest";
import { validateMcpArguments } from "./tool-schema.js";
describe("validateMcpArguments", () => {
  const schema = { type: "object", additionalProperties: false, required: ["deviceId", "path"], properties: { deviceId: { type: "string", minLength: 1 }, path: { type: "string", minLength: 1, maxLength: 120 }, recursive: { type: "boolean" } } };
  it("accepts valid arguments", () => { expect(validateMcpArguments(schema, { deviceId: "dev-1", path: "/var/log" }).valid).toBe(true); });
  it("rejects missing, unknown and incorrectly typed arguments", () => {
    const result = validateMcpArguments(schema, { deviceId: "", unexpected: true, recursive: "yes" });
    expect(result.valid).toBe(false);
    expect(result.issues).toEqual(expect.arrayContaining(["arguments.path: is required", "arguments.unexpected: is not allowed", "arguments.deviceId: must contain at least 1 characters", "arguments.recursive: expected boolean"]));
  });
  it("validates nested arrays", () => {
    const result = validateMcpArguments({ type: "object", properties: { tags: { type: "array", items: { type: "string", maxLength: 3 } } } }, { tags: ["ok", "long"] });
    expect(result.issues).toContain("arguments.tags[1]: must contain at most 3 characters");
  });
});
