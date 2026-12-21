import crypto from "node:crypto";
import type {
  CorrelationEnvelope,
  DevicePluginRuntimePayload,
  DevicePolicyConfig,
  LifecycleState,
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
  pluginPayload?: DevicePluginRuntimePayload;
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
}

/**
 * Tracks correlated envelopes, enforces expiry, prevents replay after uncertain execution,
 * and manages live outbound WebSocket device connections.
 */
export class RelayCoordinator {
  private readonly seenRequests = new Set<string>();
  private readonly sockets = new Map<string, ConnectedSocketEntry>();
  private readonly pending = new Map<string, PendingDispatch>();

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
    });
  }

  touchAgentHeartbeat(deviceId: string): void {
    const entry = this.sockets.get(deviceId);
    if (entry) {
      entry.lastHeartbeatAt = new Date().toISOString();
    }
  }

  unregisterAgentSocket(deviceId: string, socket?: WebSocket): void {
    const existing = this.sockets.get(deviceId);
    if (!existing) return;
    if (socket && existing.socket !== socket) return;
    this.sockets.delete(deviceId);
  }

  disconnectAgent(deviceId: string, reason = "device-revoked"): boolean {
    const entry = this.sockets.get(deviceId);
    if (!entry) return false;
    this.sockets.delete(deviceId);
    for (const [requestId, waiter] of this.pending) {
      // Cancel only requests owned by the disconnected device.
      if (waiter.deviceId === deviceId) {
        clearTimeout(waiter.timer);
        this.pending.delete(requestId);
        waiter.reject(new Error(reason));
      }
    }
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

  handleAgentResponse(payload: LiveAgentResponsePayload): void {
    const waiter = this.pending.get(payload.requestId);
    if (!waiter) return;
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