import crypto from "node:crypto";
import { performance } from "node:perf_hooks";
import type {
  CorrelationEnvelope,
  DevicePolicyConfig,
  LifecycleState,
  LocalMcpRuntimePayload,
  OperationRisk,
} from "@myshell/contracts";
import type WebSocket from "ws";

export const RELAY_TRANSPORT = "outbound-tls-websocket" as const;
export const RELAY_STATUS = "active-websocket-relay" as const;

export interface RelayDispatchResult<T> {
  requestId: string;
  lifecycleState: LifecycleState;
  result?: T;
  error?: string;
}

export interface LiveAgentCommandPayload {
  toolName: string;
  toolGroup: string;
  risk: OperationRisk;
  command?: string;
  path?: string;
  destination?: string;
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
  pluginPayload?: LocalMcpRuntimePayload;
  approvalGranted?: boolean;
  approvalToken?: string;
  source?: "mcp" | "console" | "internal";
  policy: DevicePolicyConfig;
}

export interface LiveAgentResponsePayload {
  requestId: string;
  allowed: boolean;
  reason: string;
  output?: string;
  imageBase64?: string;
  imageMimeType?: string;
  redactedCount: number;
  truncated?: boolean;
}

export interface AgentTunnelPingResult {
  ok: boolean;
  deviceId: string;
  liveTunnelConnected: boolean;
  latencyMs?: number;
  latencyHistory?: number[];
  connectedAt?: string;
  lastHeartbeatAt?: string;
  error?: "agent-websocket-not-connected" | "ping-timeout" | "ping-failed";
}

export interface TunnelStreamFrame {
  type:
    | "tunnel_stream_open"
    | "tunnel_stream_ready"
    | "tunnel_stream_data"
    | "tunnel_stream_close"
    | "tunnel_stream_error";
  tunnelId: string;
  streamId: string;
  chunkBase64?: string | undefined;
  reason?: string | undefined;
  error?: string | undefined;
}

export type TunnelStreamListener = (deviceId: string, frame: TunnelStreamFrame) => void;
export type DeviceDisconnectListener = (deviceId: string) => void;
export type DeviceConnectListener = (deviceId: string) => void;

interface PendingDispatch {
  deviceId: string;
  resolve: (res: LiveAgentResponsePayload) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface ConnectedSocketEntry {
  deviceId: string;
  userUid: string;
  socket: WebSocket;
  connectedAt: string;
  lastHeartbeatAt: string;
  lastLatencyMs?: number;
  latencySamples: number[];
}

const MAX_LATENCY_SAMPLES = 16;

/**
 * Tracks correlated envelopes, enforces expiry, prevents replay after uncertain execution,
 * and manages live outbound WebSocket device connections.
 */
export class RelayCoordinator {
  private readonly seenRequests = new Set<string>();
  private readonly sockets = new Map<string, ConnectedSocketEntry>();
  private readonly pending = new Map<string, PendingDispatch>();
  private readonly tunnelStreamListeners = new Map<string, TunnelStreamListener>();
  private readonly deviceDisconnectListeners = new Set<DeviceDisconnectListener>();
  private readonly deviceConnectListeners = new Set<DeviceConnectListener>();

  createEnvelope<T>(deviceId: string, payload: T, ttlMs = 30_000): CorrelationEnvelope<T> {
    return {
      requestId: `req_${crypto.randomUUID()}`,
      deviceId,
      expiresAt: new Date(Date.now() + ttlMs).toISOString(),
      payload,
    };
  }

  registerAgentSocket(deviceId: string, userUid: string, socket: WebSocket): void {
    const existing = this.sockets.get(deviceId);
    if (existing && existing.socket !== socket) {
      try {
        existing.socket.close(4001, "replaced-by-new-agent-connection");
      } catch {
        // Ignore close errors
      }
    }
    const now = new Date().toISOString();
    this.sockets.set(deviceId, {
      deviceId,
      userUid,
      socket,
      connectedAt: now,
      lastHeartbeatAt: now,
      latencySamples: [],
    });
    for (const listener of [...this.deviceConnectListeners]) {
      try { listener(deviceId); } catch { /* Isolate connect callback errors. */ }
    }
  }

  touchAgentHeartbeat(deviceId: string): void {
    const entry = this.sockets.get(deviceId);
    if (entry) {
      entry.lastHeartbeatAt = new Date().toISOString();
    }
  }

  registerTunnelStreamListener(tunnelId: string, listener: TunnelStreamListener): () => void {
    this.tunnelStreamListeners.set(tunnelId, listener);
    return () => {
      if (this.tunnelStreamListeners.get(tunnelId) === listener) {
        this.tunnelStreamListeners.delete(tunnelId);
      }
    };
  }

  onDeviceConnect(listener: DeviceConnectListener): () => void {
    this.deviceConnectListeners.add(listener);
    return () => { this.deviceConnectListeners.delete(listener); };
  }

  onDeviceDisconnect(listener: DeviceDisconnectListener): () => void {
    this.deviceDisconnectListeners.add(listener);
    return () => {
      this.deviceDisconnectListeners.delete(listener);
    };
  }

  private rejectPendingForDevice(deviceId: string, reason: string): void {
    for (const [requestId, waiter] of this.pending) {
      if (waiter.deviceId !== deviceId) continue;
      clearTimeout(waiter.timer);
      this.pending.delete(requestId);
      waiter.reject(new Error(reason));
    }
  }

  private notifyDeviceDisconnected(deviceId: string): void {
    for (const listener of [...this.deviceDisconnectListeners]) {
      try {
        listener(deviceId);
      } catch {
        // Isolate disconnect callback errors
      }
    }
  }

  sendTunnelStreamFrame(deviceId: string, frame: TunnelStreamFrame): boolean {
    const entry = this.sockets.get(deviceId);
    if (!entry || entry.socket.readyState !== 1) return false;
    try {
      entry.socket.send(JSON.stringify(frame), () => undefined);
      return true;
    } catch {
      return false;
    }
  }

  handleTunnelStreamMessage(deviceId: string, frame: TunnelStreamFrame): void {
    if (!frame || typeof frame.tunnelId !== "string" || typeof frame.streamId !== "string") return;
    const listener = this.tunnelStreamListeners.get(frame.tunnelId);
    if (!listener) return;
    listener(deviceId, frame);
  }

  unregisterAgentSocket(deviceId: string, socket?: WebSocket): void {
    const existing = this.sockets.get(deviceId);
    if (!existing) return;
    if (socket && existing.socket !== socket) return;
    this.sockets.delete(deviceId);
    this.rejectPendingForDevice(deviceId, "agent-websocket-disconnected");
    this.notifyDeviceDisconnected(deviceId);
  }

  disconnectAgent(deviceId: string, reason = "device-revoked"): boolean {
    const entry = this.sockets.get(deviceId);
    if (!entry) return false;
    this.sockets.delete(deviceId);
    this.rejectPendingForDevice(deviceId, reason);
    this.notifyDeviceDisconnected(deviceId);
    try {
      entry.socket.close(4003, reason.slice(0, 120));
    } catch {
      try { entry.socket.terminate(); } catch { /* Socket is already closed. */ }
    }
    return true;
  }

  hasLiveAgent(deviceId: string): boolean {
    const entry = this.sockets.get(deviceId);
    return Boolean(entry && entry.socket.readyState === 1);
  }

  listConnectedDeviceIds(): string[] {
    const ids: string[] = [];
    for (const [deviceId, entry] of this.sockets) {
      if (entry.socket.readyState === 1) {
        ids.push(deviceId);
      }
    }
    return ids;
  }

  getAgentLatency(deviceId: string): { lastLatencyMs?: number; samples: number[] } {
    const entry = this.sockets.get(deviceId);
    if (!entry || entry.socket.readyState !== 1) return { samples: [] };
    return {
      ...(entry.lastLatencyMs !== undefined ? { lastLatencyMs: entry.lastLatencyMs } : {}),
      samples: [...entry.latencySamples],
    };
  }

  getAllAgentLatencies(): Map<string, { lastLatencyMs?: number; samples: number[] }> {
    const map = new Map<string, { lastLatencyMs?: number; samples: number[] }>();
    for (const [deviceId, entry] of this.sockets) {
      if (entry.socket.readyState === 1) {
        map.set(deviceId, {
          ...(entry.lastLatencyMs !== undefined ? { lastLatencyMs: entry.lastLatencyMs } : {}),
          samples: [...entry.latencySamples],
        });
      }
    }
    return map;
  }

  /**
   * Sends an RFC 6455 WebSocket ping frame with a random nonce payload and measures
   * the matching pong round-trip latency in milliseconds.
   */
  async pingAgent(deviceId: string, timeoutMs = 5_000): Promise<AgentTunnelPingResult> {
    const entry = this.sockets.get(deviceId);
    if (!entry || entry.socket.readyState !== 1) {
      return {
        ok: false,
        deviceId,
        liveTunnelConnected: false,
        error: "agent-websocket-not-connected",
      };
    }

    const nonce = crypto.randomBytes(16);
    const startMs = performance.now();

    return new Promise<AgentTunnelPingResult>((resolve) => {
      let settled = false;

      const cleanup = () => {
        clearTimeout(timer);
        entry.socket.off("pong", onPong);
        entry.socket.off("close", onClose);
        entry.socket.off("error", onError);
      };

      const finish = (result: AgentTunnelPingResult) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      };

      const onPong = (data: Buffer) => {
        if (!Buffer.isBuffer(data) || !data.equals(nonce)) return;
        const latencyMs = Math.max(0, Math.round((performance.now() - startMs) * 10) / 10);
        entry.lastLatencyMs = latencyMs;
        entry.latencySamples.push(latencyMs);
        if (entry.latencySamples.length > MAX_LATENCY_SAMPLES) {
          entry.latencySamples.splice(0, entry.latencySamples.length - MAX_LATENCY_SAMPLES);
        }
        this.touchAgentHeartbeat(deviceId);
        finish({
          ok: true,
          deviceId,
          liveTunnelConnected: true,
          latencyMs,
          latencyHistory: [...entry.latencySamples],
          connectedAt: entry.connectedAt,
          lastHeartbeatAt: entry.lastHeartbeatAt,
        });
      };

      const onClose = () => {
        finish({
          ok: false,
          deviceId,
          liveTunnelConnected: false,
          error: "agent-websocket-not-connected",
        });
      };

      const onError = () => {
        finish({
          ok: false,
          deviceId,
          liveTunnelConnected: entry.socket.readyState === 1,
          error: "ping-failed",
        });
      };

      const timer = setTimeout(() => {
        finish({
          ok: false,
          deviceId,
          liveTunnelConnected: entry.socket.readyState === 1,
          error: "ping-timeout",
        });
      }, timeoutMs);

      entry.socket.on("pong", onPong);
      entry.socket.once("close", onClose);
      entry.socket.once("error", onError);

      try {
        entry.socket.ping(nonce, undefined, (err) => {
          if (err) {
            finish({
              ok: false,
              deviceId,
              liveTunnelConnected: entry.socket.readyState === 1,
              error: "ping-failed",
            });
          }
        });
      } catch {
        finish({
          ok: false,
          deviceId,
          liveTunnelConnected: entry.socket.readyState === 1,
          error: "ping-failed",
        });
      }
    });
  }

  handleAgentResponse(deviceId: string, payload: LiveAgentResponsePayload): void {
    const waiter = this.pending.get(payload.requestId);
    if (!waiter || waiter.deviceId !== deviceId) return;
    clearTimeout(waiter.timer);
    this.pending.delete(payload.requestId);
    waiter.resolve(payload);
  }

  async dispatchToLiveAgent(
    envelope: CorrelationEnvelope<LiveAgentCommandPayload>,
    timeoutMs = 20_000,
  ): Promise<RelayDispatchResult<LiveAgentResponsePayload>> {
    if (this.seenRequests.has(envelope.requestId)) {
      return {
        requestId: envelope.requestId,
        lifecycleState: "rejected",
        error: "replay-detected",
      };
    }
    this.seenRequests.add(envelope.requestId);

    if (Date.parse(envelope.expiresAt) < Date.now()) {
      return {
        requestId: envelope.requestId,
        lifecycleState: "timed-out",
        error: "envelope-expired",
      };
    }

    const entry = this.sockets.get(envelope.deviceId);
    if (!entry || entry.socket.readyState !== 1) {
      return {
        requestId: envelope.requestId,
        lifecycleState: "rejected",
        error: "agent-websocket-not-connected",
      };
    }

    try {
      const response = await new Promise<LiveAgentResponsePayload>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(envelope.requestId);
          reject(new Error("agent-execution-timeout"));
        }, timeoutMs);

        this.pending.set(envelope.requestId, { deviceId: envelope.deviceId, resolve, reject, timer });
        entry.socket.send(
          JSON.stringify({
            type: "execute",
            envelope,
          }),
          (sendErr) => {
            if (sendErr) {
              clearTimeout(timer);
              this.pending.delete(envelope.requestId);
              reject(sendErr);
            }
          },
        );
      });

      return {
        requestId: envelope.requestId,
        lifecycleState: response.allowed ? "completed" : "rejected",
        result: response,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "unknown-execution-error";
      return {
        requestId: envelope.requestId,
        lifecycleState: msg.includes("timeout") ? "timed-out" : "unknown",
        error: msg,
      };
    }
  }

  async dispatch<TPayload, TResult>(
    envelope: CorrelationEnvelope<TPayload>,
    executor: (env: CorrelationEnvelope<TPayload>) => Promise<TResult>,
  ): Promise<RelayDispatchResult<TResult>> {
    if (this.seenRequests.has(envelope.requestId)) {
      return {
        requestId: envelope.requestId,
        lifecycleState: "rejected",
        error: "replay-detected",
      };
    }
    this.seenRequests.add(envelope.requestId);

    if (Date.parse(envelope.expiresAt) < Date.now()) {
      return {
        requestId: envelope.requestId,
        lifecycleState: "timed-out",
        error: "envelope-expired",
      };
    }

    try {
      const result = await executor(envelope);
      return {
        requestId: envelope.requestId,
        lifecycleState: "completed",
        result,
      };
    } catch (err) {
      return {
        requestId: envelope.requestId,
        lifecycleState: "unknown",
        error: err instanceof Error ? err.message : "unknown-execution-error",
      };
    }
  }
}