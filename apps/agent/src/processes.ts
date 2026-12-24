import { spawn, execFile, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import { promisify } from "node:util";
import type { DevicePolicyConfig, OperationRisk } from "@myshell/contracts";
import { evaluateDevicePolicy, redactSensitiveOutput } from "@myshell/security";
import {
  buildEffectiveCommandPolicy,
  redactAndBoundOutput,
  resolveConfinedPath,
  tokenizeSimpleCommand,
  type AgentOpResult,
} from "./files-and-commands.js";

const execFileAsync = promisify(execFile);
const MAX_MANAGED_SESSIONS = 25;
const MAX_SESSION_BUFFER_CHARS = 512 * 1024;
const FINISHED_SESSION_TTL_MS = 60 * 60_000;

interface ManagedProcessSession {
  sessionId: string;
  pid: number;
  command: string;
  cwd: string;
  startedAt: string;
  endedAt?: string;
  running: boolean;
  exitCode: number | null;
  signal: string | null;
  buffer: string;
  readCursor: number;
  redactedCount: number;
  child: ChildProcess;
  lastActivityAt: number;
}

const managedSessions = new Map<string, ManagedProcessSession>();

function pruneOldSessions(): void {
  const now = Date.now();
  for (const [id, s] of managedSessions.entries()) {
    if (!s.running && now - s.lastActivityAt > FINISHED_SESSION_TTL_MS) {
      managedSessions.delete(id);
    }
  }
  if (managedSessions.size > MAX_MANAGED_SESSIONS) {
    const oldest = [...managedSessions.values()]
      .filter((s) => !s.running)
      .sort((a, b) => a.lastActivityAt - b.lastActivityAt);
    for (const s of oldest) {
      managedSessions.delete(s.sessionId);
      if (managedSessions.size <= MAX_MANAGED_SESSIONS) break;
    }
  }
}

function appendSessionOutput(session: ManagedProcessSession, chunk: string): void {
  if (!chunk) return;
  const redacted = redactSensitiveOutput(chunk);
  session.redactedCount += redacted.redactedCount;
  session.buffer += redacted.text;
  session.lastActivityAt = Date.now();
  if (session.buffer.length > MAX_SESSION_BUFFER_CHARS) {
    const drop = session.buffer.length - MAX_SESSION_BUFFER_CHARS;
    session.buffer = session.buffer.slice(drop);
    session.readCursor = Math.max(0, session.readCursor - drop);
  }
}

function findManagedSession(sessionIdOrPid: string): ManagedProcessSession | undefined {
  const key = sessionIdOrPid.trim();
  if (!key) return undefined;
  const direct = managedSessions.get(key);
  if (direct) return direct;
  const numericPid = Number(key);
  if (Number.isInteger(numericPid) && numericPid > 0) {
    for (const session of managedSessions.values()) {
      if (session.pid === numericPid && session.running) {
        return session;
      }
    }
    for (const session of managedSessions.values()) {
      if (session.pid === numericPid) {
        return session;
      }
    }
  }
  return undefined;
}

function waitForNewOutputOrExit(
  session: ManagedProcessSession,
  initialCursor: number,
  timeoutMs: number,
): Promise<void> {
  const waitMs = Math.max(50, Math.min(15_000, Math.floor(timeoutMs)));
  if (session.buffer.length > initialCursor || !session.running) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    let settleDelayTimer: NodeJS.Timeout | undefined;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(maxTimer);
      if (settleDelayTimer) clearTimeout(settleDelayTimer);
      session.child.stdout?.off("data", onData);
      session.child.stderr?.off("data", onData);
      session.child.off("exit", onExit);
      resolve();
    };
    const onData = () => {
      if (!settleDelayTimer) {
        // Brief window to coalesce chunked prompt/response lines
        settleDelayTimer = setTimeout(finish, 180);
        settleDelayTimer.unref();
      }
    };
    const onExit = () => {
      setTimeout(finish, 40).unref();
    };
    const maxTimer = setTimeout(finish, waitMs);
    maxTimer.unref();

    session.child.stdout?.on("data", onData);
    session.child.stderr?.on("data", onData);
    session.child.once("exit", onExit);
  });
}

function consumeUnreadOutput(session: ManagedProcessSession): {
  output: string;
  redactedCount: number;
  truncated: boolean;
} {
  const slice = session.buffer.slice(session.readCursor);
  session.readCursor = session.buffer.length;
  const bounded = redactAndBoundOutput(slice);
  return {
    output: bounded.text,
    redactedCount: bounded.redactedCount,
    truncated: bounded.truncated,
  };
}

export async function startManagedProcess(input: {
  command: string;
  policy: DevicePolicyConfig;
  risk: OperationRisk;
  approvalGranted?: boolean;
  cwd?: string;
  timeoutMs?: number;
}): Promise<AgentOpResult> {
  pruneOldSessions();
  if ([...managedSessions.values()].filter((s) => s.running).length >= 12) {
    return {
      allowed: false,
      reason: "too-many-active-sessions",
      redactedCount: 0,
      truncated: false,
    };
  }

  const effectivePolicy = buildEffectiveCommandPolicy(input.policy);
  const decision = evaluateDevicePolicy(effectivePolicy, {
    risk: input.risk,
    command: input.command,
    ...(input.approvalGranted !== undefined ? { approvalGranted: input.approvalGranted } : {}),
  });
  if (!decision.allowed) {
    return {
      allowed: false,
      reason: decision.reason,
      redactedCount: 0,
      truncated: false,
    };
  }

  const tokens = tokenizeSimpleCommand(input.command);
  if (!tokens) {
    return {
      allowed: false,
      reason: "blocked-command",
      redactedCount: 0,
      truncated: false,
    };
  }

  const confinedCwd = resolveConfinedPath(input.policy, input.cwd);
  if (!confinedCwd.ok) {
    return {
      allowed: false,
      reason: confinedCwd.reason,
      redactedCount: 0,
      truncated: false,
    };
  }

  const [binary, ...args] = tokens;
  let child: ChildProcess;
  try {
    child = spawn(binary!, args, {
      cwd: confinedCwd.resolved,
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (error) {
    return {
      allowed: false,
      reason: error instanceof Error ? error.message.slice(0, 160) : "process-start-failed",
      redactedCount: 0,
      truncated: false,
    };
  }

  if (!child.pid) {
    const startErr = await new Promise<string>((resolve) => {
      child.once("error", (err) => resolve(err.message || "spawn-failed"));
      setTimeout(() => resolve("spawn-failed"), 500).unref();
    });
    return {
      allowed: false,
      reason: startErr.slice(0, 160),
      redactedCount: 0,
      truncated: false,
    };
  }

  const sessionId = `proc_${crypto.randomUUID().slice(0, 12)}`;
  const session: ManagedProcessSession = {
    sessionId,
    pid: child.pid,
    command: input.command.trim(),
    cwd: confinedCwd.resolved,
    startedAt: new Date().toISOString(),
    running: true,
    exitCode: null,
    signal: null,
    buffer: "",
    readCursor: 0,
    redactedCount: 0,
    child,
    lastActivityAt: Date.now(),
  };
  managedSessions.set(sessionId, session);

  child.stdout?.on("data", (chunk: Buffer | string) => {
    appendSessionOutput(session, typeof chunk === "string" ? chunk : chunk.toString("utf8"));
  });
  child.stderr?.on("data", (chunk: Buffer | string) => {
    appendSessionOutput(session, typeof chunk === "string" ? chunk : chunk.toString("utf8"));
  });
  child.on("error", (err) => {
    appendSessionOutput(session, `\n[process error: ${err.message}]\n`);
    session.running = false;
    session.endedAt = new Date().toISOString();
    session.exitCode = session.exitCode ?? 1;
  });
  child.on("exit", (code, signal) => {
    session.running = false;
    session.endedAt = new Date().toISOString();
    session.exitCode = code;
    session.signal = signal;
    session.lastActivityAt = Date.now();
  });

  await waitForNewOutputOrExit(session, 0, input.timeoutMs ?? 1_200);
  const unread = consumeUnreadOutput(session);

  return {
    allowed: true,
    reason: "permitted",
    output: JSON.stringify({
      sessionId: session.sessionId,
      pid: session.pid,
      command: session.command,
      cwd: session.cwd,
      running: session.running,
      exitCode: session.exitCode,
      output: unread.output,
      isWaitingForInput: session.running,
    }),
    redactedCount: unread.redactedCount,
    truncated: unread.truncated,
  };
}

export async function interactWithManagedProcess(input: {
  sessionId: string;
  input: string;
  policy: DevicePolicyConfig;
  risk: OperationRisk;
  approvalGranted?: boolean;
  timeoutMs?: number;
}): Promise<AgentOpResult> {
  const decision = evaluateDevicePolicy(input.policy, {
    risk: input.risk,
    ...(input.approvalGranted !== undefined ? { approvalGranted: input.approvalGranted } : {}),
  });
  if (!decision.allowed) {
    return {
      allowed: false,
      reason: decision.reason,
      redactedCount: 0,
      truncated: false,
    };
  }

  const session = findManagedSession(input.sessionId);
  if (!session) {
    return {
      allowed: false,
      reason: "process-session-not-found",
      redactedCount: 0,
      truncated: false,
    };
  }
  if (!session.running || !session.child.stdin || session.child.stdin.destroyed) {
    const unread = consumeUnreadOutput(session);
    return {
      allowed: false,
      reason: "process-not-running",
      output: JSON.stringify({
        sessionId: session.sessionId,
        pid: session.pid,
        running: session.running,
        exitCode: session.exitCode,
        output: unread.output,
      }),
      redactedCount: unread.redactedCount,
      truncated: unread.truncated,
    };
  }

  const payload = input.input.endsWith("\n") ? input.input : `${input.input}\n`;
  if (Buffer.byteLength(payload, "utf8") > 32 * 1024) {
    return {
      allowed: false,
      reason: "process-input-too-large",
      redactedCount: 0,
      truncated: false,
    };
  }

  const cursorBefore = session.buffer.length;
  await new Promise<void>((resolve, reject) => {
    session.child.stdin!.write(payload, "utf8", (err) => {
      if (err) reject(err);
      else resolve();
    });
  });

  await waitForNewOutputOrExit(session, cursorBefore, input.timeoutMs ?? 1_200);
  const unread = consumeUnreadOutput(session);
  return {
    allowed: true,
    reason: "permitted",
    output: JSON.stringify({
      sessionId: session.sessionId,
      pid: session.pid,
      running: session.running,
      exitCode: session.exitCode,
      output: unread.output,
      isWaitingForInput: session.running,
    }),
    redactedCount: unread.redactedCount,
    truncated: unread.truncated,
  };
}

export async function readManagedProcessOutput(input: {
  sessionId: string;
  timeoutMs?: number;
}): Promise<AgentOpResult> {
  const session = findManagedSession(input.sessionId);
  if (!session) {
    return {
      allowed: false,
      reason: "process-session-not-found",
      redactedCount: 0,
      truncated: false,
    };
  }

  if (
    session.running &&
    session.readCursor >= session.buffer.length &&
    input.timeoutMs &&
    input.timeoutMs > 0
  ) {
    await waitForNewOutputOrExit(session, session.readCursor, input.timeoutMs);
  }

  const unread = consumeUnreadOutput(session);
  return {
    allowed: true,
    reason: "permitted",
    output: JSON.stringify({
      sessionId: session.sessionId,
      pid: session.pid,
      running: session.running,
      exitCode: session.exitCode,
      output: unread.output,
      bytesReturned: Buffer.byteLength(unread.output, "utf8"),
    }),
    redactedCount: unread.redactedCount,
    truncated: unread.truncated,
  };
}

export async function listManagedSessions(): Promise<AgentOpResult> {
  pruneOldSessions();
  const sessions = [...managedSessions.values()]
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt)
    .map((s) => ({
      sessionId: s.sessionId,
      pid: s.pid,
      command: redactSensitiveOutput(s.command).text,
      cwd: s.cwd,
      startedAt: s.startedAt,
      ...(s.endedAt ? { endedAt: s.endedAt } : {}),
      running: s.running,
      isBlocked: s.running,
      exitCode: s.exitCode,
      unreadBytes: Math.max(0, s.buffer.length - s.readCursor),
      runtimeMs: Math.max(0, (s.endedAt ? Date.parse(s.endedAt) : Date.now()) - Date.parse(s.startedAt)),
    }));

  return {
    allowed: true,
    reason: "permitted",
    output: JSON.stringify({
      sessions,
      total: sessions.length,
      runningCount: sessions.filter((s) => s.running).length,
    }),
    redactedCount: 0,
    truncated: false,
  };
}

export async function forceTerminateManagedProcess(input: {
  sessionId: string;
  policy: DevicePolicyConfig;
  risk: OperationRisk;
  approvalGranted?: boolean;
}): Promise<AgentOpResult> {
  const decision = evaluateDevicePolicy(input.policy, {
    risk: input.risk,
    ...(input.approvalGranted !== undefined ? { approvalGranted: input.approvalGranted } : {}),
  });
  if (!decision.allowed) {
    return {
      allowed: false,
      reason: decision.reason,
      redactedCount: 0,
      truncated: false,
    };
  }

  const session = findManagedSession(input.sessionId);
  if (!session) {
    return {
      allowed: false,
      reason: "process-session-not-found",
      redactedCount: 0,
      truncated: false,
    };
  }

  if (session.running) {
    try {
      session.child.kill("SIGTERM");
    } catch {
      // ignore if already exiting
    }
    await new Promise<void>((resolve) => {
      if (!session.running) return resolve();
      const timer = setTimeout(() => {
        if (session.running) {
          try {
            session.child.kill("SIGKILL");
          } catch {
            // ignore
          }
        }
        resolve();
      }, 450);
      timer.unref();
      session.child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  return {
    allowed: true,
    reason: "permitted",
    output: JSON.stringify({
      terminated: true,
      sessionId: session.sessionId,
      pid: session.pid,
      running: session.running,
      exitCode: session.exitCode,
      signal: session.signal,
    }),
    redactedCount: 0,
    truncated: false,
  };
}

export interface OsProcessInfo {
  pid: number;
  cpuPercent: number;
  memoryPercent: number;
  command: string;
  args: string;
}

export function parsePsOutput(stdout: string, limit = 50): OsProcessInfo[] {
  const parsed: OsProcessInfo[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^PID\b/i.test(line)) continue;
    const match = line.match(/^(\d+)\s+([\d.]+)\s+([\d.]+)\s+(\S+)\s*(.*)$/);
    if (!match) continue;
    const pid = Number(match[1]);
    const cpuPercent = Number(match[2]);
    const memoryPercent = Number(match[3]);
    if (!Number.isFinite(pid)) continue;
    const command = match[4] ?? "";
    const args = redactSensitiveOutput((match[5] || command).trim()).text.slice(0, 200);
    parsed.push({
      pid,
      cpuPercent: Number.isFinite(cpuPercent) ? cpuPercent : 0,
      memoryPercent: Number.isFinite(memoryPercent) ? memoryPercent : 0,
      command,
      args,
    });
  }
  parsed.sort((a, b) => b.cpuPercent - a.cpuPercent || b.memoryPercent - a.memoryPercent || a.pid - b.pid);
  return parsed.slice(0, limit);
}

export async function listOsProcesses(limitRaw = 50): Promise<AgentOpResult> {
  const limit = Math.max(1, Math.min(200, Math.floor(limitRaw)));
  try {
    if (process.platform === "win32") {
      const { stdout } = await execFileAsync("tasklist", ["/FO", "CSV", "/NH"], {
        timeout: 10_000,
        maxBuffer: 1024 * 1024,
        shell: false,
        windowsHide: true,
      });
      const rows: OsProcessInfo[] = [];
      for (const line of stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const cols = trimmed.replace(/^"|"$/g, "").split('","');
        if (cols.length < 2) continue;
        const pid = Number(cols[1]);
        if (!Number.isFinite(pid)) continue;
        rows.push({
          pid,
          cpuPercent: 0,
          memoryPercent: 0,
          command: cols[0] ?? "unknown",
          args: cols[0] ?? "unknown",
        });
      }
      const bounded = rows.slice(0, limit);
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify({ processes: bounded, total: bounded.length, sortedBy: "pid" }),
        redactedCount: 0,
        truncated: rows.length > limit,
      };
    }

    const args =
      process.platform === "darwin"
        ? ["-Ao", "pid,pcpu,pmem,comm,args", "-r"]
        : ["-eo", "pid,pcpu,pmem,comm,args", "--sort=-pcpu"];
    const { stdout } = await execFileAsync("ps", args, {
      timeout: 10_000,
      maxBuffer: 2 * 1024 * 1024,
      shell: false,
    });
    const all = parsePsOutput(stdout, 500);
    const bounded = all.slice(0, limit);
    return {
      allowed: true,
      reason: "permitted",
      output: JSON.stringify({
        processes: bounded,
        total: all.length,
        returned: bounded.length,
        sortedBy: "cpuPercent_desc",
      }),
      redactedCount: 0,
      truncated: all.length > limit,
    };
  } catch (error) {
    return {
      allowed: false,
      reason: error instanceof Error ? error.message.slice(0, 160) : "list-processes-failed",
      redactedCount: 0,
      truncated: false,
    };
  }
}

export async function shutdownManagedProcessesForTests(): Promise<void> {
  for (const session of managedSessions.values()) {
    if (session.running) {
      try {
        session.child.kill("SIGKILL");
      } catch {
        // ignore
      }
    }
  }
  managedSessions.clear();
}
