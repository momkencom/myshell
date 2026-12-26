import WebSocket from "ws";
import type { AgentCredentialStore } from "./credentials.js";
import type { DevicePluginRuntimePayload, DevicePolicyConfig, OperationRisk } from "@myshell/contracts";
import { hashAgentTokenForApproval, verifyApprovalToken } from "@myshell/security";
import { executeLocalOsOperation, type LocalAgentExecutionInput, type LocalAgentExecutionOutput } from "./runtime.js";
import { collectHostMetrics } from "./metrics.js";
import { AgentTunnelManager, type TunnelStreamInboundFrame } from "./tunnel.js";

export interface AgentWireCommand {
  toolName: string;
  toolGroup: string;
  risk: OperationRisk;
  policy: DevicePolicyConfig;
  command?: string;
  path?: string;
  destination?: string;
  oldText?: string;
  newText?: string;
  query?: string;
  url?: string;
  selector?: string;
  text?: string;
  sessionId?: string;
  fullPage?: boolean;
  content?: string;
  pluginPayload?: DevicePluginRuntimePayload;
  approvalGranted?: boolean;
  approvalToken?: string;
  source?: "mcp" | "console" | "internal";
}

interface ExecuteEnvelope {
  requestId: string;
  deviceId: string;
  expiresAt: string;
  payload: AgentWireCommand;
}

const ALLOWED_AGENT_TOOLS = new Set([
  "browser.navigate",
  "browser.extract",
  "browser.screenshot",
  "browser.click",
  "browser.type",
  "metrics.snapshot",
  "proxy.probe",
  "proxy.http_request",
  "backup.create",
  "backup.verify",
  "backup.prune",
  "tunnel.open",
  "tunnel.close",
  "tunnel.probe",
  "command.exec",
  "files.list",
  "files.read",
  "files.search",
  "files.write",
  "files.edit",
  "files.mkdir",
  "files.rename",
  "files.delete",
  "system.updates",
  "plugin.install",
  "plugin.start",
  "plugin.stop",
  "plugin.restart",
  "plugin.health",
  "plugin.check-prereqs",
  "plugin.discover-local",
  "plugin.discover",
  "plugin.invoke",
  "plugin.logs",
  "plugin.uninstall",
  "agent.version",
]);

function boundedString(value: unknown, maxLength: number, required = false): value is string | undefined {
  if (value === undefined) return !required;
  return typeof value === "string" && value.length <= maxLength && (!required || value.length > 0);
}

/** Validate the untrusted relay envelope before it reaches the local OS runtime. */
export function isValidExecuteEnvelope(
  value: unknown,
  expectedDeviceId: string,
  now = Date.now(),
): value is ExecuteEnvelope {
  if (typeof value !== "object" || value === null) return false;
  const envelope = value as Partial<ExecuteEnvelope>;
  if (
    typeof envelope.requestId !== "string" ||
    !/^req_[0-9a-f-]{36}$/i.test(envelope.requestId) ||
    envelope.deviceId !== expectedDeviceId ||
    typeof envelope.expiresAt !== "string" ||
    typeof envelope.payload !== "object" ||
    envelope.payload === null
  ) return false;

  const expiry = Date.parse(envelope.expiresAt);
  if (!Number.isFinite(expiry) || expiry <= now || expiry > now + 5 * 60_000) return false;

  const payload = envelope.payload as Partial<AgentWireCommand>;
  const contentCap = payload.toolName === "backup.create" ? 4_194_304 : payload.toolName === "files.write" ? 524_288 : 262_144;
  if (
    typeof payload.toolName !== "string" ||
    !ALLOWED_AGENT_TOOLS.has(payload.toolName) ||
    !boundedString(payload.toolGroup, 64, true) ||
    !["read", "write", "destructive", "privileged"].includes(payload.risk as string) ||
    typeof payload.policy !== "object" ||
    payload.policy === null ||
    !boundedString(payload.command, 2_048) ||
    !boundedString(payload.path, 512) ||
    !boundedString(payload.destination, 512) ||
    !boundedString(payload.oldText, 262_144) ||
    !boundedString(payload.newText, 262_144) ||
    !boundedString(payload.query, 256) ||
    !boundedString(payload.url, 2_048) ||
    !boundedString(payload.selector, 2_048) ||
    !boundedString(payload.text, 16_384) ||
    !boundedString(payload.sessionId, 128) ||
    (payload.fullPage !== undefined && typeof payload.fullPage !== "boolean") ||
    !boundedString(payload.content, contentCap) ||
    (payload.pluginPayload !== undefined &&
      (typeof payload.pluginPayload !== "object" || payload.pluginPayload === null)) ||
    !boundedString(payload.approvalToken, 1_024) ||
    (payload.source !== undefined && !["mcp", "console", "internal"].includes(payload.source))
  ) return false;

  return true;
}

export interface AgentClientOptions {
  url: string;
  deviceId: string;
  /** Read the credential from an OS secret store or another secure provider. */
  /** Existing secure provider hook; prefer credentialStore for OS-backed storage. */
  getToken?: () => Promise<string>;
  credentialStore?: AgentCredentialStore;
  getPolicy: () => Promise<DevicePolicyConfig>;
  heartbeatIntervalMs?: number;
  connectTimeoutMs?: number;
  reconnectMinDelayMs?: number;
  reconnectMaxDelayMs?: number;
  maxConcurrentExecutions?: number;
  random?: () => number;
  agentVersion?: string;
  onState?: (state: "connecting" | "connected" | "disconnected" | "stopped") => void;
}

const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;
const DEFAULT_RECONNECT_MIN_MS = 1_000;
const DEFAULT_RECONNECT_MAX_MS = 30_000;

function validateUrl(raw: string): URL {
  const url = new URL(raw);
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "wss:" && !(local && url.protocol === "ws:")) {
    throw new Error("agent-transport-requires-wss");
  }
  return url;
}

/** Outbound-only Agent transport with bounded exponential backoff and jitter. */
export class AgentWebSocketClient {
  private socket: WebSocket | undefined;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private heartbeatTimer: NodeJS.Timeout | undefined;
  private connectTimer: NodeJS.Timeout | undefined;
  private stopped = true;
  private connecting = false;
  private connectionGeneration = 0;
  private reconnectAttempt = 0;
  private activeExecutions = 0;
  private readonly consumedApprovalNonces = new Set<string>();
  private readonly tunnelManager = new AgentTunnelManager();

  constructor(private readonly options: AgentClientOptions) {
    validateUrl(options.url);
    if (!options.getToken && !options.credentialStore) {
      throw new Error("agent-credential-provider-required");
    }
  }

  private readCredential(): Promise<string | undefined> {
    if (this.options.credentialStore) {
      return this.options.credentialStore.getToken(this.options.deviceId);
    }
    return this.options.getToken!();
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    void this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.connectionGeneration += 1;
    this.clearTimers();
    this.tunnelManager.closeAll();
    const socket = this.socket;
    this.socket = undefined;
    this.connecting = false;
    if (socket && socket.readyState < WebSocket.CLOSING) {
      socket.close(1000, "agent-shutdown");
    }
    this.options.onState?.("stopped");
  }

  private clearTimers(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.reconnectTimer = undefined;
    this.heartbeatTimer = undefined;
    this.connectTimer = undefined;
  }

  private async connect(): Promise<void> {
    if (this.stopped || this.connecting) return;
    const generation = this.connectionGeneration;
    this.connecting = true;
    this.options.onState?.("connecting");

    try {
      const token = await this.readCredential();
      if (this.stopped || generation !== this.connectionGeneration) return;
      if (!token || !token.startsWith("msh_dev_")) {
        throw new Error("agent-credential-unavailable");
      }

      const socket = new WebSocket(this.options.url, {
        headers: {
          Authorization: `Bearer ${token}`,
          "X-MyShell-Device-Id": this.options.deviceId,
          "X-MyShell-Agent-Version": this.options.agentVersion ?? "0.5.1",
        },
        maxPayload: 8_388_608,
        perMessageDeflate: false,
      });
      this.socket = socket;
      this.connectTimer = setTimeout(() => {
        if (socket.readyState === WebSocket.CONNECTING) socket.terminate();
      }, this.options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS);
      this.connectTimer.unref();

      socket.once("open", () => {
        if (this.socket !== socket || this.stopped) {
          socket.close(1000, "stale-agent-connection");
          return;
        }
        this.connecting = false;
        this.clearConnectTimer();
        this.reconnectAttempt = 0;
        this.options.onState?.("connected");
        this.sendHeartbeat(socket);
        this.heartbeatTimer = setInterval(
          () => this.sendHeartbeat(socket),
          this.options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS,
        );
        this.heartbeatTimer.unref();
      });

      socket.on("message", (data) => {
        void this.handleMessage(socket, data.toString());
      });

      socket.once("close", () => this.handleDisconnect(socket));
      socket.once("error", () => {
        // The close event owns reconnect scheduling.
      });
    } catch {
      if (this.stopped || generation !== this.connectionGeneration) return;
      this.connecting = false;
      this.scheduleReconnect();
    }
  }

  private clearConnectTimer(): void {
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.connectTimer = undefined;
  }

  private sendHeartbeat(socket: WebSocket): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    const agentVersion = this.options.agentVersion ?? "0.5.1";
    void collectHostMetrics()
      .then((metrics) => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: "heartbeat", metrics, agentVersion }), () => undefined);
        }
      })
      .catch(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: "heartbeat", agentVersion }), () => undefined);
        }
      });
  }

  private async handleMessage(socket: WebSocket, raw: string): Promise<void> {
    if (this.socket !== socket || this.stopped) return;
    let message: {
      type?: string;
      envelope?: ExecuteEnvelope;
      tunnelId?: string;
      streamId?: string;
      chunkBase64?: string;
      reason?: string;
    };
    try {
      message = JSON.parse(raw) as typeof message;
    } catch {
      return;
    }
    if (
      (message.type === "tunnel_stream_open" ||
        message.type === "tunnel_stream_data" ||
        message.type === "tunnel_stream_close") &&
      typeof message.tunnelId === "string" &&
      typeof message.streamId === "string"
    ) {
      this.tunnelManager.handleStreamFrame(message as TunnelStreamInboundFrame, (outbound) => {
        if (this.socket === socket && socket.readyState === WebSocket.OPEN && !this.stopped) {
          socket.send(JSON.stringify(outbound), () => undefined);
        }
      });
      return;
    }
    if (message.type !== "execute" || !isValidExecuteEnvelope(message.envelope, this.options.deviceId)) {
      return;
    }

    const { requestId, payload } = message.envelope;

    const maxConcurrent = this.options.maxConcurrentExecutions ?? 4;
    if (this.activeExecutions >= maxConcurrent) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({
          type: "result",
          payload: {
            requestId,
            allowed: false,
            reason: "agent-busy",
            redactedCount: 0,
            truncated: false,
          },
        }), () => undefined);
      }
      return;
    }

    this.activeExecutions += 1;
    let response: LocalAgentExecutionOutput;
    try {
      const localPolicy = await this.options.getPolicy();
      const agentToken = await this.readCredential();
      let verifiedApproval = false;
      if (payload.approvalToken && agentToken) {
        const pluginAction = payload.toolName.startsWith("plugin.")
          ? payload.toolName.slice("plugin.".length)
          : undefined;
        const check = verifyApprovalToken(
          hashAgentTokenForApproval(agentToken),
          payload.approvalToken,
          {
            deviceId: this.options.deviceId,
            toolName: payload.toolName,
            ...(payload.pluginPayload?.pluginId !== undefined
              ? { pluginId: payload.pluginPayload.pluginId }
              : {}),
            ...(pluginAction !== undefined ? { pluginAction } : {}),
            ...(payload.pluginPayload?.toolName !== undefined
              ? { pluginToolName: payload.pluginPayload.toolName }
              : {}),
          },
          this.consumedApprovalNonces,
        );
        verifiedApproval = check.valid;
      }
      const input: LocalAgentExecutionInput = {
        ...payload,
        policy: localPolicy,
        tunnelManager: this.tunnelManager,
        sendTunnelFrame: (outbound) => {
          if (this.socket === socket && socket.readyState === WebSocket.OPEN && !this.stopped) {
            socket.send(JSON.stringify(outbound), () => undefined);
          }
        },
        ...(agentToken ? { agentFallbackKey: hashAgentTokenForApproval(agentToken) } : {}),
        // Never trust a bare boolean over the relay; require a valid HMAC-signed,
        // short-lived approval token bound to this device, tool, and plugin action.
        approvalGranted: verifiedApproval,
      };
      response = await executeLocalOsOperation(input);
    } catch {
      response = {
        allowed: false,
        reason: "agent-execution-failed",
        redactedCount: 0,
        truncated: false,
      };
    } finally {
      this.activeExecutions -= 1;
    }

    if (this.socket !== socket || socket.readyState !== WebSocket.OPEN || this.stopped) return;
    socket.send(JSON.stringify({
      type: "result",
      payload: {
        requestId,
        allowed: response.allowed,
        reason: response.reason,
        ...(response.output === undefined ? {} : { output: response.output }),
        ...(response.imageBase64 === undefined ? {} : { imageBase64: response.imageBase64 }),
        ...(response.imageMimeType === undefined ? {} : { imageMimeType: response.imageMimeType }),
        redactedCount: response.redactedCount,
        truncated: response.truncated,
      },
    }), () => undefined);
  }

  private handleDisconnect(socket: WebSocket): void {
    if (this.socket !== socket) return;
    this.socket = undefined;
    this.connecting = false;
    this.clearTimers();
    this.tunnelManager.closeAll();
    if (this.stopped) return;
    this.options.onState?.("disconnected");
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const min = this.options.reconnectMinDelayMs ?? DEFAULT_RECONNECT_MIN_MS;
    const max = this.options.reconnectMaxDelayMs ?? DEFAULT_RECONNECT_MAX_MS;
    const exponential = Math.min(max, min * 2 ** Math.min(this.reconnectAttempt, 16));
    const jitter = 0.5 + (this.options.random?.() ?? Math.random()) * 0.5;
    const delay = Math.min(max, Math.max(0, Math.floor(exponential * jitter)));
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.connect();
    }, delay);
    this.reconnectTimer.unref();
  }
}
