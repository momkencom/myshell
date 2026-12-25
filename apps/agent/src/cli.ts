#!/usr/bin/env node
import fs from "node:fs/promises";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { AGENT_VERSION } from "./version.js";
import type { DevicePolicyConfig, Platform } from "@myshell/contracts";
import WebSocket from "ws";
import { executeLocalOsOperation } from "./runtime.js";
import { isValidExecuteEnvelope } from "./client.js";
import { collectHostMetrics } from "./metrics.js";
import {
  installAgentSkill,
  listAgentSkills,
  loadAgentSkill,
  uninstallAgentSkill,
} from "./skills.js";
import {
  controlAgentService,
  getAgentServiceStatus,
  installAgentService,
  uninstallAgentService,
} from "./service.js";
import {
  hashAgentTokenForApproval,
  mergeDevicePolicies,
  verifyApprovalToken,
} from "@myshell/security";

interface SavedCredentials {
  serverUrl: string;
  deviceId: string;
  agentToken: string;
}

async function readSecret(prompt: string): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY || typeof input.setRawMode !== "function") {
    throw new Error("secure-token-input-requires-interactive-terminal");
  }

  process.stdout.write(prompt);
  return new Promise((resolve, reject) => {
    let value = "";
    let settled = false;
    const cleanup = () => {
      input.off("data", onData);
      input.setRawMode(false);
      input.pause();
      process.stdout.write("\n");
    };
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: Buffer | string) => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\u0003") return finish(new Error("token-input-cancelled"));
        if (char === "\u0004") return finish(new Error("token-input-ended"));
        if (char === "\r" || char === "\n") return finish();
        if (char === "\u007f" || char === "\b") {
          value = value.slice(0, -1);
          continue;
        }
        if (char >= " " && char !== "\u007f") value += char;
      }
    };
    input.setRawMode(true);
    input.resume();
    input.on("data", onData);
  });
}

function getArg(shortFlag: string, longFlag: string): string | undefined {
  const argv = process.argv;
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === shortFlag || arg === longFlag) {
      return argv[i + 1];
    }
    if (arg?.startsWith(`${longFlag}=`)) {
      return arg.slice(longFlag.length + 1);
    }
  }
  return undefined;
}

function hasFlag(shortFlag: string, longFlag: string): boolean {
  const argv = process.argv;
  return argv.includes(shortFlag) || argv.includes(longFlag);
}

function getMultiArgs(longFlag: string): string[] {
  const argv = process.argv;
  const out: string[] = [];
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === longFlag && typeof argv[i + 1] === "string") {
      out.push(...argv[i + 1]!.split(",").map((s) => s.trim()).filter(Boolean));
      i += 1;
    } else if (arg?.startsWith(`${longFlag}=`)) {
      out.push(...arg.slice(longFlag.length + 1).split(",").map((s) => s.trim()).filter(Boolean));
    }
  }
  return out;
}

function parseBoolArg(raw: string | undefined): boolean | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true" || normalized === "1" || normalized === "yes") return true;
  if (normalized === "false" || normalized === "0" || normalized === "no") return false;
  return undefined;
}

function detectPlatform(): Platform {
  if (process.platform === "win32") return "windows";
  if (process.platform === "darwin") return "darwin";
  return "linux";
}

function normalizeServerUrl(raw: string): string {
  let url = raw.trim();
  if (!url.startsWith("http://") && !url.startsWith("https://") && !url.startsWith("ws://") && !url.startsWith("wss://")) {
    if (url.startsWith("localhost") || url.startsWith("127.0.0.1")) {
      url = `http://${url}`;
    } else {
      url = `https://${url}`;
    }
  }
  return url.replace(/\/+$/, "");
}

function normalizePairingCode(code: string): string {
  const trimmed = code.trim().toUpperCase();
  const alphanumeric = trimmed.replace(/[^A-Z0-9]/g, "");
  const core = alphanumeric.startsWith("MSH") ? alphanumeric.slice(3) : alphanumeric;
  if (core.length >= 8) {
    return `MSH-${core.slice(0, 4)}-${core.slice(4)}`;
  }
  return trimmed;
}

const DEFAULT_POLICY: DevicePolicyConfig = {
  mode: "read-only",
  shellEnabled: false,
  allowedPaths:
    process.platform === "win32"
      ? ["C:\\Users\\Public\\myshell-ro"]
      : process.platform === "darwin"
        ? ["/Users/shared/myshell-ro"]
        : ["/srv/myshell-ro", "/var/log"],
  blockedCommands: ["rm", "shutdown", "reboot", "sudo", "format", "dd", "mkfs"],
  requireApprovalFor: ["write", "destructive", "privileged"],
};

function defaultFullAccessPaths(): string[] {
  const base = [process.cwd(), os.homedir()];
  if (process.platform === "win32") {
    return [...new Set([...base, "C:\\Users\\Public\\myshell-ro"])];
  }
  if (process.platform === "darwin") {
    return [...new Set([...base, "/tmp", "/Users/shared/myshell-ro"])];
  }
  return [...new Set([...base, "/tmp", "/srv", "/var/log"])];
}

async function writePrivateJsonAtomic(filePath: string, data: unknown): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  let handle: Awaited<ReturnType<typeof fs.open>> | undefined;
  try {
    handle = await fs.open(tmpPath, "wx", 0o600);
    await handle.writeFile(`${JSON.stringify(data, null, 2)}\n`, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await fs.rename(tmpPath, filePath);
    await fs.chmod(filePath, 0o600).catch(() => undefined);
  } finally {
    await handle?.close().catch(() => undefined);
    await fs.unlink(tmpPath).catch(() => undefined);
  }
}

async function ensureLocalPolicyFile(configDir: string): Promise<DevicePolicyConfig> {
  const policyPath = path.join(configDir, "policy.json");
  try {
    const raw = await fs.readFile(policyPath, "utf8");
    return JSON.parse(raw) as DevicePolicyConfig;
  } catch {
    try {
      await writePrivateJsonAtomic(policyPath, DEFAULT_POLICY);
    } catch {
      // Ignore write error on read-only environments
    }
    return DEFAULT_POLICY;
  }
}

async function applyCliPolicyOverrides(configDir: string): Promise<{ policy: DevicePolicyConfig; updated: boolean }> {
  const readOnlyFlag = hasFlag("--readonly", "--read-only");
  const fullAccess = !readOnlyFlag && hasFlag("--full-access", "--full-access");
  const rawMode = getArg("--mode", "--mode")?.trim().toLowerCase();
  const explicitPaths = getMultiArgs("--allow-path");
  const explicitCmds = getMultiArgs("--allow-cmd");
  const explicitBlocked = getMultiArgs("--blocked-cmd");
  const explicitShell = parseBoolArg(getArg("--shell", "--shell"));

  if (readOnlyFlag) {
    process.env["MYSHELL_READONLY"] = "true";
  }

  const hasChanges =
    readOnlyFlag ||
    fullAccess ||
    rawMode !== undefined ||
    explicitPaths.length > 0 ||
    explicitCmds.length > 0 ||
    explicitBlocked.length > 0 ||
    explicitShell !== undefined;

  const existing = await ensureLocalPolicyFile(configDir);
  if (!hasChanges) {
    return { policy: existing, updated: false };
  }

  let nextMode: DevicePolicyConfig["mode"] = existing.mode;
  if (readOnlyFlag) {
    nextMode = "read-only";
  } else if (fullAccess) {
    nextMode = "full";
  } else if (rawMode === "read-only" || rawMode === "restricted" || rawMode === "full") {
    nextMode = rawMode;
  } else if (rawMode !== undefined) {
    throw new Error(`Invalid --mode "${rawMode}". Expected read-only, restricted, or full.`);
  }

  const nextShell =
    nextMode === "read-only"
      ? false
      : explicitShell !== undefined
        ? explicitShell
        : fullAccess
          ? true
          : nextMode === "full"
            ? true
            : existing.shellEnabled;

  const nextAllowedPaths =
    explicitPaths.length > 0
      ? explicitPaths.map((p) => path.resolve(p))
      : fullAccess
        ? [...new Set([...existing.allowedPaths, ...defaultFullAccessPaths()])]
        : existing.allowedPaths;

  const nextRequireApprovalFor: DevicePolicyConfig["requireApprovalFor"] = fullAccess
    ? []
    : nextMode === "read-only"
      ? ["write", "destructive", "privileged"]
      : existing.requireApprovalFor;

  const nextPolicy: DevicePolicyConfig = {
    mode: nextMode,
    shellEnabled: nextShell,
    allowedPaths: nextAllowedPaths,
    blockedCommands: explicitBlocked.length > 0 ? explicitBlocked : existing.blockedCommands,
    requireApprovalFor: nextRequireApprovalFor,
    ...(explicitCmds.length > 0
      ? { allowedCommands: explicitCmds }
      : !fullAccess && existing.allowedCommands !== undefined
        ? { allowedCommands: existing.allowedCommands }
        : {}),
  };

  await writePrivateJsonAtomic(path.join(configDir, "policy.json"), nextPolicy);
  return { policy: nextPolicy, updated: true };
}

async function loadEffectiveLocalPolicy(configDir: string, cloudPolicy: DevicePolicyConfig): Promise<DevicePolicyConfig> {
  const local = await ensureLocalPolicyFile(configDir);
  return mergeDevicePolicies(local, cloudPolicy);
}


function printHelp(): void {
  console.log(`
MyShell Connector Agent v${AGENT_VERSION} (Node.js / Multi-Platform)
Connects client devices to the MyShell platform via an outbound TLS WebSocket tunnel.

Usage:
  node ~/.myshell/agent.mjs --server <URL> --code <PAIRING_CODE> [options]
  node ~/.myshell/agent.mjs --install-service [options]

Options:
  -c, --code <CODE>      Pairing code generated from the MyShell dashboard (e.g. MSH-6667-MJ3QZ8Z2BQ)
  -s, --server <URL>     MyShell platform server URL (defaults to MYSHELL_SERVER or http://127.0.0.1:3000)
  -n, --name <NAME>      Custom friendly display name for this device (defaults to system hostname)
  --install-service      Install and start the connector as a persistent OS background service (user scope)
  --install-system-service Install as a boot-level system service (systemd system / LaunchDaemon / Windows ONSTART)
  --service-scope <SCOPE>  Service scope: "user" (default) or "system"
  --service-user <USER>    OS user to run the Linux systemd system service as (optional)
  --uninstall-service    Stop and remove the installed OS background service
  --service-status       Show background service status (systemd / launchd / Windows Task)
  --start-service        Start the installed background service
  --stop-service         Stop the installed background service
  --restart-service      Restart the installed background service
  --full-access          Configure local policy ceiling for Full-Access CLI mode (mode=full, shell=true)
  --readonly             Lock local policy to read-only mode (shell=false, mutating tools off)
  --mode <MODE>          Set local policy mode: "read-only", "restricted", or "full"
  --allow-path <DIR>     Set allowed filesystem/cwd paths (repeatable or comma-separated)
  --allow-cmd <CMD>      Restrict allowed command prefixes (repeatable or comma-separated)
  --blocked-cmd <CMD>    Override blocked command prefixes (repeatable or comma-separated)
  --apply-policy         Apply policy flags to ~/.myshell/policy.json and exit
  --status               Show enrollment credentials, local policy, and config directory
  --replace-token        Securely prompt for a rotated token and save it locally
  --reset                Remove saved credentials from the agent config directory
  skills list            List installed Agent Skills in ~/.agents/skills
  skills load <NAME>     Print SKILL.md (or --file <rel>) for an installed skill
  skills install <NAME>  Install a skill into ~/.agents/skills (--source <URL> or --file <PATH>)
  skills uninstall <NAME> Remove an installed skill from ~/.agents/skills
  -v, --version          Print agent version
  -h, --help             Show this help message

Environment Variables:
  MYSHELL_CONFIG_DIR     Agent configuration directory (defaults to ~/.myshell)
  MYSHELL_SKILLS_DIR     Agent skills directory (defaults to ~/.agents/skills)
  MYSHELL_SERVER         Control plane URL
  MYSHELL_CODE           One-time pairing code
  MYSHELL_NAME           Friendly device label

Security Guarantee:
  - Outbound-only TLS WebSocket connection (no listening ports opened on your client device)
  - Local device-side policy ceiling enforced from ~/.myshell/policy.json
  - Sensitive tokens and environment credentials automatically redacted before relay
`);
}

async function main(): Promise<void> {
  const configDir = process.env.MYSHELL_CONFIG_DIR?.trim() || path.join(os.homedir(), ".myshell");
  const credFile = path.join(configDir, "agent.json");

  if (hasFlag("-v", "--version")) {
    console.log(AGENT_VERSION);
    return;
  }

  if (hasFlag("-h", "--help")) {
    printHelp();
    return;
  }

  if (process.argv[2] === "skills") {
    const sub = process.argv[3] ?? "list";
    const targetName = process.argv[4] && !process.argv[4].startsWith("-") ? process.argv[4] : "";
    if (sub === "list") {
      const res = await listAgentSkills();
      if (!res.allowed) {
        console.error(`[myshell-agent] Failed to list skills: ${res.reason}`);
        process.exit(1);
      }
      console.log(res.output ?? "{}");
      return;
    }
    if (sub === "load") {
      const fileArg = getArg("-f", "--file");
      const res = await loadAgentSkill({ name: targetName, ...(fileArg ? { file: fileArg } : {}) });
      if (!res.allowed) {
        console.error(`[myshell-agent] Failed to load skill: ${res.reason}`);
        process.exit(1);
      }
      console.log(res.output ?? "{}");
      return;
    }
    if (sub === "install") {
      const sourceUrl = getArg("-s", "--source") ?? getArg("--url", "--url");
      const localFile = getArg("-f", "--file");
      const description = getArg("-d", "--description");
      const overwrite = hasFlag("--overwrite", "--overwrite");
      let content: string | undefined;
      if (localFile) {
        content = await fs.readFile(path.resolve(localFile), "utf8");
      }
      const res = await installAgentSkill({
        name: targetName,
        ...(description ? { description } : {}),
        ...(content !== undefined ? { content } : {}),
        ...(sourceUrl ? { sourceUrl } : {}),
        overwrite,
      });
      if (!res.allowed) {
        console.error(`[myshell-agent] Failed to install skill: ${res.reason}`);
        process.exit(1);
      }
      console.log(res.output ?? "{}");
      return;
    }
    if (sub === "uninstall" || sub === "remove") {
      const res = await uninstallAgentSkill({ name: targetName });
      if (!res.allowed) {
        console.error(`[myshell-agent] Failed to uninstall skill: ${res.reason}`);
        process.exit(1);
      }
      console.log(res.output ?? "{}");
      return;
    }
    console.error(`[myshell-agent] Unknown skills subcommand: ${sub}`);
    process.exit(1);
  }

  if (hasFlag("--reset", "--reset")) {
    try {
      await fs.unlink(credFile);
      console.log(`[myshell-agent] Cleared saved credentials from ${credFile}. Ready for new enrollment.`);
    } catch {
      console.log("[myshell-agent] No credentials found to clear.");
    }
    return;
  }

  let creds: SavedCredentials | null = null;
  try {
    creds = JSON.parse(await fs.readFile(credFile, "utf8")) as SavedCredentials;
  } catch {
    creds = null;
  }

  if (hasFlag("--replace-token", "--replace-token")) {
    if (!creds) {
      console.error("[myshell-agent] No existing enrollment found. Enroll this device first.");
      process.exit(1);
    }
    const token = (await readSecret("Paste the new MyShell agent credential (input hidden): ")).trim();
    if (!/^msh_dev_[A-Za-z0-9_-]{32,}$/.test(token)) {
      throw new Error("invalid-agent-credential-format");
    }
    const nextCredentials = { ...creds, agentToken: token };
    const temporaryFile = `${credFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
    let temporaryHandle: Awaited<ReturnType<typeof fs.open>> | undefined;
    try {
      temporaryHandle = await fs.open(temporaryFile, "wx", 0o600);
      await temporaryHandle.writeFile(JSON.stringify(nextCredentials, null, 2), "utf8");
      await temporaryHandle.sync();
      await temporaryHandle.close();
      temporaryHandle = undefined;
      await fs.rename(temporaryFile, credFile);
      await fs.chmod(credFile, 0o600);
    } finally {
      await temporaryHandle?.close().catch(() => undefined);
      await fs.unlink(temporaryFile).catch(() => undefined);
    }
    console.log("[myshell-agent] Updated credential securely in " + credFile + ".");
    const svc = await getAgentServiceStatus();
    if (svc.status === "running" || svc.status === "installed") {
      const restarted = await controlAgentService("restart");
      console.log(`[myshell-agent] ${restarted.message}`);
    } else {
      console.log("[myshell-agent] Start or restart the agent service to reconnect.");
    }
    return;
  }

  const policyUpdate = await applyCliPolicyOverrides(configDir);
  if (policyUpdate.updated) {
    console.log(
      `[myshell-agent] Updated local policy: mode=${policyUpdate.policy.mode}, shellEnabled=${String(policyUpdate.policy.shellEnabled)}, allowedPaths=${policyUpdate.policy.allowedPaths.join(", ")}`,
    );
    if (hasFlag("--apply-policy", "--apply-policy") && !hasFlag("--status", "--status")) {
      return;
    }
  }

  if (hasFlag("--status", "--status")) {
    const policy = policyUpdate.policy;
    const svc = await getAgentServiceStatus();
    if (!creds) {
      console.log("[myshell-agent] Status: Unpaired. Run with --code <CODE> to enroll this device.");
    } else {
      console.log(`[myshell-agent] Status: Enrolled`);
      console.log(`[myshell-agent] Device ID: ${creds.deviceId}`);
      console.log(`[myshell-agent] Server: ${creds.serverUrl}`);
    }
    console.log(`[myshell-agent] Platform: ${detectPlatform()}`);
    console.log(`[myshell-agent] Config dir: ${configDir}`);
    console.log(
      `[myshell-agent] Local policy: mode=${policy.mode}, shellEnabled=${String(policy.shellEnabled)}, allowedPaths=${policy.allowedPaths.join(", ")}, blockedCommands=${policy.blockedCommands.join(",")}`,
    );
    console.log(`[myshell-agent] Background service (${svc.manager}): ${svc.status} — ${svc.message}`);
    return;
  }

  const rawServiceScope = getArg("--service-scope", "--service-scope")?.toLowerCase();
  const installSystemFlag = hasFlag("--install-system-service", "--install-system-service");
  const explicitServiceScope =
    installSystemFlag || rawServiceScope === "system"
      ? ("system" as const)
      : rawServiceScope === "user"
        ? ("user" as const)
        : undefined;
  const serviceUserArg = getArg("--service-user", "--service-user");

  if (hasFlag("--service-status", "--service-status")) {
    const svc = await getAgentServiceStatus(undefined, explicitServiceScope);
    console.log(`[myshell-agent] Service (${svc.manager}): ${svc.status}`);
    console.log(`[myshell-agent] ${svc.message}`);
    return;
  }

  if (hasFlag("--uninstall-service", "--uninstall-service")) {
    const svc = await uninstallAgentService(undefined, explicitServiceScope);
    console.log(`[myshell-agent] ${svc.message}`);
    if (!svc.ok) process.exit(1);
    return;
  }

  if (hasFlag("--start-service", "--start-service")) {
    const svc = await controlAgentService("start", undefined, explicitServiceScope);
    console.log(`[myshell-agent] ${svc.message}`);
    if (!svc.ok) process.exit(1);
    return;
  }

  if (hasFlag("--stop-service", "--stop-service")) {
    const svc = await controlAgentService("stop", undefined, explicitServiceScope);
    console.log(`[myshell-agent] ${svc.message}`);
    if (!svc.ok) process.exit(1);
    return;
  }

  if (hasFlag("--restart-service", "--restart-service")) {
    const svc = await controlAgentService("restart", undefined, explicitServiceScope);
    console.log(`[myshell-agent] ${svc.message}`);
    if (!svc.ok) process.exit(1);
    return;
  }

  const argCode = getArg("-c", "--code") ?? process.env.MYSHELL_CODE;
  const argServer = getArg("-s", "--server");
  const argName = getArg("-n", "--name") ?? process.env.MYSHELL_NAME;

  if (argCode) {
    const rawServer = argServer ?? creds?.serverUrl ?? process.env.MYSHELL_SERVER ?? "http://127.0.0.1:3000";
    const serverUrl = normalizeServerUrl(rawServer);
    const normalizedCode = normalizePairingCode(argCode);
    const deviceName = argName?.trim() || os.hostname();
    const platform = detectPlatform();

    console.log(`[myshell-agent] Enrolling device "${deviceName}" (${platform}) with code ${normalizedCode}...`);
    console.log(`[myshell-agent] Contacting server: ${serverUrl}`);

    const res = await fetch(`${serverUrl}/v1/agents/enroll`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: normalizedCode,
        name: deviceName,
        hostname: os.hostname(),
        platform,
      }),
    });

    const data = (await res.json().catch(() => null)) as {
      device?: { id: string; name: string };
      agentToken?: string;
      error?: string;
      message?: string;
    } | null;

    if (!res.ok || !data?.device || !data.agentToken) {
      const err = data?.error || data?.message || res.statusText;
      console.error(`[myshell-agent] Enrollment failed: ${err}`);
      process.exit(1);
    }

    creds = {
      serverUrl,
      deviceId: data.device.id,
      agentToken: data.agentToken,
    };

    await fs.mkdir(configDir, { recursive: true });
    await fs.writeFile(credFile, JSON.stringify(creds, null, 2), { mode: 0o600 });
    await ensureLocalPolicyFile(configDir);

    console.log(`[myshell-agent] Enrollment successful!`);
    console.log(`[myshell-agent] Assigned Device ID: ${creds.deviceId}`);
    console.log(`[myshell-agent] Credentials saved to ${credFile} (chmod 0600)`);
    console.log(`[myshell-agent] Local policy ceiling: ${path.join(configDir, "policy.json")}`);
  }

  if (!creds) {
    console.error("[myshell-agent] Error: No pairing code or existing credentials found.");
    console.error("Run: node ~/.myshell/agent.mjs --server <URL> --code <MSH-XXXX-YYYY> [--install-service]");
    console.error("Or run with --help for full options.");
    process.exit(1);
  }

  await ensureLocalPolicyFile(configDir);

  if (hasFlag("--install-service", "--install-service") || installSystemFlag) {
    const scriptPath = process.argv[1] ? path.resolve(process.argv[1]) : path.join(configDir, "agent.mjs");
    const svc = await installAgentService({
      nodePath: process.execPath,
      agentScriptPath: scriptPath,
      configDir,
      scope: explicitServiceScope ?? "user",
      ...(serviceUserArg ? { serviceUser: serviceUserArg } : {}),
    });
    console.log(`[myshell-agent] ${svc.message}`);
    if (!svc.ok) process.exit(1);
    return;
  }

  const consumedApprovalNonces = new Set<string>();
  const connect = (credsRef: SavedCredentials) => {
    const wsBase = credsRef.serverUrl.replace(/^http/i, "ws");
    const wsUrl = `${wsBase}/ws/agent`;

    console.log(`[myshell-agent] Connecting outbound tunnel to ${wsUrl}...`);
    const ws = new WebSocket(wsUrl, {
      headers: {
        Authorization: `Bearer ${credsRef.agentToken}`,
        "X-MyShell-Device-Id": credsRef.deviceId,
      },
    });

    let heartbeatTimer: NodeJS.Timeout | undefined;

    ws.on("open", () => {
      console.log(`[myshell-agent] Outbound tunnel established successfully.`);
      console.log(`[myshell-agent] Device ID: ${credsRef.deviceId} is now ONLINE.`);
      console.log(`[myshell-agent] Heartbeat active (every 20s). Ready for secure operations.`);

      const pushHeartbeat = () => {
        if (ws.readyState !== WebSocket.OPEN) return;
        void collectHostMetrics()
          .then((metrics) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: "heartbeat", deviceId: credsRef.deviceId, metrics }));
            }
          })
          .catch(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: "heartbeat", deviceId: credsRef.deviceId }));
            }
          });
      };

      // Send initial heartbeat immediately
      pushHeartbeat();

      heartbeatTimer = setInterval(pushHeartbeat, 20_000);
    });

    ws.on("message", async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          envelope?: unknown;
        };
        if (msg.type !== "execute" || !isValidExecuteEnvelope(msg.envelope, credsRef.deviceId)) return;

        console.log(`[myshell-agent] Received task: ${msg.envelope.payload.toolName} (risk: ${msg.envelope.payload.risk})`);

        const effectivePolicy = await loadEffectiveLocalPolicy(configDir, msg.envelope.payload.policy);
        let verifiedApproval = false;
        if (msg.envelope.payload.approvalToken) {
          const pluginAction = msg.envelope.payload.toolName.startsWith("plugin.")
            ? msg.envelope.payload.toolName.slice("plugin.".length)
            : undefined;
          const check = verifyApprovalToken(
            hashAgentTokenForApproval(credsRef.agentToken),
            msg.envelope.payload.approvalToken,
            {
              deviceId: credsRef.deviceId,
              toolName: msg.envelope.payload.toolName,
              ...(msg.envelope.payload.pluginPayload?.pluginId !== undefined
                ? { pluginId: msg.envelope.payload.pluginPayload.pluginId }
                : {}),
              ...(pluginAction !== undefined ? { pluginAction } : {}),
              ...(msg.envelope.payload.pluginPayload?.toolName !== undefined
                ? { pluginToolName: msg.envelope.payload.pluginPayload.toolName }
                : {}),
            },
            consumedApprovalNonces,
          );
          verifiedApproval = check.valid;
        }
        const result = await executeLocalOsOperation({
          ...msg.envelope.payload,
          policy: effectivePolicy,
          approvalGranted: verifiedApproval,
        });

        console.log(`[myshell-agent] Task completed: allowed=${result.allowed}, reason=${result.reason}`);

        ws.send(
          JSON.stringify({
            type: "result",
            payload: {
              requestId: msg.envelope.requestId,
              allowed: result.allowed,
              reason: result.reason,
              output: result.output,
              imageBase64: result.imageBase64,
              imageMimeType: result.imageMimeType,
              redactedCount: result.redactedCount,
              truncated: result.truncated,
            },
          }),
        );
      } catch (err) {
        console.error("[myshell-agent] Error processing task message:", err);
      }
    });

    ws.on("close", (code) => {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      console.warn(`[myshell-agent] Outbound tunnel closed (code: ${code}). Reconnecting in 5s...`);
      setTimeout(() => connect(credsRef), 5_000);
    });

    ws.on("error", (err) => {
      console.error("[myshell-agent] Tunnel connection error:", err.message);
    });
  };

  connect(creds);
}

main().catch((err) => {
  console.error("[myshell-agent] Fatal agent error:", err);
  process.exit(1);
});
