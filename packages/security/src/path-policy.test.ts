import { describe, expect, it } from "vitest";
import { isPathAllowed } from "./path-policy.js";

describe("isPathAllowed", () => {
  it("allows a file below an allowed directory", () => {
    expect(isPathAllowed("/srv/myshell/data/file.txt", ["/srv/myshell/data"])).toBe(true);
  });

  it("allows the allowed directory itself", () => {
    expect(isPathAllowed("/srv/myshell/data", ["/srv/myshell/data"])).toBe(true);
  });

  it("rejects sibling paths sharing the same string prefix", () => {
    expect(isPathAllowed("/srv/myshell/database-secret/key", ["/srv/myshell/data"])).toBe(false);
  });

  it("rejects traversal outside the allowed directory", () => {
    expect(isPathAllowed("/srv/myshell/data/../../etc/passwd", ["/srv/myshell/data"])).toBe(false);
  });

  it("rejects relative candidate paths", () => {
    expect(isPathAllowed("../data/file.txt", ["/srv/myshell/data"])).toBe(false);
  });

  it("rejects relative allowlist entries", () => {
    expect(isPathAllowed("/srv/myshell/data/file.txt", ["srv/myshell/data"])).toBe(false);
  });

  it("rejects null bytes", () => {
    expect(isPathAllowed("/srv/myshell/data/file\u0000.txt", ["/srv/myshell/data"])).toBe(false);
  });

  it("supports Windows absolute paths and separators", () => {
    expect(isPathAllowed("C:\\Users\\Alice\\Documents\\notes.txt", ["C:\\Users\\Alice\\Documents"])).toBe(true);
  });

  it("rejects Windows sibling-prefix paths", () => {
    expect(isPathAllowed("C:\\Users\\Alice\\Documents-Private\\secret.txt", ["C:\\Users\\Alice\\Documents"])).toBe(false);
  });
});
