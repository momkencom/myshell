import { describe, expect, it } from "vitest";
import { parseCliArgs } from "./myshell.js";
import { AGENT_VERSION } from "./version.js";

describe("myshell CLI argument parser", () => {
  it("parses command groups and positional arguments", () => {
    expect(parseCliArgs(["skills", "load", "typescript", "--file", "SKILL.md"])).toEqual({
      group: "skills",
      action: "load",
      args: ["typescript"],
      flags: new Map([["file", "SKILL.md"]]),
    });
  });

  it("supports JSON mode and inline flags", () => {
    const parsed = parseCliArgs(["doctor", "--json", "--config-dir=/tmp/myshell"]);
    expect(parsed.group).toBe("doctor");
    expect(parsed.flags.get("json")).toBe(true);
    expect(parsed.flags.get("config-dir")).toBe("/tmp/myshell");
  });

  it("does not consume a following flag as a value", () => {
    const parsed = parseCliArgs(["skills", "uninstall", "demo", "--yes", "--json"]);
    expect(parsed.args).toEqual(["demo"]);
    expect(parsed.flags.get("yes")).toBe(true);
    expect(parsed.flags.get("json")).toBe(true);
  });

  it("ignores the conventional pnpm argument separator", () => {
    const parsed = parseCliArgs(["--", "version"]);
    expect(parsed.group).toBe("version");
  });
});

describe("agent version metadata", () => {
  it("exports one shared runtime version for all CLI entrypoints", () => {
    expect(AGENT_VERSION).toBe("0.5.1");
  });
});
