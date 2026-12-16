import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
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
});
