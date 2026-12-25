import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DevicePolicyConfig } from "@myshell/contracts";
import {
  executeAllowlistedCommand,
  executeConfinedFileOperation,
  parseAptListOutput,
  parseBrewOutdatedOutput,
  parseDnfCheckOutput,
} from "./files-and-commands.js";

describe("agent allowlist-gated commands and confined files", () => {
  let root: string;
  let outside: string;
  let policy: DevicePolicyConfig;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-agent-root-"));
    outside = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-agent-outside-"));
    policy = {
      mode: "restricted",
      shellEnabled: true,
      allowedPaths: [root],
      blockedCommands: ["rm", "shutdown"],
      allowedCommands: ["node -e", "uname", "ls"],
      requireApprovalFor: [],
    };
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  it("executes allowlisted commands with execFile and no shell interpolation", async () => {
    const res = await executeAllowlistedCommand({
      command: "uname -s",
      risk: "read",
      policy,
    });
    expect(res.allowed).toBe(true);
    const parsed = JSON.parse(res.output ?? "{}") as { exitCode: number; stdout: string };
    expect(parsed.exitCode).toBe(0);
    expect(parsed.stdout.length).toBeGreaterThan(0);
  });

  it("rejects commands outside allowedCommands and blocks shell metacharacters", async () => {
    const notAllowed = await executeAllowlistedCommand({
      command: "whoami",
      risk: "read",
      policy,
    });
    expect(notAllowed).toMatchObject({ allowed: false, reason: "command-not-allowlisted" });

    const injected = await executeAllowlistedCommand({
      command: "uname; whoami",
      risk: "read",
      policy,
    });
    expect(injected).toMatchObject({ allowed: false, reason: "blocked-command" });
  });

  it("allows arbitrary non-blocked commands in full-access mode while preserving safety guards", async () => {
    const fullPolicy: DevicePolicyConfig = {
      mode: "full",
      shellEnabled: true,
      allowedPaths: [root],
      blockedCommands: ["rm", "shutdown"],
      requireApprovalFor: [],
    };

    const ok = await executeAllowlistedCommand({
      command: "node -p 40+2",
      risk: "write",
      policy: fullPolicy,
      cwd: root,
    });
    expect(ok.allowed).toBe(true);
    const parsed = JSON.parse(ok.output ?? "{}") as { exitCode: number; stdout: string };
    expect(parsed.exitCode).toBe(0);
    expect(parsed.stdout.trim()).toBe("42");

    const blocked = await executeAllowlistedCommand({
      command: "rm -rf /tmp/x",
      risk: "destructive",
      policy: fullPolicy,
    });
    expect(blocked).toMatchObject({ allowed: false, reason: "blocked-command" });

    const meta = await executeAllowlistedCommand({
      command: "echo hi | cat",
      risk: "read",
      policy: fullPolicy,
    });
    expect(meta).toMatchObject({ allowed: false, reason: "blocked-command" });

    const badCwd = await executeAllowlistedCommand({
      command: "uname -s",
      risk: "read",
      policy: fullPolicy,
      cwd: outside,
    });
    expect(badCwd).toMatchObject({ allowed: false, reason: "path-outside-allowlist" });
  });

  it("supports confined write, read, exact edit, search, rename, and delete", async () => {
    const filePath = path.join(root, "notes.txt");
    const renamedPath = path.join(root, "notes-v2.txt");

    const writeRes = await executeConfinedFileOperation({
      toolName: "files.write",
      risk: "write",
      policy,
      path: filePath,
      content: "hello myshell\nsecond line",
    });
    expect(writeRes.allowed).toBe(true);

    const editRes = await executeConfinedFileOperation({
      toolName: "files.edit",
      risk: "write",
      policy,
      path: filePath,
      oldText: "myshell",
      newText: "agent",
    });
    expect(editRes.allowed).toBe(true);

    const readRes = await executeConfinedFileOperation({
      toolName: "files.read",
      risk: "read",
      policy,
      path: filePath,
    });
    expect(readRes.allowed).toBe(true);
    expect(JSON.parse(readRes.output ?? "{}").content).toContain("hello agent");

    const searchRes = await executeConfinedFileOperation({
      toolName: "files.search",
      risk: "read",
      policy,
      path: root,
      query: "hello agent",
    });
    expect(searchRes.allowed).toBe(true);
    expect(JSON.parse(searchRes.output ?? "{}").matches.length).toBeGreaterThanOrEqual(1);

    const renameRes = await executeConfinedFileOperation({
      toolName: "files.rename",
      risk: "write",
      policy,
      path: filePath,
      destination: renamedPath,
    });
    expect(renameRes.allowed).toBe(true);

    const delRes = await executeConfinedFileOperation({
      toolName: "files.delete",
      risk: "destructive",
      policy,
      path: renamedPath,
    });
    expect(delRes.allowed).toBe(true);
    expect(fs.existsSync(renamedPath)).toBe(false);
  });

  it("rejects symlink escapes and root deletion", async () => {
    const secretFile = path.join(outside, "secret.txt");
    fs.writeFileSync(secretFile, "top-secret", "utf8");
    const linkPath = path.join(root, "escape-link.txt");
    fs.symlinkSync(secretFile, linkPath);

    const readEscape = await executeConfinedFileOperation({
      toolName: "files.read",
      risk: "read",
      policy,
      path: linkPath,
    });
    expect(readEscape).toMatchObject({ allowed: false, reason: "path-outside-allowlist" });

    const delRoot = await executeConfinedFileOperation({
      toolName: "files.delete",
      risk: "destructive",
      policy,
      path: root,
    });
    expect(delRoot).toMatchObject({ allowed: false, reason: "cannot-delete-allowed-root" });
  });

  it("parses apt, dnf, and brew update scan outputs", () => {
    const apt = parseAptListOutput(
      "Listing...\nopenssl/noble-security 3.0.13-0ubuntu3.5 amd64 [upgradable from: 3.0.13-0ubuntu3.1]\ncurl/noble 8.5.0-2ubuntu10.6 amd64 [upgradable from: 8.5.0-2ubuntu10.4]\n",
    );
    expect(apt.pendingCount).toBe(2);
    expect(apt.securityCount).toBe(1);

    const dnf = parseDnfCheckOutput("openssl.x86_64 3.0.7-28.el9 baseos\n");
    expect(dnf.pendingCount).toBe(1);

    const brew = parseBrewOutdatedOutput(
      JSON.stringify({
        formulae: [{ name: "node", installed_versions: ["20.11.0"], current_version: "22.1.0" }],
        casks: [],
      }),
    );
    expect(brew.pendingCount).toBe(1);
    expect(brew.packages[0]?.name).toBe("node");
  });

  it("does not implicitly widen restricted allowedPaths to process.cwd() or /app/applet", async () => {
    const cwdTarget = path.join(process.cwd(), "package.json");
    const denied = await executeConfinedFileOperation({
      toolName: "files.read",
      risk: "read",
      policy,
      path: cwdTarget,
    });
    expect(denied).toMatchObject({ allowed: false, reason: "path-outside-allowlist" });

    const wildcardPolicy: DevicePolicyConfig = { ...policy, allowedPaths: ["all"] };
    const allowed = await executeConfinedFileOperation({
      toolName: "files.info",
      risk: "read",
      policy: wildcardPolicy,
      path: cwdTarget,
    });
    expect(allowed.allowed).toBe(true);
  });
});
