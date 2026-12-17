#!/usr/bin/env node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import type { CorrelationEnvelope, DevicePolicyConfig, Platform } from "@myshell/contracts";
import WebSocket from "ws";
import { executeLocalOsOperation, type LocalAgentExecutionInput } from "./runtime.js";
import { mergeDevicePolicies } from "@myshell/security";

interface SavedCredentials {
  serverUrl: string;
  deviceId: string;
  agentToken: string;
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

async function ensureLocalPolicyFile(configDir: string): Promise<DevicePolicyConfig> {
  const policyPath = path.join(configDir, "policy.json");
  try {
    const raw = await fs.readFile(policyPath, "utf8");
    return JSON.parse(raw) as DevicePolicyConfig;
  } catch {
    try {
      await fs.mkdir(configDir, { recursive: true });
      await fs.writeFile(policyPath, JSON.stringify(DEFAULT_POLICY, null, 2), "utf8");
    } catch {
      // Ignore write error on read-only environments
    }
    return DEFAULT_POLICY;
  }
}

async function loadEffectiveLocalPolicy(configDir: string, cloudPolicy: DevicePolicyConfig): Promise<DevicePolicyConfig> {
  const local = await ensureLocalPolicyFile(configDir);
  return mergeDevicePolicies(local, cloudPolicy);
}

function printHelp(): void {
  console.log(`
MyShell Connector Agent (Node.js / Multi-Platform)
Connects client devices to the MyShell platform via an outbound TLS WebSocket tunnel.

Usage:
  npx @myshell/agent --code <PAIRING_CODE> [options]
  tsx apps/agent/src/cli.ts --code <PAIRING_CODE> [options]

Options:
  -c, --code <CODE>      Pairing code generated from the MyShell dashboard (e.g. MSH-6667-MJ3QZ8Z2BQ)
  -s, --server <URL>     MyShell platform server URL (defaults to current origin or http://127.0.0.1:3000)
  -n, --name <NAME>      Custom friendly display name for this device (defaults to system hostname)
  --status               Show existing enrollment credentials and connection details
  --replace-token        Securely prompt for a rotated token and save it locally
  --reset                Remove saved credentials from ~/.myshell/agent.json to allow re-pairing
  -h, --help             Show this help message

Security Guarantee:
  - Outbound-only TLS connection (no listening ports opened on your client device)
  - Local device-side policy ceiling enforced from ~/.myshell/policy.json
  - Sensitive tokens and environment credentials automatically redacted before relay
`);
}

async function main(): Promise<void> {
  const configDir = path.join(os.homedir(), ".myshell");
  const credFile = path.join(configDir, "agent.json");

  if (hasFlag("-h", "--help")) {
    printHelp();
    return;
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
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const token = (await prompt.question("Paste the new MyShell agent credential: ")).trim();
      if (!/^msh_dev_[A-Za-z0-9_-]{32,}$/.test(token)) {
        throw new Error("invalid-agent-credential-format");
      }
      const nextCredentials = { ...creds, agentToken: token };
      const temporaryFile = credFile + ".tmp";
      await fs.writeFile(temporaryFile, JSON.stringify(nextCredentials, null, 2), { mode: 0o600 });
      await fs.chmod(temporaryFile, 0o600);
      await fs.rename(temporaryFile, credFile);
      await fs.chmod(credFile, 0o600);
      console.log("[myshell-agent] Updated credential securely in " + credFile + ". Restart the agent service to reconnect.");
    } finally {
      prompt.close();
    }
    return;
  }

  if (hasFlag("--status", "--status")) {
    if (!creds) {
      console.log("[myshell-agent] Status: Unpaired. Run with --code <CODE> to enroll this device.");
    } else {
      console.log(`[myshell-agent] Device ID: ${creds.deviceId}`);
      console.log(`[myshell-agent] Server: ${creds.serverUrl}`);
      console.log(`[myshell-agent] Platform: ${detectPlatform()}`);
      console.log(`[myshell-agent] Config dir: ${configDir}`);
    }
    return;
  }

  const argCode = getArg("-c", "--code");
  const argServer = getArg("-s", "--server");
  const argName = getArg("-n", "--name");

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
    console.error("Run: npx tsx apps/agent/src/cli.ts --server <URL> --code <MSH-XXXX-YYYY>");
    console.error("Or run with --help for full options.");
    process.exit(1);
  }

  await ensureLocalPolicyFile(configDir);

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

      // Send initial heartbeat immediately
      ws.send(JSON.stringify({ type: "heartbeat", deviceId: credsRef.deviceId }));

      heartbeatTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "heartbeat", deviceId: credsRef.deviceId }));
        }
      }, 20_000);
    });

    ws.on("message", async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          envelope?: CorrelationEnvelope<LocalAgentExecutionInput>;
        };
        if (msg.type !== "execute" || !msg.envelope) return;

        console.log(`[myshell-agent] Received task: ${msg.envelope.payload.toolName} (risk: ${msg.envelope.payload.risk})`);

        const effectivePolicy = await loadEffectiveLocalPolicy(configDir, msg.envelope.payload.policy);
        const result = await executeLocalOsOperation({
          ...msg.envelope.payload,
          policy: effectivePolicy,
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
