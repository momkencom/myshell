import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { executeLocalOsOperation } from "./runtime.js";

describe("Agent filesystem boundary", () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
    root = undefined;
  });

  it("rejects a symlink inside an allowed directory that targets outside it", async () => {
    if (process.platform === "win32") return;
    root = await mkdtemp(join(tmpdir(), "myshell-agent-path-"));
    const allowed = join(root, "allowed");
    const outside = join(root, "outside");
    await mkdir(allowed);
    await mkdir(outside);
    const secretFile = join(outside, "secret.txt");
    await writeFile(secretFile, "must-not-be-readable", "utf8");
    await symlink(outside, join(allowed, "escape"), "dir");

    const result = await executeLocalOsOperation({
      toolName: "files.read",
      toolGroup: "files",
      risk: "read",
      path: join(allowed, "escape", "secret.txt"),
      policy: {
        mode: "read-only",
        shellEnabled: false,
        allowedPaths: [allowed],
        blockedCommands: [],
        requireApprovalFor: [],
      },
    });

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("path-outside-allowlist");
  });


  it("bounds file reads and reports when content is truncated", async () => {
    root = await mkdtemp(join(tmpdir(), "myshell-agent-read-"));
    const allowed = join(root, "allowed");
    await mkdir(allowed);
    const largeFile = join(allowed, "large.txt");
    await writeFile(largeFile, "A".repeat(70_000), "utf8");

    const result = await executeLocalOsOperation({
      toolName: "files.read",
      toolGroup: "files",
      risk: "read",
      path: largeFile,
      policy: {
        mode: "read-only",
        shellEnabled: false,
        allowedPaths: [allowed],
        blockedCommands: [],
        requireApprovalFor: [],
      },
    });

    expect(result.allowed).toBe(true);
    expect(result.output).toContain("[truncated at 64000 bytes]");
    expect(result.truncated).toBe(true);
    expect(Buffer.byteLength(result.output ?? "", "utf8")).toBeLessThan(65_000);
  });

  it("skips oversized files during content search instead of loading them into memory", async () => {
    root = await mkdtemp(join(tmpdir(), "myshell-agent-search-"));
    const allowed = join(root, "allowed");
    await mkdir(allowed);
    const largeFile = join(allowed, "large.log");
    await writeFile(largeFile, "x".repeat(1_000_001) + "needle-at-end", "utf8");

    const result = await executeLocalOsOperation({
      toolName: "files.search",
      toolGroup: "files",
      risk: "read",
      path: allowed,
      pattern: ".log",
      query: "needle-at-end",
      policy: {
        mode: "read-only",
        shellEnabled: false,
        allowedPaths: [allowed],
        blockedCommands: [],
        requireApprovalFor: [],
      },
    });

    expect(result.allowed).toBe(true);
    expect(result.output).toBe("No matching files found.");
  });
});
