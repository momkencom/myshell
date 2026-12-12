import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CorrelationEnvelope, DevicePolicyConfig, Platform } from "@myshell/contracts";
import WebSocket from "ws";
import { executeLocalOsOperation, type LocalAgentExecutionInput } from "./runtime.js";

interface SavedCredentials {
  serverUrl: string;
  deviceId: string;
  agentToken: string;
}

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 ? process.argv[idx + 1] : undefined;
}

function detectPlatform(): Platform {
  if (process.platform === "win32") return "windows";
  if (process.platform === "darwin") return "darwin";
  return "linux";
}

async function loadLocalPolicy(cloudPolicy: DevicePolicyConfig): Promise<DevicePolicyConfig> {
  const policyPath = path.join(os.homedir(), ".myshell", "policy.json");
  try {
    const raw = await fs.readFile(policyPath, "utf8");
    const local = JSON.parse(raw) as Partial<DevicePolicyConfig>;
    return {
      mode: local.mode ?? cloudPolicy.mode,
      shellEnabled:
        (local.mode ?? cloudPolicy.mode) === "read-only"
          ? false
          : (local.shellEnabled ?? cloudPolicy.shellEnabled),
      allowedPaths: Array.isArray(local.allowedPaths)
        ? local.allowedPaths
        : cloudPolicy.allowedPaths,
      blockedCommands: Array.isArray(local.blockedCommands)
        ? local.blockedCommands
        : cloudPolicy.blockedCommands,
      requireApprovalFor: Array.isArray(local.requireApprovalFor)
        ? local.requireApprovalFor
        : cloudPolicy.requireApprovalFor,
    };
  } catch {
    return cloudPolicy;
  }
}

async function main(): Promise<void> {
  const configDir = path.join(os.homedir(), ".myshell");
  const credFile = path.join(configDir, "agent.json");

  const argServer = getArg("--server");
  const argCode = getArg("--code");
  const argName = getArg("--name");

  let creds: SavedCredentials | null = null;
  try {
    creds = JSON.parse(await fs.readFile(credFile, "utf8")) as SavedCredentials;
  } catch {
    creds = null;
  }

  if (argCode) {
    const serverUrl = (argServer ?? creds?.serverUrl ?? "http://127.0.0.1:3000").replace(/\/+$/, "");
    const res = await fetch(`${serverUrl}/v1/agents/enroll`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: argCode,
        name: argName ?? os.hostname(),
        hostname: os.hostname(),
        platform: detectPlatform(),
      }),
    });
    const data = (await res.json()) as {
      device?: { id: string };
      agentToken?: string;
      error?: string;
    };
    if (!res.ok || !data.device || !data.agentToken) {
      throw new Error(`Enrollment failed: ${data.error ?? res.statusText}`);
    }
    creds = {
      serverUrl,
      deviceId: data.device.id,
      agentToken: data.agentToken,
    };
    await fs.mkdir(configDir, { recursive: true });
    await fs.writeFile(credFile, JSON.stringify(creds, null, 2), { mode: 0o600 });
    console.log(`Enrolled device ${creds.deviceId} against ${creds.serverUrl}`);
  }

  if (!creds) {
    console.error("Usage: myshell-agent --server <url> --code <MSH-XXXX-YYYY>");
    process.exit(1);
  }

  const connect = (credsRef: SavedCredentials) => {
    const wsUrl = credsRef.serverUrl.replace(/^http/i, "ws") + "/ws/agent";
    const ws = new WebSocket(wsUrl, {
      headers: {
        Authorization: `Bearer ${credsRef.agentToken}`,
        "X-MyShell-Device-Id": credsRef.deviceId,
      },
    });

    let heartbeatTimer: NodeJS.Timeout | undefined;

    ws.on("open", () => {
      console.log(`Connected outbound tunnel to ${wsUrl} as ${credsRef.deviceId}`);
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

        const effectivePolicy = await loadLocalPolicy(msg.envelope.payload.policy);
        const result = await executeLocalOsOperation({
          ...msg.envelope.payload,
          policy: effectivePolicy,
        });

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
        console.error("Agent execution message error:", err);
      }
    });

    ws.on("close", (code) => {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      console.warn(`Agent tunnel closed (code=${code}); reconnecting in 5s...`);
      setTimeout(() => connect(credsRef), 5_000);
    });

    ws.on("error", (err) => {
      console.error("Agent WebSocket error:", err.message);
    });
  };

  connect(creds);
}

main().catch((err) => {
  console.error("MyShell agent fatal error:", err);
  process.exit(1);
});
