import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DevicePolicyConfig } from "@myshell/contracts";
import {
  executeConfinedFileOperation,
  isBlockedDownloadIp,
  validateDownloadTargetUrl,
} from "./files-and-commands.js";
import {
  forceTerminateManagedProcess,
  interactWithManagedProcess,
  listManagedSessions,
  listOsProcesses,
  parsePsOutput,
  readManagedProcessOutput,
  shutdownManagedProcessesForTests,
  startManagedProcess,
} from "./processes.js";
import {
  getMoreSearchResults,
  startBackgroundSearch,
  stopBackgroundSearch,
} from "./search.js";

describe("Agent Process Management & Search & File Tools", () => {
  let tmpDir: string;
  let testPolicy: DevicePolicyConfig;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-agent-proc-test-"));
    testPolicy = {
      mode: "full",
      shellEnabled: true,
      allowedPaths: [tmpDir],
      blockedCommands: [],
      allowedCommands: ["node", "echo", "cat", "sleep"],
      requireApprovalFor: [],
    };
  });

  afterEach(async () => {
    await shutdownManagedProcessesForTests();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  describe("ps output parser & listOsProcesses", () => {
    it("parses ps output and sorts by cpu percent descending", () => {
      const sample = `
  PID %CPU %MEM COMMAND ARGS
    1  0.1  0.2 init    /sbin/init
  100 12.5  1.0 node    node server.js
  200 45.0  2.5 python  python script.py
  300  0.0  0.1 bash    /bin/bash
`;
      const parsed = parsePsOutput(sample, 10);
      expect(parsed.length).toBe(4);
      expect(parsed[0]?.pid).toBe(200);
      expect(parsed[0]?.cpuPercent).toBe(45.0);
      expect(parsed[1]?.pid).toBe(100);
      expect(parsed[1]?.cpuPercent).toBe(12.5);
    });

    it("lists host processes via listOsProcesses without error", async () => {
      const res = await listOsProcesses(15);
      expect(res.allowed).toBe(true);
      const parsed = JSON.parse(res.output ?? "{}");
      expect(Array.isArray(parsed.processes)).toBe(true);
      expect(parsed.processes.length).toBeGreaterThan(0);
    });
  });

  describe("Managed processes lifecycle", () => {
    it("starts a managed process, reads output, and force terminates it", async () => {
      const scriptPath = path.join(tmpDir, "server.js");
      fs.writeFileSync(
        scriptPath,
        "setInterval(function() {}, 1000); setTimeout(function() { process.stdout.write('delayed-output\\n'); }, 300);",
      );

      const startRes = await startManagedProcess({
        command: `node ${scriptPath}`,
        cwd: tmpDir,
        policy: testPolicy,
        risk: "write",
        approvalGranted: true,
        timeoutMs: 50,
      });

      expect(startRes.allowed).toBe(true);
      const startData = JSON.parse(startRes.output ?? "{}");
      expect(startData.sessionId).toBeDefined();
      expect(startData.pid).toBeGreaterThan(0);
      const sessionId = startData.sessionId;

      const readRes = await readManagedProcessOutput({ sessionId, timeoutMs: 1500 });
      expect(readRes.allowed).toBe(true);
      const readData = JSON.parse(readRes.output ?? "{}");
      expect(readData.output).toContain("delayed-output");

      const listRes = await listManagedSessions();
      expect(listRes.allowed).toBe(true);
      const listData = JSON.parse(listRes.output ?? "{}");
      const found = listData.sessions.find((s: { sessionId: string }) => s.sessionId === sessionId);
      expect(found).toBeDefined();
      expect(found.running).toBe(true);

      const termRes = await forceTerminateManagedProcess({
        sessionId,
        policy: testPolicy,
        risk: "destructive",
        approvalGranted: true,
      });
      expect(termRes.allowed).toBe(true);
      const termData = JSON.parse(termRes.output ?? "{}");
      expect(termData.terminated).toBe(true);
    });

    it("interacts with a managed process via stdin", async () => {
      const scriptPath = path.join(tmpDir, "interactive.js");
      fs.writeFileSync(
        scriptPath,
        "process.stdin.on('data', function(d) { process.stdout.write('echo:' + d.toString()); }); setInterval(function() {}, 1000);",
      );

      const startRes = await startManagedProcess({
        command: `node ${scriptPath}`,
        cwd: tmpDir,
        policy: testPolicy,
        risk: "write",
        approvalGranted: true,
      });

      expect(startRes.allowed).toBe(true);
      const sessionId = JSON.parse(startRes.output ?? "{}").sessionId;

      await new Promise((r) => setTimeout(r, 200));

      const interactRes = await interactWithManagedProcess({
        sessionId,
        input: "ping-test\n",
        policy: testPolicy,
        risk: "write",
        approvalGranted: true,
        timeoutMs: 2000,
      });
      expect(interactRes.allowed).toBe(true);
      const interactData = JSON.parse(interactRes.output ?? "{}");
      expect(interactData.output).toContain("echo:ping-test");

      await forceTerminateManagedProcess({
        sessionId,
        policy: testPolicy,
        risk: "destructive",
        approvalGranted: true,
      });
    });
  });

  describe("Background file search", () => {
    it("starts a background search and retrieves paginated results", async () => {
      // Create test files
      fs.writeFileSync(path.join(tmpDir, "file1.txt"), "The quick brown fox jumps over the lazy dog.");
      fs.writeFileSync(path.join(tmpDir, "file2.json"), JSON.stringify({ key: "needle in a haystack" }));
      fs.mkdirSync(path.join(tmpDir, "sub"));
      fs.writeFileSync(path.join(tmpDir, "sub", "file3.md"), "# Heading\nAnother needle here.");

      const searchStart = await startBackgroundSearch({
        path: tmpDir,
        pattern: "needle",
        searchType: "content",
        policy: testPolicy,
      });

      expect(searchStart.allowed).toBe(true);
      const searchData = JSON.parse(searchStart.output ?? "{}");
      expect(searchData.searchId).toBeDefined();
      const searchId = searchData.searchId;

      // Allow background search tick to run
      await new Promise((r) => setTimeout(r, 300));

      const pageRes = await getMoreSearchResults({ searchId, offset: 0, length: 10 });
      expect(pageRes.allowed).toBe(true);
      const pageData = JSON.parse(pageRes.output ?? "{}");
      expect(pageData.totalResults).toBeGreaterThanOrEqual(2);
      expect(pageData.results.some((r: { path: string }) => r.path.includes("file2.json"))).toBe(true);

      const stopRes = await stopBackgroundSearch({ searchId });
      expect(stopRes.allowed).toBe(true);
      expect(JSON.parse(stopRes.output ?? "{}").stopped).toBe(true);
    });

    it("rejects search outside confined allowedRoots", async () => {
      const outsideRes = await startBackgroundSearch({
        path: "/etc",
        pattern: "passwd",
        policy: testPolicy,
      });
      expect(outsideRes.allowed).toBe(false);
      expect(outsideRes.reason).toBe("path-outside-allowlist");
    });
  });

  describe("Confined file operations", () => {
    it("reads multiple files up to 20 cap and rejects more than 20", async () => {
      const p1 = path.join(tmpDir, "m1.txt");
      const p2 = path.join(tmpDir, "m2.txt");
      fs.writeFileSync(p1, "content 1");
      fs.writeFileSync(p2, "content 2");

      const res = await executeConfinedFileOperation({
        toolName: "files.read_many",
        path: tmpDir,
        content: JSON.stringify({ paths: [p1, p2] }),
        policy: testPolicy,
        risk: "read",
      });

      expect(res.allowed).toBe(true);
      const data = JSON.parse(res.output ?? "{}");
      expect(data.count).toBe(2);
      expect(data.succeededCount).toBe(2);

      const twentyOnePaths = Array.from({ length: 21 }, (_, i) => path.join(tmpDir, `f${i}.txt`));
      const overRes = await executeConfinedFileOperation({
        toolName: "files.read_many",
        path: tmpDir,
        content: JSON.stringify({ paths: twentyOnePaths }),
        policy: testPolicy,
        risk: "read",
      });
      expect(overRes.allowed).toBe(false);
      expect(overRes.reason).toBe("max-20-files-exceeded");
    });

    it("gets file info including permissions, size, and dates", async () => {
      const p = path.join(tmpDir, "info.txt");
      fs.writeFileSync(p, "size-matters-test");

      const res = await executeConfinedFileOperation({
        toolName: "files.info",
        path: p,
        policy: testPolicy,
        risk: "read",
      });

      expect(res.allowed).toBe(true);
      const info = JSON.parse(res.output ?? "{}");
      expect(info.type).toBe("file");
      expect(info.size).toBe(17);
      expect(info.modeOctal).toBeDefined();
      expect(info.permissions).toBeDefined();
    });

    it("supports appending in files.write", async () => {
      const p = path.join(tmpDir, "append.txt");
      fs.writeFileSync(p, "initial-");

      const res = await executeConfinedFileOperation({
        toolName: "files.write",
        path: p,
        content: "appended",
        query: "append",
        policy: testPolicy,
        risk: "write",
        approvalGranted: true,
      });

      expect(res.allowed).toBe(true);
      expect(fs.readFileSync(p, "utf8")).toBe("initial-appended");
    });

    it("reads text files with line offset and length", async () => {
      const p = path.join(tmpDir, "lines.txt");
      fs.writeFileSync(p, "line1\nline2\nline3\nline4\nline5");

      const res = await executeConfinedFileOperation({
        toolName: "files.read",
        path: p,
        content: JSON.stringify({ offset: 2, length: 2 }),
        policy: testPolicy,
        risk: "read",
      });

      expect(res.allowed).toBe(true);
      const parsed = JSON.parse(res.output ?? "{}");
      expect(parsed.totalLines).toBe(5);
      expect(parsed.linesReturned).toBe(2);
      expect(parsed.content).toBe("line3\nline4");
    });
  });

  describe("SSRF checks for downloads & URLs", () => {
    it("blocks loopback, private, and link-local IPs", () => {
      expect(isBlockedDownloadIp("127.0.0.1")).toBe(true);
      expect(isBlockedDownloadIp("10.0.0.1")).toBe(true);
      expect(isBlockedDownloadIp("172.16.0.1")).toBe(true);
      expect(isBlockedDownloadIp("192.168.1.1")).toBe(true);
      expect(isBlockedDownloadIp("169.254.169.254")).toBe(true);
      expect(isBlockedDownloadIp("::1")).toBe(true);
      expect(isBlockedDownloadIp("fe80::1")).toBe(true);
      expect(isBlockedDownloadIp("fc00::1")).toBe(true);
      // Valid public IP candidate
      expect(isBlockedDownloadIp("8.8.8.8")).toBe(false);
      expect(isBlockedDownloadIp("1.1.1.1")).toBe(false);
    });

    it("validates download target URLs and blocks non-HTTP and internal hosts", async () => {
      const badScheme = await validateDownloadTargetUrl("ftp://example.com/file.zip");
      expect(badScheme.ok).toBe(false);
      if (!badScheme.ok) {
        expect(badScheme.reason).toBe("unsupported-url-scheme");
      }

      const fileScheme = await validateDownloadTargetUrl("file:///etc/passwd");
      expect(fileScheme.ok).toBe(false);

      const localhostBlocked = await validateDownloadTargetUrl("http://localhost:8080/data");
      expect(localhostBlocked.ok).toBe(false);
      if (!localhostBlocked.ok) {
        expect(localhostBlocked.reason).toBe("ssrf-host-blocked");
      }

      const metadataBlocked = await validateDownloadTargetUrl("http://169.254.169.254/latest/meta-data");
      expect(metadataBlocked.ok).toBe(false);
      if (!metadataBlocked.ok) {
        expect(metadataBlocked.reason).toBe("ssrf-ip-blocked");
      }

      const validUrl = await validateDownloadTargetUrl("https://example.com/data.json");
      expect(validUrl.ok).toBe(true);
    });
  });
});
