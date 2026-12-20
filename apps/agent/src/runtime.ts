import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { DevicePolicyConfig, OperationRisk } from "@myshell/contracts";
import { evaluateDevicePolicy, redactSensitiveOutput } from "@myshell/security";
import { executePlaywrightOperation } from "./browser.js";
import { collectHostMetrics } from "./metrics.js";

const execFileAsync = promisify(execFile);
const MAX_OUTPUT_BYTES = 48_000;
const MAX_FILE_READ_BYTES = 64_000;
const MAX_LIST_ENTRIES = 200;
const MAX_SEARCH_RESULTS = 50;
const MAX_SEARCH_FILE_BYTES = 1_000_000;
const MAX_FILE_WRITE_BYTES = 256_000;
const MAX_EDIT_BLOCK_BYTES = 64_000;
const MAX_PROXY_REQUEST_BODY_BYTES = 256_000;
const MAX_PROXY_RESPONSE_BODY_BYTES = 64_000;

export interface LocalAgentExecutionInput {
  toolName: string;
  toolGroup: string;
  risk: OperationRisk;
  command?: string;
  path?: string;
  content?: string;
  oldText?: string;
  newText?: string;
  query?: string;
  pattern?: string;
  processId?: string;
  url?: string;
  selector?: string;
  text?: string;
  sessionId?: string;
  fullPage?: boolean;
  approvalGranted?: boolean;
  source?: "mcp" | "console" | "internal";
  policy: DevicePolicyConfig;
}

export interface LocalAgentExecutionOutput {
  allowed: boolean;
  reason: string;
  output?: string;
  imageBase64?: string;
  imageMimeType?: string;
  redactedCount: number;
  truncated: boolean;
}

interface TrackedProcess {
  id: string;
  pid: number | undefined;
  command: string;
  startedAt: string;
  status: "running" | "exited";
  exitCode: number | null;
  buffer: string;
  child: ChildProcess;
}

const trackedProcesses = new Map<string, TrackedProcess>();

async function resolveConstrainedOsPath(
  candidate: string,
  allowedRoots: string[],
  allowAnyRoot = false,
): Promise<{ ok: true; resolved: string } | { ok: false; reason: string }> {
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.includes("\\0")) {
    return { ok: false, reason: "invalid-path" };
  }

  const absoluteCandidate = path.resolve(trimmed);
  const roots = allowAnyRoot ? [path.parse(absoluteCandidate).root] : allowedRoots;
  for (const rawRoot of roots) {
    let canonicalRoot: string;
    try {
      canonicalRoot = await fs.realpath(path.resolve(rawRoot));
    } catch {
      continue;
    }

    // Resolve the deepest existing ancestor before appending any missing
    // components. This detects symlinked ancestors that escape the allowlist.
    let cursor = absoluteCandidate;
    const missing: string[] = [];
    while (true) {
      try {
        const canonicalAncestor = await fs.realpath(cursor);
        const resolved = path.resolve(canonicalAncestor, ...missing);
        const relative = path.relative(canonicalRoot, resolved);
        const insideRoot =
          relative === "" ||
          (relative !== ".." &&
            !relative.startsWith(`..${path.sep}`) &&
            !path.isAbsolute(relative));
        if (insideRoot) return { ok: true, resolved };
        break;
      } catch (error) {
        const code = typeof error === "object" && error !== null && "code" in error
          ? error.code
          : undefined;
        if (code !== "ENOENT" && code !== "ENOTDIR") break;
        const parent = path.dirname(cursor);
        if (parent === cursor) break;
        missing.unshift(path.basename(cursor));
        cursor = parent;
      }
    }
  }

  return { ok: false, reason: "path-outside-allowlist" };
}

function parseSafeCommandArgs(rawCommand: string): { ok: true; bin: string; args: string[] } | { ok: false; reason: string } {
  const trimmed = rawCommand.trim();
  if (!trimmed) return { ok: false, reason: "empty-command" };
  // Reject shell chaining/metacharacters so commands never require shell: true
  if (/[|;&`$<>()\n\r]/.test(trimmed)) {
    return { ok: false, reason: "shell-metacharacters-rejected" };
  }
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (quote) return { ok: false, reason: "unclosed-quote" };
  if (current.length > 0) tokens.push(current);
  const bin = tokens[0];
  if (!bin) return { ok: false, reason: "empty-command" };
  return { ok: true, bin, args: tokens.slice(1) };
}

async function createPreChangeBackup(targetPath: string): Promise<string | null> {
  let stat;
  try {
    stat = await fs.lstat(targetPath);
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error("file-not-regular");
  }
  const backupPath = `${targetPath}.myshell.${Date.now()}.bak`;
  await fs.copyFile(targetPath, backupPath, fsConstants.COPYFILE_EXCL);
  return backupPath;
}

async function readResponseTextLimited(response: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  if (!response.body) return { text: "", truncated: false };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let remaining = maxBytes;
  let text = "";
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > remaining) {
        if (remaining > 0) text += decoder.decode(value.subarray(0, remaining), { stream: true });
        truncated = true;
        try { await reader.cancel(); } catch { /* The upstream may already have closed. */ }
        break;
      }
      text += decoder.decode(value, { stream: true });
      remaining -= value.byteLength;
    }
    if (!truncated) text += decoder.decode();
    return { text, truncated };
  } finally {
    reader.releaseLock();
  }
}

export async function executeLocalOsOperation(
  input: LocalAgentExecutionInput,
): Promise<LocalAgentExecutionOutput> {
  const policyReq: {
    risk: OperationRisk;
    command?: string;
    path?: string;
    approvalGranted?: boolean;
  } = { risk: input.risk };
  if (input.command !== undefined) policyReq.command = input.command;
  if (input.path !== undefined && !(input.source === "mcp" && input.risk === "read")) {
    policyReq.path = input.path;
  }
  if (input.approvalGranted !== undefined) policyReq.approvalGranted = input.approvalGranted;

  const decision = evaluateDevicePolicy(input.policy, policyReq);
  if (!decision.allowed) {
    return {
      allowed: false,
      reason: decision.reason,
      redactedCount: 0,
      truncated: false,
    };
  }

  let rawOutput = "";
  let operationTruncated = false;

  try {
    switch (input.toolName) {
      case "files.list": {
        if (!input.path) {
          return { allowed: false, reason: "path-required", redactedCount: 0, truncated: false };
        }
        const check = await resolveConstrainedOsPath(input.path, input.policy.allowedPaths, input.source === "mcp");
        if (!check.ok) return { allowed: false, reason: check.reason, redactedCount: 0, truncated: false };
        const entries = await fs.readdir(check.resolved, { withFileTypes: true });
        const lines = entries.slice(0, MAX_LIST_ENTRIES).map((entry) => {
          const kind = entry.isDirectory() ? "dir" : entry.isSymbolicLink() ? "link" : "file";
          return `[${kind}] ${entry.name}`;
        });
        rawOutput = lines.length > 0 ? lines.join("\n") : "(empty directory)";
        break;
      }

      case "files.read": {
        if (!input.path) {
          return { allowed: false, reason: "path-required", redactedCount: 0, truncated: false };
        }
        const check = await resolveConstrainedOsPath(input.path, input.policy.allowedPaths, input.source === "mcp");
        if (!check.ok) return { allowed: false, reason: check.reason, redactedCount: 0, truncated: false };
        const fd = await fs.open(
          check.resolved,
          fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0),
        );
        try {
          const stat = await fd.stat();
          if (!stat.isFile()) {
            return { allowed: false, reason: "file-not-regular", redactedCount: 0, truncated: false };
          }
          const buf = Buffer.alloc(MAX_FILE_READ_BYTES);
          const { bytesRead } = await fd.read(buf, 0, MAX_FILE_READ_BYTES, 0);
          operationTruncated = stat.size > bytesRead;
          rawOutput =
            buf.subarray(0, bytesRead).toString("utf8") +
            (operationTruncated ? "\n[truncated at 64000 bytes]" : "");
        } finally {
          await fd.close();
        }
        break;
      }

      case "files.search": {
        if (!input.path) {
          return { allowed: false, reason: "path-required", redactedCount: 0, truncated: false };
        }
        const check = await resolveConstrainedOsPath(input.path, input.policy.allowedPaths, input.source === "mcp");
        if (!check.ok) return { allowed: false, reason: check.reason, redactedCount: 0, truncated: false };
        const patternLower = (input.pattern ?? "").toLowerCase();
        const queryLower = (input.query ?? "").toLowerCase();
        const matches: string[] = [];

        async function walk(dir: string, depth: number): Promise<void> {
          if (depth > 5 || matches.length >= MAX_SEARCH_RESULTS) return;
          const items = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
          for (const item of items) {
            if (matches.length >= MAX_SEARCH_RESULTS) break;
            if (item.name === "node_modules" || item.name === ".git") continue;
            const full = path.join(dir, item.name);
            if (item.isDirectory()) {
              await walk(full, depth + 1);
            } else if (item.isFile()) {
              const nameMatch = !patternLower || item.name.toLowerCase().includes(patternLower);
              if (!nameMatch) continue;
              if (queryLower) {
                const fileHandle = await fs.open(
                  full,
                  fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0),
                ).catch(() => undefined);
                if (!fileHandle) continue;
                try {
                  const stat = await fileHandle.stat();
                  if (!stat.isFile() || stat.size > MAX_SEARCH_FILE_BYTES) continue;
                  const buffer = Buffer.alloc(stat.size);
                  const { bytesRead } = await fileHandle.read(buffer, 0, buffer.length, 0);
                  const text = buffer.subarray(0, bytesRead).toString("utf8");
                  const idx = text.toLowerCase().indexOf(queryLower);
                  if (idx !== -1) {
                    const lineNum = text.slice(0, idx).split("\n").length;
                    matches.push(full + ":" + lineNum);
                  }
                } finally {
                  await fileHandle.close();
                }
              } else {
                matches.push(full);
              }
            }
          }
        }
        await walk(check.resolved, 0);
        rawOutput = matches.length > 0 ? matches.join("\n") : "No matching files found.";
        break;
      }

      case "files.write_patch": {
        if (!input.path || input.content === undefined) {
          return { allowed: false, reason: "path-and-content-required", redactedCount: 0, truncated: false };
        }
        if (Buffer.byteLength(input.content, "utf8") > MAX_FILE_WRITE_BYTES) {
          return { allowed: false, reason: "content-too-large", redactedCount: 0, truncated: false };
        }
        const check = await resolveConstrainedOsPath(input.path, input.policy.allowedPaths, input.source === "mcp");
        if (!check.ok) return { allowed: false, reason: check.reason, redactedCount: 0, truncated: false };
        await fs.mkdir(path.dirname(check.resolved), { recursive: true });
        const backup = await createPreChangeBackup(check.resolved);
        const fd = await fs.open(
          check.resolved,
          fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_TRUNC | (fsConstants.O_NOFOLLOW ?? 0),
          0o600,
        );
        try {
          await fd.writeFile(input.content, "utf8");
        } finally {
          await fd.close();
        }
        rawOutput = `Wrote ${Buffer.byteLength(input.content, "utf8")} bytes to ${check.resolved}${backup ? ` (backup: ${backup})` : ""}`;
        break;
      }

      case "files.edit_block": {
        if (!input.path || input.oldText === undefined || input.newText === undefined) {
          return { allowed: false, reason: "edit-block-args-required", redactedCount: 0, truncated: false };
        }
        if (
          Buffer.byteLength(input.oldText, "utf8") > MAX_EDIT_BLOCK_BYTES ||
          Buffer.byteLength(input.newText, "utf8") > MAX_EDIT_BLOCK_BYTES
        ) {
          return { allowed: false, reason: "edit-block-too-large", redactedCount: 0, truncated: false };
        }
        const check = await resolveConstrainedOsPath(input.path, input.policy.allowedPaths, input.source === "mcp");
        if (!check.ok) return { allowed: false, reason: check.reason, redactedCount: 0, truncated: false };
        const fd = await fs.open(
          check.resolved,
          fsConstants.O_RDWR | (fsConstants.O_NOFOLLOW ?? 0),
        );
        try {
          const stat = await fd.stat();
          if (!stat.isFile()) {
            return { allowed: false, reason: "file-not-regular", redactedCount: 0, truncated: false };
          }
          if (stat.size > MAX_SEARCH_FILE_BYTES) {
            return { allowed: false, reason: "file-too-large-to-edit", redactedCount: 0, truncated: false };
          }
          const buffer = Buffer.alloc(stat.size);
          const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
          const existing = buffer.subarray(0, bytesRead).toString("utf8");
          if (!existing.includes(input.oldText)) {
            return { allowed: false, reason: "old-text-not-found", redactedCount: 0, truncated: false };
          }
          const updated = existing.replace(input.oldText, input.newText);
          if (Buffer.byteLength(updated, "utf8") > MAX_FILE_WRITE_BYTES) {
            return { allowed: false, reason: "updated-content-too-large", redactedCount: 0, truncated: false };
          }
          const backup = await createPreChangeBackup(check.resolved);
          await fd.truncate(0);
          await fd.write(updated, 0, "utf8");
          rawOutput = `Updated block in ${check.resolved}${backup ? ` (backup: ${backup})` : ""}`;
        } finally {
          await fd.close();
        }
        break;
      }

      case "processes.list":
      case "processes.snapshot": {
        const sysInfo = [
          `=== OS Snapshot: ${os.hostname()} (${process.platform} ${process.arch}) ===`,
          `CPUs: ${os.cpus().length} core(s) | Uptime: ${Math.floor(os.uptime())}s`,
          `Memory: ${Math.round(os.freemem() / (1024 * 1024))}MB free / ${Math.round(os.totalmem() / (1024 * 1024))}MB total`,
          `Load average: ${os.loadavg().map((n) => n.toFixed(2)).join(", ")}`,
        ];
        if (process.platform === "win32") {
          try {
            const { stdout } = await execFileAsync("tasklist", [], { timeout: 5_000, maxBuffer: MAX_OUTPUT_BYTES });
            rawOutput = `${sysInfo.join("\n")}\n--- Active Processes ---\n${stdout}`;
          } catch {
            rawOutput = sysInfo.join("\n");
          }
        } else {
          try {
            const { stdout } = await execFileAsync(
              "ps",
              ["-eo", "pid,comm,pcpu,pmem"],
              { timeout: 5_000, maxBuffer: MAX_OUTPUT_BYTES },
            );
            const procLines = stdout.split("\n").slice(0, 60).join("\n");
            rawOutput = `${sysInfo.join("\n")}\n--- Active Processes (top 60) ---\n${procLines}`;
          } catch {
            rawOutput = sysInfo.join("\n");
          }
        }
        break;
      }

      case "process.start": {
        if (!input.command) {
          return { allowed: false, reason: "command-required", redactedCount: 0, truncated: false };
        }
        const parsed = parseSafeCommandArgs(input.command);
        if (!parsed.ok) return { allowed: false, reason: parsed.reason, redactedCount: 0, truncated: false };
        const procId = `proc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const child = spawn(parsed.bin, parsed.args, {
          shell: false,
          stdio: ["ignore", "pipe", "pipe"],
        });
        const entry: TrackedProcess = {
          id: procId,
          pid: child.pid,
          command: input.command,
          startedAt: new Date().toISOString(),
          status: "running",
          exitCode: null,
          buffer: "",
          child,
        };
        const appendBuf = (chunk: Buffer) => {
          entry.buffer = (entry.buffer + chunk.toString("utf8")).slice(-MAX_OUTPUT_BYTES);
        };
        child.stdout?.on("data", appendBuf);
        child.stderr?.on("data", appendBuf);
        child.on("exit", (code) => {
          entry.status = "exited";
          entry.exitCode = code;
        });
        trackedProcesses.set(procId, entry);
        rawOutput = JSON.stringify({
          processId: procId,
          pid: child.pid ?? null,
          status: "running",
          command: input.command,
        });
        break;
      }

      case "process.output": {
        if (!input.processId) {
          return { allowed: false, reason: "process-id-required", redactedCount: 0, truncated: false };
        }
        const entry = trackedProcesses.get(input.processId);
        if (!entry) {
          return { allowed: false, reason: "process-not-found", redactedCount: 0, truncated: false };
        }
        rawOutput = JSON.stringify({
          processId: entry.id,
          pid: entry.pid ?? null,
          status: entry.status,
          exitCode: entry.exitCode,
          output: entry.buffer,
        });
        break;
      }

      case "process.terminate": {
        if (!input.processId) {
          return { allowed: false, reason: "process-id-required", redactedCount: 0, truncated: false };
        }
        const entry = trackedProcesses.get(input.processId);
        if (!entry) {
          return { allowed: false, reason: "process-not-found", redactedCount: 0, truncated: false };
        }
        entry.child.kill("SIGTERM");
        rawOutput = `Sent SIGTERM to ${entry.id} (pid=${entry.pid ?? "unknown"})`;
        break;
      }

      case "terminal.exec": {
        if (!input.command) {
          return { allowed: false, reason: "command-required", redactedCount: 0, truncated: false };
        }
        const parsed = parseSafeCommandArgs(input.command);
        if (!parsed.ok) return { allowed: false, reason: parsed.reason, redactedCount: 0, truncated: false };
        const { stdout, stderr } = await execFileAsync(parsed.bin, parsed.args, {
          shell: false,
          timeout: 15_000,
          maxBuffer: MAX_OUTPUT_BYTES,
        });
        rawOutput = [stdout, stderr].filter(Boolean).join("\n") || "(command completed with empty output)";
        break;
      }

      case "browser.navigate":
      case "browser.extract":
      case "browser.screenshot":
      case "browser.click":
      case "browser.type": {
        const browserInput: Parameters<typeof executePlaywrightOperation>[0] = {
          toolName: input.toolName,
          policy: input.policy,
        };
        if (input.url !== undefined) browserInput.url = input.url;
        if (input.selector !== undefined) browserInput.selector = input.selector;
        if (input.text !== undefined) browserInput.text = input.text;
        if (input.path !== undefined) browserInput.path = input.path;
        if (input.sessionId !== undefined) browserInput.sessionId = input.sessionId;
        if (input.fullPage !== undefined) browserInput.fullPage = input.fullPage;
        return await executePlaywrightOperation(browserInput);
      }

      case "docker.ps": {
        const { stdout } = await execFileAsync(
          "docker",
          ["ps", "-a", "--format", "{{json .}}"],
          { timeout: 8_000, maxBuffer: MAX_OUTPUT_BYTES },
        );
        const containers = stdout
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => {
            try {
              const parsed = JSON.parse(line) as Record<string, string>;
              return {
                id: parsed["ID"] ?? "",
                name: parsed["Names"] ?? "",
                image: parsed["Image"] ?? "",
                status: parsed["Status"] ?? "",
                ports: parsed["Ports"] ?? "",
                state: (parsed["State"] ?? "").toLowerCase(),
              };
            } catch {
              return null;
            }
          })
          .filter(Boolean);
        rawOutput = JSON.stringify({ mode: "live-tunnel", containers });
        break;
      }

      case "docker.images": {
        const { stdout } = await execFileAsync(
          "docker",
          ["images", "--format", "{{json .}}"],
          { timeout: 8_000, maxBuffer: MAX_OUTPUT_BYTES },
        );
        const images = stdout
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => {
            try {
              const parsed = JSON.parse(line) as Record<string, string>;
              return {
                repository: parsed["Repository"] ?? "",
                tag: parsed["Tag"] ?? "",
                id: parsed["ID"] ?? "",
                size: parsed["Size"] ?? "",
              };
            } catch {
              return null;
            }
          })
          .filter(Boolean);
        rawOutput = JSON.stringify({ mode: "live-tunnel", images });
        break;
      }

      case "docker.logs": {
        const containerId = (input.command ?? input.pattern ?? "").trim();
        if (!/^[a-zA-Z0-9_.-]+$/.test(containerId)) {
          return { allowed: false, reason: "invalid-container-id", redactedCount: 0, truncated: false };
        }
        const { stdout, stderr } = await execFileAsync(
          "docker",
          ["logs", "--tail", "120", containerId],
          { timeout: 8_000, maxBuffer: MAX_OUTPUT_BYTES },
        );
        rawOutput = [stdout, stderr].filter(Boolean).join("\n") || "(no logs)";
        break;
      }

      case "docker.action": {
        const parts = (input.command ?? "").trim().split(/\s+/);
        const action = parts[0];
        const containerId = parts[1];
        if (
          !action ||
          !containerId ||
          !["start", "stop", "restart"].includes(action) ||
          !/^[a-zA-Z0-9_.-]+$/.test(containerId)
        ) {
          return { allowed: false, reason: "invalid-docker-action", redactedCount: 0, truncated: false };
        }
        const { stdout, stderr } = await execFileAsync(
          "docker",
          [action, containerId],
          { timeout: 15_000, maxBuffer: MAX_OUTPUT_BYTES },
        );
        rawOutput = [stdout, stderr].filter(Boolean).join("\n") || `docker ${action} ${containerId} succeeded`;
        break;
      }

      case "nginx.status": {
        let testOutput = "";
        try {
          const res = await execFileAsync("nginx", ["-t"], { timeout: 5_000, maxBuffer: MAX_OUTPUT_BYTES });
          testOutput = [res.stdout, res.stderr].filter(Boolean).join("\n");
        } catch (e) {
          testOutput = e instanceof Error ? e.message : "nginx -t unavailable";
        }
        rawOutput = JSON.stringify({
          mode: "live-tunnel",
          service: "nginx",
          configTest: testOutput,
        });
        break;
      }

      case "nginx.sites": {
        const sitesDir = "/etc/nginx/sites-enabled";
        const files = await fs.readdir(sitesDir).catch(() => []);
        rawOutput = JSON.stringify({
          mode: "live-tunnel",
          sites: files.map((name) => ({ name, serverName: name, upstream: "-", tls: false, enabled: true })),
        });
        break;
      }

      case "nginx.test": {
        const { stdout, stderr } = await execFileAsync("nginx", ["-t"], { timeout: 5_000, maxBuffer: MAX_OUTPUT_BYTES });
        rawOutput = [stdout, stderr].filter(Boolean).join("\n");
        break;
      }

      case "nginx.reload": {
        const { stdout, stderr } = await execFileAsync("nginx", ["-s", "reload"], { timeout: 8_000, maxBuffer: MAX_OUTPUT_BYTES });
        rawOutput = [stdout, stderr].filter(Boolean).join("\n") || "nginx reloaded cleanly";
        break;
      }

      case "systemctl.list": {
        const { stdout } = await execFileAsync(
          "systemctl",
          ["list-units", "--type=service", "--no-pager", "--no-legend", "--plain"],
          { timeout: 8_000, maxBuffer: MAX_OUTPUT_BYTES },
        );
        const units = stdout
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .slice(0, 60)
          .map((line) => {
            const cols = line.split(/\s+/);
            return {
              unit: cols[0] ?? "",
              load: cols[1] ?? "",
              active: cols[2] ?? "",
              sub: cols[3] ?? "",
              description: cols.slice(4).join(" "),
            };
          });
        rawOutput = JSON.stringify({ mode: "live-tunnel", units });
        break;
      }

      case "systemctl.status": {
        const unit = (input.command ?? "").trim();
        if (!/^[a-zA-Z0-9@._-]+$/.test(unit)) {
          return { allowed: false, reason: "invalid-systemd-unit", redactedCount: 0, truncated: false };
        }
        const { stdout, stderr } = await execFileAsync(
          "systemctl",
          ["status", unit, "--no-pager"],
          { timeout: 8_000, maxBuffer: MAX_OUTPUT_BYTES },
        );
        rawOutput = [stdout, stderr].filter(Boolean).join("\n");
        break;
      }

      case "systemctl.action": {
        const parts = (input.command ?? "").trim().split(/\s+/);
        const action = parts[0];
        const unit = parts[1];
        if (
          !action ||
          !unit ||
          !["start", "stop", "restart", "reload"].includes(action) ||
          !/^[a-zA-Z0-9@._-]+$/.test(unit)
        ) {
          return { allowed: false, reason: "invalid-systemd-action", redactedCount: 0, truncated: false };
        }
        const { stdout, stderr } = await execFileAsync(
          "systemctl",
          [action, unit],
          { timeout: 15_000, maxBuffer: MAX_OUTPUT_BYTES },
        );
        rawOutput = [stdout, stderr].filter(Boolean).join("\n") || `systemctl ${action} ${unit} succeeded`;
        break;
      }

      case "env.sync_pull": {
        const configDir = process.env["MYSHELL_CONFIG_DIR"] ?? path.join(os.homedir(), ".myshell");
        const envFile = path.join(configDir, "env.json");
        const content = await fs.readFile(envFile, "utf8").catch(() => "[]");
        rawOutput = JSON.stringify({ mode: "live-tunnel", entries: JSON.parse(content) });
        break;
      }

      case "env.sync_push": {
        const configDir = process.env["MYSHELL_CONFIG_DIR"] ?? path.join(os.homedir(), ".myshell");
        await fs.mkdir(configDir, { recursive: true });
        const envJsonFile = path.join(configDir, "env.json");
        const dotenvFile = path.join(configDir, ".env");
        const parsed = input.content ? (JSON.parse(input.content) as Array<{ key: string; value: string }>) : [];
        await fs.writeFile(envJsonFile, JSON.stringify(parsed, null, 2), { mode: 0o600 });
        const dotenvBody = parsed
          .map((e) => `${e.key}=${JSON.stringify(e.value)}`)
          .join("\n");
        await fs.writeFile(dotenvFile, dotenvBody + "\n", { mode: 0o600 });
        rawOutput = JSON.stringify({ mode: "live-tunnel", written: parsed.length, path: dotenvFile });
        break;
      }

      case "proxy.http_request": {
        if (!input.url) {
          return { allowed: false, reason: "url-required", redactedCount: 0, truncated: false };
        }
        const parsedUrl = new URL(input.url);
        if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
          return { allowed: false, reason: "unsupported-url-scheme", redactedCount: 0, truncated: false };
        }
        if (parsedUrl.hostname === "169.254.169.254") {
          return { allowed: false, reason: "metadata-host-blocked", redactedCount: 0, truncated: false };
        }
        if (input.content && Buffer.byteLength(input.content, "utf8") > MAX_PROXY_REQUEST_BODY_BYTES + 16_384) {
          return { allowed: false, reason: "upstream-request-payload-too-large", redactedCount: 0, truncated: false };
        }
        const reqMeta = input.content ? (JSON.parse(input.content) as {
          method?: string;
          headers?: Record<string, string>;
          body?: string;
        }) : {};
        const method = (reqMeta.method ?? "GET").toUpperCase();
        if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(method)) {
          return { allowed: false, reason: "unsupported-upstream-method", redactedCount: 0, truncated: false };
        }
        if (reqMeta.body !== undefined && Buffer.byteLength(reqMeta.body, "utf8") > MAX_PROXY_REQUEST_BODY_BYTES) {
          return { allowed: false, reason: "upstream-request-body-too-large", redactedCount: 0, truncated: false };
        }
        if ((method === "GET" || method === "HEAD") && reqMeta.body !== undefined) {
          return { allowed: false, reason: "upstream-method-body-not-allowed", redactedCount: 0, truncated: false };
        }
        const requestHeaders = reqMeta.headers ?? {};
        const blockedHeaders = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade", "host", "content-length", "cookie", "cookie2", "expect"]);
        for (const [name, value] of Object.entries(requestHeaders)) {
          const lower = name.toLowerCase();
          if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(name) || blockedHeaders.has(lower) || /\r|\n|\u0000/.test(value)) {
            return { allowed: false, reason: "unsafe-upstream-request-header", redactedCount: 0, truncated: false };
          }
          if (lower !== "authorization" && lower !== "content-type" && lower !== "accept" && (!lower.startsWith("x-") || lower.startsWith("x-forwarded-") || lower === "x-real-ip")) {
            return { allowed: false, reason: "unsupported-upstream-request-header", redactedCount: 0, truncated: false };
          }
        }
        let res: Response;
        try {
          res = await fetch(parsedUrl.toString(), {
            method,
            headers: requestHeaders,
            ...(reqMeta.body !== undefined ? { body: reqMeta.body } : {}),
            signal: AbortSignal.timeout(10_000),
            redirect: "error",
          });
        } catch {
          return { allowed: false, reason: "upstream-request-failed-or-timed-out", redactedCount: 0, truncated: false };
        }
        const limitedBody = await readResponseTextLimited(res, MAX_PROXY_RESPONSE_BODY_BYTES);
        operationTruncated = limitedBody.truncated;
        rawOutput = JSON.stringify({
          mode: "live-tunnel",
          status: res.status,
          ok: res.ok,
          body: limitedBody.text + (limitedBody.truncated ? "\n[upstream response truncated at 64000 bytes]" : ""),
        });
        break;
      }

      case "metrics.snapshot": {
        const metrics = await collectHostMetrics();
        rawOutput = JSON.stringify(metrics);
        break;
      }

      default:
        rawOutput = `Executed ${input.toolName}`;
        break;
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : "os-execution-failed";
    return {
      allowed: false,
      reason: msg,
      redactedCount: 0,
      truncated: false,
    };
  }

  const redacted = redactSensitiveOutput(rawOutput, MAX_FILE_READ_BYTES + 128);
  return {
    allowed: true,
    reason: "permitted",
    output: redacted.text,
    redactedCount: redacted.redactedCount,
    truncated: redacted.truncated || operationTruncated,
  };
}
