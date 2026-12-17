import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { DevicePolicyConfig, OperationRisk } from "@myshell/contracts";
import { evaluateDevicePolicy, redactSensitiveOutput } from "@myshell/security";
import { executePlaywrightOperation } from "./browser.js";

const execFileAsync = promisify(execFile);
const MAX_OUTPUT_BYTES = 48_000;
const MAX_FILE_READ_BYTES = 64_000;
const MAX_LIST_ENTRIES = 200;
const MAX_SEARCH_RESULTS = 50;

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
): Promise<{ ok: true; resolved: string } | { ok: false; reason: string }> {
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.includes("\\0")) {
    return { ok: false, reason: "invalid-path" };
  }

  const absoluteCandidate = path.resolve(trimmed);
  for (const rawRoot of allowedRoots) {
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
  try {
    const stat = await fs.stat(targetPath);
    if (!stat.isFile()) return null;
    const backupPath = `${targetPath}.myshell.${Date.now()}.bak`;
    await fs.copyFile(targetPath, backupPath);
    return backupPath;
  } catch {
    return null;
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
  if (input.path !== undefined) policyReq.path = input.path;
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

  try {
    switch (input.toolName) {
      case "files.list": {
        if (!input.path) {
          return { allowed: false, reason: "path-required", redactedCount: 0, truncated: false };
        }
        const check = await resolveConstrainedOsPath(input.path, input.policy.allowedPaths);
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
        const check = await resolveConstrainedOsPath(input.path, input.policy.allowedPaths);
        if (!check.ok) return { allowed: false, reason: check.reason, redactedCount: 0, truncated: false };
        const fd = await fs.open(check.resolved, "r");
        try {
          const buf = Buffer.alloc(MAX_FILE_READ_BYTES);
          const { bytesRead } = await fd.read(buf, 0, MAX_FILE_READ_BYTES, 0);
          rawOutput = buf.subarray(0, bytesRead).toString("utf8");
        } finally {
          await fd.close();
        }
        break;
      }

      case "files.search": {
        if (!input.path) {
          return { allowed: false, reason: "path-required", redactedCount: 0, truncated: false };
        }
        const check = await resolveConstrainedOsPath(input.path, input.policy.allowedPaths);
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
                const text = await fs.readFile(full, "utf8").catch(() => "");
                const idx = text.toLowerCase().indexOf(queryLower);
                if (idx !== -1) {
                  const lineNum = text.slice(0, idx).split("\n").length;
                  matches.push(`${full}:${lineNum}`);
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
        const check = await resolveConstrainedOsPath(input.path, input.policy.allowedPaths);
        if (!check.ok) return { allowed: false, reason: check.reason, redactedCount: 0, truncated: false };
        await fs.mkdir(path.dirname(check.resolved), { recursive: true });
        const backup = await createPreChangeBackup(check.resolved);
        await fs.writeFile(check.resolved, input.content, "utf8");
        rawOutput = `Wrote ${Buffer.byteLength(input.content, "utf8")} bytes to ${check.resolved}${backup ? ` (backup: ${backup})` : ""}`;
        break;
      }

      case "files.edit_block": {
        if (!input.path || input.oldText === undefined || input.newText === undefined) {
          return { allowed: false, reason: "edit-block-args-required", redactedCount: 0, truncated: false };
        }
        const check = await resolveConstrainedOsPath(input.path, input.policy.allowedPaths);
        if (!check.ok) return { allowed: false, reason: check.reason, redactedCount: 0, truncated: false };
        const existing = await fs.readFile(check.resolved, "utf8");
        if (!existing.includes(input.oldText)) {
          return { allowed: false, reason: "old-text-not-found", redactedCount: 0, truncated: false };
        }
        const backup = await createPreChangeBackup(check.resolved);
        const updated = existing.replace(input.oldText, input.newText);
        await fs.writeFile(check.resolved, updated, "utf8");
        rawOutput = `Updated block in ${check.resolved}${backup ? ` (backup: ${backup})` : ""}`;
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

  const redacted = redactSensitiveOutput(rawOutput);
  return {
    allowed: true,
    reason: "permitted",
    output: redacted.text,
    redactedCount: redacted.redactedCount,
    truncated: redacted.truncated,
  };
}
