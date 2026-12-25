import { spawn } from "node:child_process";
import {
  buildSanitizedStdioEnv,
  MCP_SUPPORTED_PROTOCOL_VERSION_SET,
  validateStdioServerConfig,
  type StdioServerConfig,
} from "@myshell/security";

const MAX_STDOUT_BYTES = 1024 * 1024;
const MAX_STDERR_BYTES = 8 * 1024;
const DEFAULT_TIMEOUT_MS = 20_000;

export interface StdioRpcEnvelope {
  jsonrpc?: string;
  id?: number | string | null;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string };
}

export interface StdioMcpCallOptions {
  timeoutMs?: number;
  allowlist?: Iterable<string>;
}

function sendLine(stream: NodeJS.WritableStream, payload: Record<string, unknown>): void {
  stream.write(`${JSON.stringify(payload)}\n`);
}

function killProcessQuietly(child: ReturnType<typeof spawn>): void {
  if (child.killed || child.exitCode !== null) return;
  try {
    child.kill("SIGTERM");
  } catch {
    return;
  }
  const timer = setTimeout(() => {
    if (child.exitCode === null) {
      try {
        child.kill("SIGKILL");
      } catch {
        // Already exited.
      }
    }
  }, 500);
  timer.unref();
}

/**
 * Spawns an allowlisted MCP stdio server without shell interpolation, performs
 * the MCP initialize handshake, executes the requested JSON-RPC calls, and
 * terminates the child process cleanly.
 */
export async function runStdioMcpSession(
  rawConfig: { command?: unknown; args?: unknown; cwd?: unknown },
  calls: Array<{ method: string; params?: Record<string, unknown> }>,
  options?: StdioMcpCallOptions,
): Promise<{
  protocolVersion: string;
  responses: Array<{ result?: Record<string, unknown>; error?: { code?: number; message?: string } }>;
}> {
  const checked = validateStdioServerConfig({
    command: rawConfig.command,
    args: rawConfig.args,
    cwd: rawConfig.cwd,
    ...(options?.allowlist ? { allowlist: options.allowlist } : {}),
  });
  if (!checked.ok) {
    throw new Error(checked.error);
  }
  const config: StdioServerConfig = checked.config;
  const timeoutMs = Math.max(1000, Math.min(60_000, Math.floor(options?.timeoutMs ?? DEFAULT_TIMEOUT_MS)));

  const child = spawn(config.command, config.args, {
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
    env: buildSanitizedStdioEnv(),
    ...(config.cwd ? { cwd: config.cwd } : {}),
  });

  let stdoutBuffer = "";
  let totalStdoutBytes = 0;
  let stderrTail = "";
  const pending = new Map<number, {
    resolve: (envelope: StdioRpcEnvelope) => void;
    reject: (error: Error) => void;
  }>();

  let settled = false;
  const failAll = (err: Error) => {
    if (settled) return;
    settled = true;
    for (const waiter of pending.values()) {
      waiter.reject(err);
    }
    pending.clear();
  };

  const timeoutHandle = setTimeout(() => {
    failAll(new Error("mcp-stdio-timeout"));
    killProcessQuietly(child);
  }, timeoutMs);
  timeoutHandle.unref();

  child.on("error", (error) => {
    failAll(new Error(`mcp-stdio-spawn-failed:${error.message}`));
  });

  child.on("close", (code, signal) => {
    if (pending.size > 0) {
      const detail = stderrTail.trim() ? `:${stderrTail.trim().slice(0, 120)}` : "";
      failAll(new Error(`mcp-stdio-exited-${code ?? signal ?? "unknown"}${detail}`));
    }
  });

  child.stderr.on("data", (chunk: Buffer) => {
    if (stderrTail.length < MAX_STDERR_BYTES) {
      stderrTail += chunk.toString("utf8").slice(0, MAX_STDERR_BYTES - stderrTail.length);
    }
  });

  child.stdout.on("data", (chunk: Buffer) => {
    totalStdoutBytes += chunk.byteLength;
    if (totalStdoutBytes > MAX_STDOUT_BYTES) {
      failAll(new Error("mcp-response-too-large"));
      killProcessQuietly(child);
      return;
    }
    stdoutBuffer += chunk.toString("utf8");
    let newlineIndex = stdoutBuffer.indexOf("\n");
    while (newlineIndex >= 0) {
      const line = stdoutBuffer.slice(0, newlineIndex).trim();
      stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
      newlineIndex = stdoutBuffer.indexOf("\n");
      if (!line) continue;
      let envelope: StdioRpcEnvelope;
      try {
        envelope = JSON.parse(line) as StdioRpcEnvelope;
      } catch {
        continue;
      }
      if (typeof envelope.id === "number") {
        const waiter = pending.get(envelope.id);
        if (waiter) {
          pending.delete(envelope.id);
          waiter.resolve(envelope);
        }
      }
    }
  });

  const request = (id: number, method: string, params?: Record<string, unknown>): Promise<StdioRpcEnvelope> =>
    new Promise((resolve, reject) => {
      if (settled) {
        reject(new Error("mcp-stdio-closed"));
        return;
      }
      pending.set(id, { resolve, reject });
      sendLine(child.stdin, {
        jsonrpc: "2.0",
        id,
        method,
        ...(params ? { params } : {}),
      });
    });

  try {
    const initEnv = await request(1, "initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "MyShell", version: "0.2.0" },
    });
    if (initEnv.error) {
      throw new Error(`mcp-provider-error-${String(initEnv.error.code ?? "unknown")}:${String(initEnv.error.message ?? "unknown")}`);
    }
    const protocolVersion = String(initEnv.result?.["protocolVersion"] ?? "");
    if (!MCP_SUPPORTED_PROTOCOL_VERSION_SET.has(protocolVersion)) {
      throw new Error("mcp-protocol-version-unsupported");
    }
    sendLine(child.stdin, { jsonrpc: "2.0", method: "notifications/initialized" });

    const responses: Array<{ result?: Record<string, unknown>; error?: { code?: number; message?: string } }> = [];
    for (let i = 0; i < calls.length; i += 1) {
      const call = calls[i]!;
      const env = await request(2 + i, call.method, call.params);
      if (env.jsonrpc !== "2.0") throw new Error("mcp-invalid-jsonrpc-envelope");
      if (env.error) {
        responses.push({ error: env.error });
      } else {
        responses.push({ result: env.result ?? {} });
      }
    }
    return { protocolVersion, responses };
  } finally {
    settled = true;
    clearTimeout(timeoutHandle);
    try {
      child.stdin.end();
    } catch {
      // Ignore closed stdin errors.
    }
    killProcessQuietly(child);
  }
}
