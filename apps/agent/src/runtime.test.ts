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

  it("rejects oversized write payloads at the agent runtime boundary", async () => {
    root = await mkdtemp(join(tmpdir(), "myshell-agent-write-limit-"));
    const allowed = join(root, "allowed");
    await mkdir(allowed);
    const target = join(allowed, "target.txt");

    const result = await executeLocalOsOperation({
      toolName: "files.write_patch",
      toolGroup: "files",
      risk: "write",
      path: target,
      content: "x".repeat(256_001),
      approvalGranted: true,
      policy: {
        mode: "full",
        shellEnabled: false,
        allowedPaths: [allowed],
        blockedCommands: [],
        requireApprovalFor: [],
      },
    });

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("content-too-large");
  });

  it("rejects oversized edit blocks and refuses to follow a final symlink", async () => {
    if (process.platform === "win32") return;
    root = await mkdtemp(join(tmpdir(), "myshell-agent-edit-guard-"));
    const allowed = join(root, "allowed");
    const outside = join(root, "outside.txt");
    await mkdir(allowed);
    await writeFile(outside, "protected", "utf8");
    const linked = join(allowed, "linked.txt");
    await symlink(outside, linked);

    const policy = {
      mode: "full" as const,
      shellEnabled: false,
      allowedPaths: [allowed],
      blockedCommands: [],
      requireApprovalFor: [],
    };
    const oversized = await executeLocalOsOperation({
      toolName: "files.edit_block",
      toolGroup: "files",
      risk: "write",
      path: outside,
      oldText: "a".repeat(64_001),
      newText: "b",
      approvalGranted: true,
      policy: { ...policy, allowedPaths: [root] },
    });
    expect(oversized.allowed).toBe(false);
    expect(oversized.reason).toBe("edit-block-too-large");

    const symlinkResult = await executeLocalOsOperation({
      toolName: "files.edit_block",
      toolGroup: "files",
      risk: "write",
      path: linked,
      oldText: "protected",
      newText: "changed",
      approvalGranted: true,
      policy,
    });
    expect(symlinkResult.allowed).toBe(false);
    expect(await (await import("node:fs/promises")).readFile(outside, "utf8")).toBe("protected");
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
