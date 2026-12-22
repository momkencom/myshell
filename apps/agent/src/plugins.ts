import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  DevicePluginPrerequisiteCheckItem,
  DevicePluginPrerequisiteReport,
  DevicePluginRuntimePayload,
} from "@myshell/contracts";
import { redactSensitiveOutput } from "@myshell/security";
import { discoverLocalServicesAndMcp } from "./local-discovery.js";

interface SupervisedPlugin {
  pluginId: string;
  slug: string;
  process: ChildProcessWithoutNullStreams;
  startedAt: string;
  logs: string[];
  exitCode: number | null;
}

const MAX_LOG_LINES = 200;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const supervised = new Map<string, SupervisedPlugin>();

function getPluginsBaseDir(): string {
  const override = process.env["MYSHELL_PLUGINS_DIR"]?.trim();
  const base = override || path.join(os.homedir(), ".myshell", "plugins");
  return path.resolve(base);
}

function safeSlug(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!cleaned || cleaned.length > 64) throw new Error("invalid-plugin-slug");
  return cleaned;
}

export function resolveConfinedPluginDir(slug: string, workingSubdir?: string): string {
  const baseDir = getPluginsBaseDir();
  const pluginDir = path.resolve(baseDir, safeSlug(slug));
  if (!pluginDir.startsWith(baseDir + path.sep)) {
    throw new Error("plugin-path-escape-blocked");
  }
  if (!workingSubdir || !workingSubdir.trim()) return pluginDir;
  const resolved = path.resolve(pluginDir, workingSubdir.trim());
  if (resolved !== pluginDir && !resolved.startsWith(pluginDir + path.sep)) {
    throw new Error("plugin-subdir-escape-blocked");
  }
  return resolved;
}

function inferLocalDirFromPayload(payload: DevicePluginRuntimePayload): string | undefined {
  const candidateArgs = [...(payload.mcpArgs ?? []), ...(payload.args ?? [])];
  for (const arg of candidateArgs) {
    if (typeof arg !== "string" || !arg.trim()) continue;
    if (path.isAbsolute(arg) && !arg.startsWith("-")) {
      try {
        const stat = fs.statSync(arg);
        if (stat.isFile()) return path.dirname(arg);
        if (stat.isDirectory()) return arg;
      } catch {
        const parent = path.dirname(arg);
        if (parent !== arg && fs.existsSync(parent)) return parent;
      }
    }
  }
  const candidateCmds = [payload.command, payload.mcpCommand].filter((c): c is string => Boolean(c?.trim()));
  for (const cmd of candidateCmds) {
    if (path.isAbsolute(cmd)) {
      const binDir = path.dirname(cmd);
      const maybeEnv = path.dirname(binDir);
      if (
        path.basename(binDir) === "bin" &&
        /(?:^|[-_.])(v?env|conda)$/i.test(path.basename(maybeEnv))
      ) {
        const projectDir = path.dirname(maybeEnv);
        if (fs.existsSync(projectDir)) return projectDir;
      }
      if (fs.existsSync(binDir)) return binDir;
    }
  }
  return undefined;
}

function resolvePluginCwd(payload: DevicePluginRuntimePayload): string {
  if (payload.sourceType === "local") {
    if (payload.localPath?.trim()) {
      const target = path.resolve(payload.localPath.trim());
      if (payload.workingSubdir?.trim()) {
        const sub = path.resolve(target, payload.workingSubdir.trim());
        if (sub === target || sub.startsWith(target + path.sep)) return sub;
        throw new Error("plugin-subdir-escape-blocked");
      }
      return target;
    }
    const inferred = inferLocalDirFromPayload(payload);
    if (inferred) return inferred;
    if (payload.command?.trim() || payload.mcpCommand?.trim()) {
      return os.homedir();
    }
  }
  return resolveConfinedPluginDir(payload.slug, payload.workingSubdir);
}

function resolveExecutable(command: string, cwd: string): string {
  const trimmed = command.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) throw new Error("invalid-plugin-command");
  if (trimmed.startsWith("./") || trimmed.startsWith("../")) {
    const candidate = path.resolve(cwd, trimmed);
    if (!candidate.startsWith(cwd + path.sep) && candidate !== cwd) {
      throw new Error("plugin-executable-escape-blocked");
    }
    return candidate;
  }
  return trimmed;
}

function buildLoopbackUrl(
  payload: DevicePluginRuntimePayload,
  subpath: string,
  extraQuery?: Record<string, string>,
): URL {
  const host = (payload.httpHost ?? "127.0.0.1").trim().toLowerCase();
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error("plugin-http-host-must-be-loopback");
  }
  const port = payload.httpPort;
  if (!port || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("plugin-port-required");
  }
  const normalizedPath = subpath.startsWith("/") ? subpath : `/${subpath}`;
  if (normalizedPath.includes("..")) throw new Error("invalid-plugin-path");
  const formattedHost = host === "::1" ? "[::1]" : host;
  const url = new URL(`http://${formattedHost}:${port}${normalizedPath}`);
  if (extraQuery) {
    for (const [k, v] of Object.entries(extraQuery)) {
      url.searchParams.set(k, v);
    }
  }
  return url;
}

function appendLog(entry: SupervisedPlugin, stream: "stdout" | "stderr" | "sys", raw: string): void {
  const lines = raw.split(/\r?\n/).filter((line) => line.length > 0);
  for (const line of lines) {
    const clean = redactSensitiveOutput(line).text.slice(0, 500);
    entry.logs.push(`[${new Date().toISOString()}] [${stream}] ${clean}`);
    if (entry.logs.length > MAX_LOG_LINES) {
      entry.logs.splice(0, entry.logs.length - MAX_LOG_LINES);
    }
  }
}

function buildSafeEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ...(extra ?? {}),
  };
}

function runCommandOnce(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs = 120_000,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const execPath = resolveExecutable(command, cwd);
    const child = spawn(execPath, args, {
      cwd,
      env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      try { child.kill("SIGTERM"); } catch { /* ignore */ }
      reject(new Error(`command-timeout:${command}`));
    }, timeoutMs);
    timer.unref();

    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < 16_384) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 16_384) stderr += chunk.toString("utf8");
    });
    child.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

async function callStdioMcp(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  requests: Array<Record<string, unknown>>,
  timeoutMs = 20_000,
): Promise<Array<Record<string, unknown>>> {
  const execPath = resolveExecutable(command, cwd);
  return new Promise((resolve, reject) => {
    const child = spawn(execPath, args, {
      cwd,
      env,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let buffer = "";
    let stderr = "";
    const responses: Array<Record<string, unknown>> = [];
    const expectedIds = new Set(
      requests.filter((r) => r["id"] !== undefined).map((r) => String(r["id"])),
    );
    let settled = false;

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.stdin.end(); } catch { /* ignore */ }
      try { child.kill("SIGTERM"); } catch { /* ignore */ }
      if (err) reject(err);
      else resolve(responses);
    };

    const timer = setTimeout(() => {
      finish(new Error(stderr.trim() || "stdio-mcp-timeout"));
    }, timeoutMs);
    timer.unref();

    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as Record<string, unknown>;
          if (parsed["id"] !== undefined && expectedIds.has(String(parsed["id"]))) {
            responses.push(parsed);
            if (responses.length >= expectedIds.size) {
              finish();
              return;
            }
          }
        } catch {
          // Ignore non-JSON banner output from local MCP scripts.
        }
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString("utf8");
    });

    child.once("error", (err) => finish(err));
    child.once("close", () => {
      if (!settled) {
        if (responses.length > 0) finish();
        else finish(new Error(stderr.trim() || "stdio-mcp-exited-without-response"));
      }
    });

    try {
      for (const req of requests) {
        child.stdin.write(`${JSON.stringify(req)}\n`);
      }
    } catch (err) {
      finish(err instanceof Error ? err : new Error("stdio-mcp-write-failed"));
    }
  });
}

async function fetchLoopback(
  url: URL,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  },
): Promise<{ status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);
  timer.unref();
  try {
    const res = await fetch(url.toString(), {
      method: options.method ?? "GET",
      headers: options.headers ?? {},
      ...(options.body !== undefined ? { body: options.body } : {}),
      signal: controller.signal,
    });
    const text = (await res.text()).slice(0, 65_536);
    return { status: res.status, text };
  } finally {
    clearTimeout(timer);
  }
}

export interface PluginExecutionResult {
  allowed: boolean;
  reason: string;
  output?: string;
  redactedCount: number;
  truncated: boolean;
}

function wrapOutput(text: string): PluginExecutionResult {
  const redacted = redactSensitiveOutput(text);
  return {
    allowed: true,
    reason: "permitted",
    output: redacted.text,
    redactedCount: redacted.redactedCount,
    truncated: redacted.truncated,
  };
}

function fail(reason: string): PluginExecutionResult {
  const redacted = redactSensitiveOutput(reason);
  return {
    allowed: false,
    reason: redacted.text,
    redactedCount: redacted.redactedCount,
    truncated: redacted.truncated,
  };
}

const SAFE_BINARY_NAME = /^[a-zA-Z0-9._+-]{1,64}$/;

export function checkBinaryPrerequisites(names: string[]): DevicePluginPrerequisiteReport {
  const pathEnv = process.env["PATH"] ?? "";
  const searchDirs = pathEnv
    .split(path.delimiter)
    .map((dir) => dir.trim())
    .filter((dir) => dir.length > 0);
  const uniqueNames = Array.from(
    new Set(names.map((n) => n.trim()).filter((n) => SAFE_BINARY_NAME.test(n))),
  ).slice(0, 32);

  const items: DevicePluginPrerequisiteCheckItem[] = uniqueNames.map((name) => {
    const extList =
      process.platform === "win32"
        ? (process.env["PATHEXT"] ?? ".EXE;.CMD;.BAT").split(";").filter(Boolean)
        : [""];
    for (const dir of searchDirs) {
      for (const ext of extList) {
        const candidate = path.join(dir, `${name}${ext}`);
        try {
          const stat = fs.statSync(candidate);
          if (!stat.isFile()) continue;
          if (process.platform !== "win32") {
            fs.accessSync(candidate, fs.constants.X_OK);
          }
          return { name, found: true, path: candidate };
        } catch {
          // Continue searching remaining PATH entries.
        }
      }
    }
    return { name, found: false };
  });

  return {
    checkedAt: new Date().toISOString(),
    allFound: items.every((item) => item.found),
    items,
  };
}

export async function executeDevicePluginOperation(
  toolName: string,
  payload: DevicePluginRuntimePayload,
): Promise<PluginExecutionResult> {
  const env = buildSafeEnv(payload.resolvedEnv);

  try {
    if (toolName === "plugin.check-prereqs") {
      const candidates =
        payload.prerequisites && payload.prerequisites.length > 0
          ? payload.prerequisites
          : payload.command
            ? [path.basename(payload.command)]
            : [];
      const report = checkBinaryPrerequisites(candidates);
      return wrapOutput(JSON.stringify(report));
    }

    if (toolName === "plugin.discover-local") {
      const report = await discoverLocalServicesAndMcp();
      return wrapOutput(JSON.stringify(report));
    }

    if (toolName === "plugin.install") {
      if (payload.sourceType === "local") {
        const cwd = resolvePluginCwd(payload);
        if (!fs.existsSync(cwd)) {
          return fail(`local-plugin-path-not-found:${cwd}`);
        }
        return wrapOutput(`Verified local plugin path: ${cwd}`);
      }

      const pluginDir = resolveConfinedPluginDir(payload.slug);
      fs.mkdirSync(path.dirname(pluginDir), { recursive: true, mode: 0o700 });
      const logs: string[] = [];

      if ((payload.sourceType === "github" || payload.sourceType === "catalog") && payload.sourceUrl) {
        const parsed = new URL(payload.sourceUrl);
        if (parsed.protocol !== "https:") return fail("plugin-repo-requires-https");
        if (!fs.existsSync(path.join(pluginDir, ".git"))) {
          if (payload.sourceRef && payload.sourceRef.trim().startsWith("-")) {
            return fail("invalid-plugin-source-ref");
          }
          const branchArgs = payload.sourceRef
            ? ["--depth", "1", "--branch", payload.sourceRef.trim(), "--", parsed.toString(), pluginDir]
            : ["--depth", "1", "--", parsed.toString(), pluginDir];
          const clone = await runCommandOnce("git", ["clone", ...branchArgs], path.dirname(pluginDir), env);
          if (clone.code !== 0) return fail(clone.stderr.trim() || `git-clone-failed:${clone.code}`);
          logs.push(`Cloned ${parsed.toString()} into ${pluginDir}`);
        } else {
          const pull = await runCommandOnce("git", ["pull", "--ff-only"], pluginDir, env);
          if (pull.code !== 0) return fail(pull.stderr.trim() || `git-pull-failed:${pull.code}`);
          logs.push(`Updated repository at ${pluginDir}`);
        }
      } else {
        fs.mkdirSync(pluginDir, { recursive: true, mode: 0o700 });
      }

      if (payload.sourceType === "package" && payload.packageSpec?.trim()) {
        const spec = payload.packageSpec.trim();
        if (spec.startsWith("-") || /[\r\n\0]/.test(spec)) {
          return fail("invalid-plugin-package-spec");
        }
        const res = await runCommandOnce("npm", ["install", "--prefix", pluginDir, "--", spec], pluginDir, env);
        if (res.code !== 0) return fail(res.stderr.trim() || `package-install-failed:${res.code}`);
        logs.push(`Installed package ${spec}`);
      }

      for (const step of payload.installSteps ?? []) {
        const stepCwd = resolveConfinedPluginDir(payload.slug, step.workingSubdir);
        const res = await runCommandOnce(step.command, step.args, stepCwd, env);
        if (res.code !== 0) {
          return fail(`install-step-failed:${step.label}:${res.stderr.trim() || res.code}`);
        }
        logs.push(`Completed step: ${step.label}`);
      }

      return wrapOutput(logs.join("\n") || `Plugin ready at ${pluginDir}`);
    }

    if (toolName === "plugin.start" || toolName === "plugin.restart") {
      if (toolName === "plugin.restart") {
        const existing = supervised.get(payload.pluginId);
        if (existing) {
          try { existing.process.kill("SIGTERM"); } catch { /* ignore */ }
          supervised.delete(payload.pluginId);
        }
      }

      if (payload.transport === "stdio-mcp") {
        const cwd = resolvePluginCwd(payload);
        if (!fs.existsSync(cwd)) return fail(`plugin-dir-not-found:${cwd}`);
        return wrapOutput("stdio-mcp plugin runs on demand during discover/invoke.");
      }

      if (!payload.command) {
        // Attach-only local HTTP or HTTP MCP plugin: verify health instead of spawning.
        const healthUrl = buildLoopbackUrl(payload, payload.healthPath ?? "/health", payload.resolvedQueryParams);
        const probe = await fetchLoopback(healthUrl, {
          headers: payload.resolvedHeaders ?? {},
          timeoutMs: 8_000,
        });
        if (probe.status >= 400) return fail(`health-check-failed:http-${probe.status}`);
        return wrapOutput(`Attached to running endpoint ${healthUrl.origin}${healthUrl.pathname} (HTTP ${probe.status})`);
      }

      const existing = supervised.get(payload.pluginId);
      if (existing && existing.exitCode === null) {
        return wrapOutput(`Plugin already running (PID ${existing.process.pid ?? "unknown"})`);
      }

      const cwd = resolvePluginCwd(payload);
      if (!fs.existsSync(cwd)) return fail(`plugin-dir-not-found:${cwd}`);
      const execPath = resolveExecutable(payload.command, cwd);
      const child = spawn(execPath, payload.args ?? [], {
        cwd,
        env,
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      });

      const entry: SupervisedPlugin = {
        pluginId: payload.pluginId,
        slug: payload.slug,
        process: child,
        startedAt: new Date().toISOString(),
        logs: [],
        exitCode: null,
      };
      supervised.set(payload.pluginId, entry);
      appendLog(entry, "sys", `Started ${payload.command} ${(payload.args ?? []).join(" ")}`);

      child.stdout.on("data", (buf: Buffer) => appendLog(entry, "stdout", buf.toString("utf8")));
      child.stderr.on("data", (buf: Buffer) => appendLog(entry, "stderr", buf.toString("utf8")));
      child.once("close", (code) => {
        entry.exitCode = code ?? -1;
        appendLog(entry, "sys", `Process exited with code ${entry.exitCode}`);
      });

      await new Promise((r) => setTimeout(r, 600));
      if (entry.exitCode !== null) {
        return fail(`plugin-exited-immediately:code-${entry.exitCode}\n${entry.logs.slice(-10).join("\n")}`);
      }

      return wrapOutput(`Running (PID ${child.pid ?? "unknown"}) since ${entry.startedAt}`);
    }

    if (toolName === "plugin.stop") {
      const existing = supervised.get(payload.pluginId);
      if (!existing || existing.exitCode !== null) {
        supervised.delete(payload.pluginId);
        return wrapOutput("Plugin was not running.");
      }
      try {
        existing.process.kill("SIGTERM");
        await new Promise((r) => setTimeout(r, 400));
        if (existing.exitCode === null) existing.process.kill("SIGKILL");
      } catch {
        // Ignore already-stopped process.
      }
      supervised.delete(payload.pluginId);
      return wrapOutput("Plugin stopped.");
    }

    if (toolName === "plugin.health") {
      const proc = supervised.get(payload.pluginId);
      const procRunning = Boolean(proc && proc.exitCode === null);

      if (payload.httpPort) {
        const url = buildLoopbackUrl(payload, payload.healthPath ?? "/health", payload.resolvedQueryParams);
        const probe = await fetchLoopback(url, {
          headers: payload.resolvedHeaders ?? {},
          timeoutMs: 8_000,
        });
        if (probe.status >= 400) {
          return fail(`HTTP ${probe.status} from ${url.pathname}`);
        }
        return wrapOutput(
          `Healthy (HTTP ${probe.status})${procRunning ? ` · PID ${proc?.process.pid}` : ""}`,
        );
      }

      if (procRunning) {
        return wrapOutput(`Running (PID ${proc?.process.pid})`);
      }
      const cwd = resolvePluginCwd(payload);
      return fs.existsSync(cwd)
        ? wrapOutput(`Ready at ${cwd} (stdio on demand)`)
        : fail(`plugin-dir-not-found:${cwd}`);
    }

    if (toolName === "plugin.logs") {
      const proc = supervised.get(payload.pluginId);
      const lines = proc?.logs ?? [];
      return wrapOutput(JSON.stringify({ lines }));
    }

    if (toolName === "plugin.discover") {
      if (payload.transport === "http-mcp") {
        const url = buildLoopbackUrl(payload, payload.mcpEndpointPath ?? "/mcp", payload.resolvedQueryParams);
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          ...(payload.resolvedHeaders ?? {}),
        };
        const listRes = await fetchLoopback(url, {
          method: "POST",
          headers,
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
          timeoutMs: 15_000,
        });
        if (listRes.status >= 400) return fail(`mcp-discover-failed:http-${listRes.status}`);
        const parsed = JSON.parse(listRes.text) as { result?: { tools?: unknown[] } };
        return wrapOutput(JSON.stringify({ tools: parsed.result?.tools ?? [] }));
      }

      if (payload.transport === "stdio-mcp" || payload.transport === "dual-http-mcp") {
        const mcpCmd = payload.mcpCommand || payload.command;
        if (!mcpCmd) return fail("mcp-command-required");
        const cwd = resolvePluginCwd(payload);
        if (!fs.existsSync(cwd)) return fail(`plugin-dir-not-found:${cwd}`);
        const responses = await callStdioMcp(mcpCmd, payload.mcpArgs ?? payload.args ?? [], cwd, env, [
          {
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: "2024-11-05",
              capabilities: {},
              clientInfo: { name: "myshell-agent", version: "1.0.0" },
            },
          },
          { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
          { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
        ]);
        const toolsMsg = responses.find((r) => String(r["id"]) === "2");
        const result = toolsMsg?.["result"] as { tools?: unknown[] } | undefined;
        return wrapOutput(JSON.stringify({ tools: result?.tools ?? [] }));
      }

      // local-http
      const url = buildLoopbackUrl(payload, payload.healthPath ?? "/", payload.resolvedQueryParams);
      const probe = await fetchLoopback(url, { headers: payload.resolvedHeaders ?? {}, timeoutMs: 8_000 });
      if (probe.status >= 400) return fail(`health-check-failed:http-${probe.status}`);
      return wrapOutput(
        JSON.stringify({
          tools: [
            {
              name: "http_request",
              description: `Send an HTTP request to local plugin service ${payload.slug} (${url.origin}).`,
              inputSchema: {
                type: "object",
                properties: {
                  method: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] },
                  path: { type: "string", description: "Relative path starting with /" },
                  body: { type: "object" },
                },
                required: ["path"],
              },
            },
          ],
        }),
      );
    }

    if (toolName === "plugin.invoke") {
      if (!payload.toolName) return fail("plugin-tool-name-required");

      if (payload.transport === "http-mcp") {
        const url = buildLoopbackUrl(payload, payload.mcpEndpointPath ?? "/mcp", payload.resolvedQueryParams);
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          ...(payload.resolvedHeaders ?? {}),
        };
        const callRes = await fetchLoopback(url, {
          method: "POST",
          headers,
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: Date.now(),
            method: "tools/call",
            params: { name: payload.toolName, arguments: payload.toolArguments ?? {} },
          }),
          timeoutMs: 30_000,
        });
        if (callRes.status >= 400) return fail(`mcp-invoke-failed:http-${callRes.status}:${callRes.text}`);
        return wrapOutput(callRes.text);
      }

      if (payload.transport === "stdio-mcp" || payload.transport === "dual-http-mcp") {
        const mcpCmd = payload.mcpCommand || payload.command;
        if (!mcpCmd) return fail("mcp-command-required");
        const cwd = resolvePluginCwd(payload);
        if (!fs.existsSync(cwd)) return fail(`plugin-dir-not-found:${cwd}`);
        const responses = await callStdioMcp(
          mcpCmd,
          payload.mcpArgs ?? payload.args ?? [],
          cwd,
          env,
          [
            {
              jsonrpc: "2.0",
              id: 1,
              method: "initialize",
              params: {
                protocolVersion: "2024-11-05",
                capabilities: {},
                clientInfo: { name: "myshell-agent", version: "1.0.0" },
              },
            },
            { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
            {
              jsonrpc: "2.0",
              id: 2,
              method: "tools/call",
              params: { name: payload.toolName, arguments: payload.toolArguments ?? {} },
            },
          ],
          60_000,
        );
        const callMsg = responses.find((r) => String(r["id"]) === "2");
        if (!callMsg) return fail("stdio-mcp-no-tool-response");
        return wrapOutput(JSON.stringify(callMsg["result"] ?? callMsg["error"] ?? callMsg));
      }

      // local-http
      const rawArgs = payload.toolArguments ?? {};
      const method = typeof rawArgs["method"] === "string" ? rawArgs["method"].toUpperCase() : "GET";
      const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
      if (!ALLOWED_METHODS.has(method)) {
        return fail("invalid-http-method");
      }
      const relPath = typeof rawArgs["path"] === "string" ? rawArgs["path"] : "/";
      const url = buildLoopbackUrl(payload, relPath, payload.resolvedQueryParams);
      const headers: Record<string, string> = { ...(payload.resolvedHeaders ?? {}) };
      const bodyStr =
        rawArgs["body"] !== undefined && method !== "GET" && method !== "HEAD"
          ? JSON.stringify(rawArgs["body"])
          : undefined;
      if (bodyStr !== undefined && !headers["Content-Type"]) {
        headers["Content-Type"] = "application/json";
      }
      const res = await fetchLoopback(url, {
        method,
        headers,
        ...(bodyStr !== undefined ? { body: bodyStr } : {}),
        timeoutMs: 30_000,
      });
      return res.status >= 400
        ? fail(`HTTP ${res.status}: ${res.text}`)
        : wrapOutput(res.text);
    }

    if (toolName === "plugin.uninstall") {
      const existing = supervised.get(payload.pluginId);
      if (existing) {
        try { existing.process.kill("SIGTERM"); } catch { /* ignore */ }
        supervised.delete(payload.pluginId);
      }
      if (payload.sourceType !== "local") {
        const pluginDir = resolveConfinedPluginDir(payload.slug);
        if (fs.existsSync(pluginDir)) {
          fs.rmSync(pluginDir, { recursive: true, force: true });
        }
      }
      return wrapOutput("Plugin removed from device.");
    }

    return fail("unsupported-plugin-action");
  } catch (error) {
    return fail(error instanceof Error ? error.message : "plugin-execution-failed");
  }
}
