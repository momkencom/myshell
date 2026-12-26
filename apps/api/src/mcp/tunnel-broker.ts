import crypto from "node:crypto";
import net from "node:net";
import { and, eq, lte } from "drizzle-orm";
import type { DeviceRecord } from "@myshell/contracts";
import { activeTunnels, db } from "@myshell/database";
import type { RelayCoordinator, TunnelStreamFrame } from "@myshell/relay";
import {
  validateLoopbackTunnelHost,
  validateTunnelPort,
  validateTunnelTtlMinutes,
} from "@myshell/security";

const MAX_BROKERS_PER_DEVICE = 16;
const MAX_STREAMS_PER_BROKER = 32;
const MAX_PENDING_BYTES_PER_STREAM = 512 * 1024;

interface ActiveStreamState {
  streamId: string;
  clientSocket: net.Socket;
  ready: boolean;
  pendingChunks: Buffer[];
  pendingBytes: number;
  closed: boolean;
}

interface LiveTunnelBroker {
  tunnelId: string;
  userUid: string;
  deviceId: string;
  localPort: number;
  remoteHost: "127.0.0.1";
  remotePort: number;
  expiresAtMs: number;
  server: net.Server;
  streams: Map<string, ActiveStreamState>;
  bytesForwarded: number;
  lastActivityAt: string;
  expiryTimer: NodeJS.Timeout;
  flushTimer: NodeJS.Timeout;
  unregisterStream: () => void;
  unregisterDisconnect: () => void;
  unregisterConnect: () => void;
  agentConnected: boolean;
  closing: boolean;
}

const liveBrokers = new Map<string, LiveTunnelBroker>();
const restoringBrokers = new Map<
  string,
  Promise<{ ok: true } | { ok: false; error: string }>
>();

function countBrokersForDevice(deviceId: string): number {
  let count = 0;
  for (const broker of liveBrokers.values()) {
    if (broker.deviceId === deviceId && !broker.closing) count += 1;
  }
  return count;
}

async function persistTunnelMetrics(broker: LiveTunnelBroker): Promise<void> {
  try {
    await db
      .update(activeTunnels)
      .set({
        bytesForwarded: broker.bytesForwarded,
        activeConnections: broker.streams.size,
        lastActivityAt: broker.lastActivityAt,
      })
      .where(and(eq(activeTunnels.userUid, broker.userUid), eq(activeTunnels.id, broker.tunnelId)));
  } catch {
    // Non-fatal telemetry update
  }
}

function closeStreamState(
  broker: LiveTunnelBroker,
  relay: RelayCoordinator,
  stream: ActiveStreamState,
  reason: string,
  notifyAgent: boolean,
): void {
  if (stream.closed) return;
  stream.closed = true;
  stream.pendingChunks = [];
  stream.pendingBytes = 0;
  broker.streams.delete(stream.streamId);
  try {
    stream.clientSocket.destroy();
  } catch {
    // Socket already closed
  }
  if (notifyAgent) {
    relay.sendTunnelStreamFrame(broker.deviceId, {
      type: "tunnel_stream_close",
      tunnelId: broker.tunnelId,
      streamId: stream.streamId,
      reason,
    });
  }
}

async function teardownBroker(
  broker: LiveTunnelBroker,
  relay: RelayCoordinator | undefined,
  nextStatus: "closed" | "expired" | "error",
  errorMessage?: string,
): Promise<void> {
  if (broker.closing) return;
  broker.closing = true;
  clearTimeout(broker.expiryTimer);
  clearInterval(broker.flushTimer);
  broker.unregisterStream();
  broker.unregisterDisconnect();
  broker.unregisterConnect();
  liveBrokers.delete(broker.tunnelId);

  for (const stream of [...broker.streams.values()]) {
    stream.closed = true;
    stream.pendingChunks = [];
    stream.pendingBytes = 0;
    try {
      stream.clientSocket.destroy();
    } catch {
      // Ignore cleanup error
    }
    if (relay) {
      relay.sendTunnelStreamFrame(broker.deviceId, {
        type: "tunnel_stream_close",
        tunnelId: broker.tunnelId,
        streamId: stream.streamId,
        reason: nextStatus,
      });
    }
  }
  broker.streams.clear();

  await new Promise<void>((resolve) => {
    try {
      broker.server.close(() => resolve());
    } catch {
      resolve();
    }
  });

  if (relay && relay.hasLiveAgent(broker.deviceId)) {
    const env = relay.createEnvelope(broker.deviceId, {
      toolName: "tunnel.close",
      toolGroup: "tunnels",
      risk: "write" as const,
      content: JSON.stringify({ tunnelId: broker.tunnelId }),
      approvalGranted: true,
      source: "internal" as const,
      policy: {
        mode: "restricted" as const,
        shellEnabled: false,
        allowedPaths: [],
        blockedCommands: [],
        requireApprovalFor: [],
      },
    });
    await relay.dispatchToLiveAgent(env, 5_000).catch(() => undefined);
  }

  try {
    const nowIso = new Date().toISOString();
    await db
      .update(activeTunnels)
      .set({
        status: nextStatus,
        closedAt: nowIso,
        bytesForwarded: broker.bytesForwarded,
        activeConnections: 0,
        lastActivityAt: broker.lastActivityAt,
        ...(errorMessage ? { errorMessage: errorMessage.slice(0, 240) } : {}),
      })
      .where(and(eq(activeTunnels.userUid, broker.userUid), eq(activeTunnels.id, broker.tunnelId)));
  } catch {
    // Ignore DB update error during teardown
  }
}

export async function openLocalTunnelBroker(params: {
  uid: string;
  actor: string;
  device: DeviceRecord;
  relay: RelayCoordinator;
  localPort: unknown;
  remotePort: unknown;
  remoteHost?: unknown;
  ttlMinutes?: unknown;
  protocol?: string | undefined;
  restoreRecord?: typeof activeTunnels.$inferSelect;
}): Promise<
  | {
      ok: true;
      tunnel: typeof activeTunnels.$inferSelect;
      targetReachable: boolean;
      probeLatencyMs: number | null;
      probeError?: string;
    }
  | { ok: false; error: string }
> {
  const hostCheck = validateLoopbackTunnelHost(params.remoteHost ?? "127.0.0.1");
  if (!hostCheck.ok) return { ok: false, error: hostCheck.reason };

  const localCheck = validateTunnelPort(params.localPort ?? 0, { allowEphemeralZero: true });
  if (!localCheck.ok) return { ok: false, error: localCheck.reason };

  const remoteCheck = validateTunnelPort(params.remotePort, { allowEphemeralZero: false });
  if (!remoteCheck.ok) return { ok: false, error: remoteCheck.reason };

  const ttlCheck = validateTunnelTtlMinutes(params.ttlMinutes, 15);
  if (!ttlCheck.ok) return { ok: false, error: ttlCheck.reason };

  if (params.device.status === "revoked") {
    return { ok: false, error: "device-revoked" };
  }
  const agentInitiallyConnected = params.relay.hasLiveAgent(params.device.id);
  if (!params.restoreRecord && !agentInitiallyConnected) {
    return { ok: false, error: "device-agent-offline" };
  }
  if (countBrokersForDevice(params.device.id) >= MAX_BROKERS_PER_DEVICE) {
    return { ok: false, error: "max-active-tunnels-reached" };
  }

  const tunnelId = params.restoreRecord?.id ?? `tun-${crypto.randomBytes(6).toString("hex")}`;
  const expiresAtMs = params.restoreRecord?.expiresAt
    ? Date.parse(params.restoreRecord.expiresAt)
    : Date.now() + ttlCheck.ttlMinutes * 60_000;
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
    return { ok: false, error: "tunnel-expired" };
  }
  const createdAt = params.restoreRecord?.createdAt ?? new Date().toISOString();
  const expiresAt = params.restoreRecord?.expiresAt ?? new Date(expiresAtMs).toISOString();

  // On startup recovery, rebuild the exact persisted tunnel ID and port.
  // If the agent is offline, keep the local listener gated until reconnect.
  if (agentInitiallyConnected) {
    const openEnvelope = params.relay.createEnvelope(params.device.id, {
      toolName: "tunnel.open",
      toolGroup: "tunnels",
      risk: "write" as const,
      content: JSON.stringify({
        tunnelId,
        targetHost: hostCheck.host,
        targetPort: remoteCheck.port,
        ttlMinutes: params.restoreRecord
          ? Math.max(1, Math.min(120, Math.ceil((expiresAtMs - Date.now()) / 60_000)))
          : ttlCheck.ttlMinutes,
      }),
      approvalGranted: true,
      source: "internal" as const,
      policy: params.device.policy,
    });
    const openRes = await params.relay.dispatchToLiveAgent(openEnvelope, 10_000);
    if (!openRes.result?.allowed) {
      return {
        ok: false,
        error: openRes.result?.reason ?? openRes.error ?? "agent-tunnel-open-failed",
      };
    }
  }

  // Non-fatal probe of remote loopback target port for operator feedback.
  let targetReachable = false;
  let probeLatencyMs: number | null = null;
  let probeError: string | undefined;
  try {
    if (!agentInitiallyConnected) {
      probeError = "agent-offline";
    } else {
    const probeEnvelope = params.relay.createEnvelope(params.device.id, {
      toolName: "tunnel.probe",
      toolGroup: "tunnels",
      risk: "read" as const,
      content: JSON.stringify({
        targetHost: hostCheck.host,
        targetPort: remoteCheck.port,
      }),
      approvalGranted: true,
      source: "internal" as const,
      policy: { ...params.device.policy, mode: "restricted" as const, shellEnabled: false },
    });
    const probeRes = await params.relay.dispatchToLiveAgent(probeEnvelope, 5_000);
    if (probeRes.result?.allowed && probeRes.result.output) {
      const parsed = JSON.parse(probeRes.result.output) as {
        reachable?: boolean;
        latencyMs?: number;
        error?: string;
      };
      targetReachable = Boolean(parsed.reachable);
      probeLatencyMs = typeof parsed.latencyMs === "number" ? parsed.latencyMs : null;
      if (!targetReachable && parsed.error) probeError = parsed.error;
    }
    }
  } catch {
    probeError = "probe-unavailable";
  }

  // Bind local loopback TCP listener (127.0.0.1:<localPort|0>).
  const server = net.createServer();
  let assignedLocalPort: number;
  try {
    assignedLocalPort = await new Promise<number>((resolve, reject) => {
      server.once("error", (err) => reject(err));
      server.listen(params.restoreRecord ? params.restoreRecord.localPort : localCheck.port, "127.0.0.1", () => {
        const addr = server.address();
        if (!addr || typeof addr === "string") {
          reject(new Error("failed-to-resolve-loopback-port"));
          return;
        }
        resolve(addr.port);
      });
    });
  } catch (err) {
    // Undo the remote registration only for a newly-created tunnel.
    if (!params.restoreRecord && agentInitiallyConnected) {
      const cleanupEnv = params.relay.createEnvelope(params.device.id, {
        toolName: "tunnel.close",
        toolGroup: "tunnels",
        risk: "write" as const,
        content: JSON.stringify({ tunnelId }),
        approvalGranted: true,
        source: "internal" as const,
        policy: { ...params.device.policy, mode: "restricted" as const, shellEnabled: false },
      });
      await params.relay.dispatchToLiveAgent(cleanupEnv, 4_000).catch(() => undefined);
    }

    const code = (err as NodeJS.ErrnoException)?.code;
    return {
      ok: false,
      error: code === "EADDRINUSE" ? "local-port-in-use" : (err instanceof Error ? err.message : "local-bind-failed"),
    };
  }

  const broker: LiveTunnelBroker = {
    tunnelId,
    userUid: params.uid,
    deviceId: params.device.id,
    localPort: assignedLocalPort,
    remoteHost: hostCheck.host,
    remotePort: remoteCheck.port,
    expiresAtMs,
    server,
    streams: new Map(),
    bytesForwarded: params.restoreRecord?.bytesForwarded ?? 0,
    lastActivityAt: params.restoreRecord?.lastActivityAt ?? createdAt,
    expiryTimer: setTimeout(() => {
      void teardownBroker(broker, params.relay, "expired");
    }, Math.max(1, expiresAtMs - Date.now())),
    flushTimer: setInterval(() => {
      if (!broker.closing) {
        void persistTunnelMetrics(broker);
      }
    }, 5_000),
    unregisterStream: () => undefined,
    unregisterDisconnect: () => undefined,
    unregisterConnect: () => undefined,
    agentConnected: agentInitiallyConnected,
    closing: false,
  };
  broker.expiryTimer.unref();
  broker.flushTimer.unref();

  broker.unregisterStream = params.relay.registerTunnelStreamListener(
    tunnelId,
    (senderDeviceId, frame: TunnelStreamFrame) => {
      if (senderDeviceId !== broker.deviceId || broker.closing) return;
      const stream = broker.streams.get(frame.streamId);
      if (!stream || stream.closed) return;

      if (frame.type === "tunnel_stream_ready") {
        stream.ready = true;
        if (stream.pendingChunks.length > 0) {
          for (const chunk of stream.pendingChunks) {
            params.relay.sendTunnelStreamFrame(broker.deviceId, {
              type: "tunnel_stream_data",
              tunnelId,
              streamId: stream.streamId,
              chunkBase64: chunk.toString("base64"),
            });
          }
          stream.pendingChunks = [];
          stream.pendingBytes = 0;
        }
        return;
      }

      if (frame.type === "tunnel_stream_data" && typeof frame.chunkBase64 === "string") {
        try {
          const bytes = Buffer.from(frame.chunkBase64, "base64");
          if (bytes.byteLength > 0 && !stream.clientSocket.destroyed) {
            broker.bytesForwarded += bytes.byteLength;
            broker.lastActivityAt = new Date().toISOString();
            stream.clientSocket.write(bytes);
          }
        } catch {
          closeStreamState(broker, params.relay, stream, "invalid-stream-data", true);
        }
        return;
      }

      if (frame.type === "tunnel_stream_close" || frame.type === "tunnel_stream_error") {
        closeStreamState(
          broker,
          params.relay,
          stream,
          frame.error ?? frame.reason ?? "remote-closed",
          false,
        );
      }
    },
  );

  broker.unregisterDisconnect = params.relay.onDeviceDisconnect((disconnectedId) => {
    if (disconnectedId !== broker.deviceId || broker.closing) return;
    broker.agentConnected = false;
    // Keep the local listener and tunnel registration alive until TTL expiry.
    // Existing TCP streams cannot survive a WebSocket loss and are closed
    // explicitly; new connections are rejected while the agent is offline.
    for (const stream of [...broker.streams.values()]) {
      closeStreamState(broker, params.relay, stream, "agent-disconnected", false);
    }
    void persistTunnelMetrics(broker);
  });

  broker.unregisterConnect = params.relay.onDeviceConnect((connectedId) => {
    if (connectedId !== broker.deviceId || broker.closing || Date.now() >= broker.expiresAtMs) return;
    // A replacement socket is not ready until the Go agent confirms tunnel.open.
    broker.agentConnected = false;
    const remainingMs = broker.expiresAtMs - Date.now();
    if (remainingMs <= 0) {
      void teardownBroker(broker, params.relay, "expired");
      return;
    }
    const env = params.relay.createEnvelope(broker.deviceId, {
      toolName: "tunnel.open",
      toolGroup: "tunnels",
      risk: "write" as const,
      content: JSON.stringify({
        tunnelId: broker.tunnelId,
        targetHost: broker.remoteHost,
        targetPort: broker.remotePort,
        ttlMinutes: Math.max(1, Math.min(120, Math.ceil(remainingMs / 60_000))),
      }),
      approvalGranted: true,
      source: "internal" as const,
      policy: {
        mode: "restricted" as const,
        shellEnabled: false,
        allowedPaths: [],
        blockedCommands: [],
        requireApprovalFor: [],
      },
    });
    void params.relay.dispatchToLiveAgent(env, 10_000).then(async (result) => {
      if (broker.closing) return;
      if (Date.now() >= broker.expiresAtMs) {
        await teardownBroker(broker, params.relay, "expired");
        return;
      }
      broker.agentConnected = Boolean(result.result?.allowed);
      if (broker.agentConnected) {
        await db.update(activeTunnels).set({
          status: "active",
          closedAt: null,
          errorMessage: null,
        }).where(and(eq(activeTunnels.userUid, broker.userUid), eq(activeTunnels.id, broker.tunnelId)));
      } else {
        await db.update(activeTunnels).set({
          errorMessage: (result.result?.reason ?? result.error ?? "agent-tunnel-recovery-failed").slice(0, 240),
        }).where(and(eq(activeTunnels.userUid, broker.userUid), eq(activeTunnels.id, broker.tunnelId)));
      }
    }).catch(() => {
      broker.agentConnected = false;
    });
  });

  server.on("connection", (clientSocket) => {
    if (broker.closing || !broker.agentConnected || Date.now() >= broker.expiresAtMs) {
      clientSocket.destroy();
      // Offline is not expiry: retain the listener and reconnect hook until TTL.
      if (!broker.closing && Date.now() >= broker.expiresAtMs) {
        void teardownBroker(broker, params.relay, "expired");
      }
      return;
    }

    if (broker.streams.size >= MAX_STREAMS_PER_BROKER) {
      clientSocket.destroy();
      return;
    }

    const streamId = `str_${crypto.randomBytes(8).toString("hex")}`;
    const stream: ActiveStreamState = {
      streamId,
      clientSocket,
      ready: false,
      pendingChunks: [],
      pendingBytes: 0,
      closed: false,
    };
    broker.streams.set(streamId, stream);
    broker.lastActivityAt = new Date().toISOString();

    const sentOpen = params.relay.sendTunnelStreamFrame(broker.deviceId, {
      type: "tunnel_stream_open",
      tunnelId,
      streamId,
    });
    if (!sentOpen) {
      closeStreamState(broker, params.relay, stream, "agent-offline", false);
      return;
    }

    clientSocket.on("data", (chunk: Buffer) => {
      if (stream.closed || broker.closing) return;
      broker.bytesForwarded += chunk.byteLength;
      broker.lastActivityAt = new Date().toISOString();
      if (!stream.ready) {
        if (stream.pendingBytes + chunk.byteLength > MAX_PENDING_BYTES_PER_STREAM) {
          closeStreamState(broker, params.relay, stream, "stream-backpressure-limit", true);
          return;
        }
        stream.pendingChunks.push(chunk);
        stream.pendingBytes += chunk.byteLength;
        return;
      }
      params.relay.sendTunnelStreamFrame(broker.deviceId, {
        type: "tunnel_stream_data",
        tunnelId,
        streamId,
        chunkBase64: chunk.toString("base64"),
      });
    });

    clientSocket.once("end", () => {
      closeStreamState(broker, params.relay, stream, "local-eof", true);
    });

    clientSocket.once("close", () => {
      closeStreamState(broker, params.relay, stream, "local-close", true);
    });

    clientSocket.once("error", () => {
      closeStreamState(broker, params.relay, stream, "local-error", true);
    });
  });

  liveBrokers.set(tunnelId, broker);

  const record: typeof activeTunnels.$inferSelect = {
    id: tunnelId,
    userUid: params.uid,
    deviceId: params.device.id,
    deviceName: params.device.name,
    localPort: assignedLocalPort,
    remoteHost: hostCheck.host,
    remotePort: remoteCheck.port,
    protocol: params.protocol === "remote" ? "remote" : "local",
    status: "active",
    ttlMinutes: ttlCheck.ttlMinutes,
    expiresAt,
    bytesForwarded: params.restoreRecord?.bytesForwarded ?? 0,
    activeConnections: 0,
    lastActivityAt: params.restoreRecord?.lastActivityAt ?? createdAt,
    errorMessage: null,
    createdByActor: params.actor,
    createdAt,
    closedAt: null,
  };
  if (params.restoreRecord) {
    await db.update(activeTunnels).set({
      status: "active",
      localPort: assignedLocalPort,
      activeConnections: 0,
      errorMessage: null,
      closedAt: null,
    }).where(and(eq(activeTunnels.userUid, params.uid), eq(activeTunnels.id, tunnelId)));
  } else {
    await db.insert(activeTunnels).values(record);
  }

  return {
    ok: true,
    tunnel: record,
    targetReachable,
    probeLatencyMs,
    ...(probeError ? { probeError } : {}),
  };
}

export async function restoreLocalTunnelBroker(params: {
  record: typeof activeTunnels.$inferSelect;
  device: DeviceRecord;
  relay: RelayCoordinator;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const tunnelId = params.record.id;
  if (liveBrokers.has(tunnelId)) return { ok: true };

  const inFlight = restoringBrokers.get(tunnelId);
  if (inFlight) return inFlight;

  const restorePromise = (async (): Promise<{ ok: true } | { ok: false; error: string }> => {
    const remainingMs = params.record.expiresAt
      ? Date.parse(params.record.expiresAt) - Date.now()
      : 0;
    if (params.record.status !== "active" || remainingMs <= 0) {
      return { ok: false, error: "tunnel-not-restorable" };
    }
    if (liveBrokers.has(tunnelId)) return { ok: true };

    const result = await openLocalTunnelBroker({
      uid: params.record.userUid,
      actor: params.record.createdByActor,
      device: params.device,
      relay: params.relay,
      localPort: params.record.localPort,
      remoteHost: params.record.remoteHost,
      remotePort: params.record.remotePort,
      ttlMinutes: Math.max(1, Math.min(120, Math.ceil(remainingMs / 60_000))),
      protocol: params.record.protocol,
      restoreRecord: params.record,
    });
    return result.ok ? { ok: true } : { ok: false, error: result.error };
  })();

  restoringBrokers.set(tunnelId, restorePromise);
  try {
    return await restorePromise;
  } finally {
    if (restoringBrokers.get(tunnelId) === restorePromise) {
      restoringBrokers.delete(tunnelId);
    }
  }
}

export async function closeTunnelBroker(
  uid: string,
  tunnelId: string,
  relay: RelayCoordinator,
  nextStatus: "closed" | "expired" | "error" = "closed",
): Promise<typeof activeTunnels.$inferSelect | undefined> {
  const rows = await db
    .select()
    .from(activeTunnels)
    .where(and(eq(activeTunnels.userUid, uid), eq(activeTunnels.id, tunnelId)))
    .limit(1);
  const existing = rows[0];
  if (!existing) return undefined;

  const live = liveBrokers.get(tunnelId);
  if (live && live.userUid === uid) {
    await teardownBroker(live, relay, nextStatus);
  } else if (existing.status === "active") {
    await db
      .update(activeTunnels)
      .set({
        status: nextStatus,
        closedAt: new Date().toISOString(),
        activeConnections: 0,
      })
      .where(and(eq(activeTunnels.userUid, uid), eq(activeTunnels.id, tunnelId)));
  }

  const refreshed = await db
    .select()
    .from(activeTunnels)
    .where(and(eq(activeTunnels.userUid, uid), eq(activeTunnels.id, tunnelId)))
    .limit(1);
  return refreshed[0] ?? existing;
}

export async function probeTunnelTarget(params: {
  uid: string;
  tunnelId: string;
  relay: RelayCoordinator;
  device?: DeviceRecord | undefined;
}): Promise<
  | {
      ok: true;
      tunnelId: string;
      reachable: boolean;
      latencyMs: number | null;
      host: "127.0.0.1";
      port: number;
      listeningLocally: boolean;
      error?: string;
    }
  | { ok: false; error: string }
> {
  const rows = await db
    .select()
    .from(activeTunnels)
    .where(and(eq(activeTunnels.userUid, params.uid), eq(activeTunnels.id, params.tunnelId)))
    .limit(1);
  const tunnel = rows[0];
  if (!tunnel) return { ok: false, error: "tunnel-not-found" };

  if (!params.relay.hasLiveAgent(tunnel.deviceId)) {
    return {
      ok: true,
      tunnelId: tunnel.id,
      reachable: false,
      latencyMs: null,
      host: "127.0.0.1",
      port: tunnel.remotePort,
      listeningLocally: liveBrokers.has(tunnel.id),
      error: "device-agent-offline",
    };
  }

  const env = params.relay.createEnvelope(tunnel.deviceId, {
    toolName: "tunnel.probe",
    toolGroup: "tunnels",
    risk: "read" as const,
    content: JSON.stringify({
      targetHost: "127.0.0.1",
      targetPort: tunnel.remotePort,
    }),
    approvalGranted: true,
    source: "internal" as const,
    policy: params.device?.policy ?? {
      mode: "read-only" as const,
      shellEnabled: false,
      allowedPaths: [],
      blockedCommands: [],
      requireApprovalFor: [],
    },
  });
  const res = await params.relay.dispatchToLiveAgent(env, 5_000);
  if (!res.result?.allowed || !res.result.output) {
    return {
      ok: true,
      tunnelId: tunnel.id,
      reachable: false,
      latencyMs: null,
      host: "127.0.0.1",
      port: tunnel.remotePort,
      listeningLocally: liveBrokers.has(tunnel.id),
      error: res.result?.reason ?? res.error ?? "probe-failed",
    };
  }
  const parsed = JSON.parse(res.result.output) as {
    reachable?: boolean;
    latencyMs?: number;
    error?: string;
  };
  return {
    ok: true,
    tunnelId: tunnel.id,
    reachable: Boolean(parsed.reachable),
    latencyMs: typeof parsed.latencyMs === "number" ? parsed.latencyMs : null,
    host: "127.0.0.1",
    port: tunnel.remotePort,
    listeningLocally: liveBrokers.has(tunnel.id),
    ...(parsed.error ? { error: parsed.error } : {}),
  };
}

export async function getTunnelStatusDetails(
  uid: string,
  tunnelId: string,
): Promise<
  | {
      tunnel: typeof activeTunnels.$inferSelect;
      runtime: {
        listening: boolean;
        assignedLocalPort: number;
        activeConnections: number;
        bytesForwarded: number;
        remainingSeconds: number;
      };
    }
  | undefined
> {
  const rows = await db
    .select()
    .from(activeTunnels)
    .where(and(eq(activeTunnels.userUid, uid), eq(activeTunnels.id, tunnelId)))
    .limit(1);
  const tunnel = rows[0];
  if (!tunnel) return undefined;

  const live = liveBrokers.get(tunnel.id);
  const remainingSeconds =
    tunnel.status === "active" && tunnel.expiresAt
      ? Math.max(0, Math.floor((Date.parse(tunnel.expiresAt) - Date.now()) / 1000))
      : 0;

  return {
    tunnel: live
      ? {
          ...tunnel,
          localPort: live.localPort,
          bytesForwarded: live.bytesForwarded,
          activeConnections: live.streams.size,
          lastActivityAt: live.lastActivityAt,
        }
      : tunnel,
    runtime: {
      listening: Boolean(live && !live.closing && live.agentConnected),
      assignedLocalPort: live?.localPort ?? tunnel.localPort,
      activeConnections: live?.streams.size ?? tunnel.activeConnections,
      bytesForwarded: live?.bytesForwarded ?? tunnel.bytesForwarded,
      remainingSeconds,
    },
  };
}

export async function expireStaleTunnels(relay: RelayCoordinator): Promise<number> {
  const nowIso = new Date().toISOString();
  const stale = await db
    .select({
      id: activeTunnels.id,
      userUid: activeTunnels.userUid,
    })
    .from(activeTunnels)
    .where(and(eq(activeTunnels.status, "active"), lte(activeTunnels.expiresAt, nowIso)));

  for (const row of stale) {
    await closeTunnelBroker(row.userUid, row.id, relay, "expired");
  }
  return stale.length;
}

export async function closeAllTunnelBrokers(): Promise<void> {
  for (const broker of [...liveBrokers.values()]) {
    await teardownBroker(broker, undefined, "closed", "server-shutdown");
  }
}

export function getLiveTunnelBrokerCount(): number {
  return liveBrokers.size;
}
