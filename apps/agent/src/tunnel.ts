import net from "node:net";
import { validateLoopbackTunnelHost, validateTunnelPort, validateTunnelTtlMinutes } from "@myshell/security";

export const MAX_AGENT_TUNNELS = 16;
export const MAX_STREAMS_PER_TUNNEL = 32;

export type TunnelStreamOutboundFrame =
  | { type: "tunnel_stream_ready"; tunnelId: string; streamId: string }
  | { type: "tunnel_stream_data"; tunnelId: string; streamId: string; chunkBase64: string }
  | { type: "tunnel_stream_close"; tunnelId: string; streamId: string; reason?: string }
  | { type: "tunnel_stream_error"; tunnelId: string; streamId: string; error: string };

export type TunnelStreamInboundFrame =
  | { type: "tunnel_stream_open"; tunnelId: string; streamId: string }
  | { type: "tunnel_stream_data"; tunnelId: string; streamId: string; chunkBase64: string }
  | { type: "tunnel_stream_close"; tunnelId: string; streamId: string; reason?: string };

interface RegisteredTunnel {
  tunnelId: string;
  targetHost: "127.0.0.1";
  targetPort: number;
  expiresAtMs: number;
  timer: NodeJS.Timeout;
  streams: Map<string, net.Socket>;
}

export async function probeLoopbackTcpPort(
  rawHost: unknown,
  rawPort: unknown,
  timeoutMs = 2_500,
): Promise<{
  ok: boolean;
  reachable: boolean;
  host: "127.0.0.1";
  port: number;
  latencyMs: number;
  error?: string;
}> {
  const hostCheck = validateLoopbackTunnelHost(rawHost);
  if (!hostCheck.ok) {
    return {
      ok: false,
      reachable: false,
      host: "127.0.0.1",
      port: 0,
      latencyMs: 0,
      error: hostCheck.reason,
    };
  }
  const portCheck = validateTunnelPort(rawPort);
  if (!portCheck.ok) {
    return {
      ok: false,
      reachable: false,
      host: "127.0.0.1",
      port: 0,
      latencyMs: 0,
      error: portCheck.reason,
    };
  }

  const startedAt = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const socket = net.connect({ host: hostCheck.host, port: portCheck.port });
    const timer = setTimeout(() => {
      finish(false, "tcp-probe-timeout");
    }, timeoutMs);
    timer.unref();

    const finish = (reachable: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve({
        ok: true,
        reachable,
        host: hostCheck.host,
        port: portCheck.port,
        latencyMs: Date.now() - startedAt,
        ...(error ? { error } : {}),
      });
    };

    socket.once("connect", () => finish(true));
    socket.once("error", (err) => finish(false, err.message.slice(0, 120)));
  });
}

/**
 * Manages active loopback-only TCP port forwards and multiplexed stream sockets
 * on the enrolled device agent.
 */
export class AgentTunnelManager {
  private readonly tunnels = new Map<string, RegisteredTunnel>();

  openTunnel(input: {
    tunnelId: string;
    targetHost?: unknown;
    targetPort: unknown;
    ttlMinutes?: unknown;
  }): { ok: true; tunnelId: string; targetHost: "127.0.0.1"; targetPort: number; expiresAt: string } | { ok: false; reason: string } {
    const tunnelId = input.tunnelId.trim();
    if (!tunnelId || !/^tun-[a-zA-Z0-9_-]{4,48}$/.test(tunnelId)) {
      return { ok: false, reason: "invalid-tunnel-id" };
    }
    const hostCheck = validateLoopbackTunnelHost(input.targetHost);
    if (!hostCheck.ok) return { ok: false, reason: hostCheck.reason };

    const portCheck = validateTunnelPort(input.targetPort);
    if (!portCheck.ok) return { ok: false, reason: portCheck.reason };

    const ttlCheck = validateTunnelTtlMinutes(input.ttlMinutes, 15);
    if (!ttlCheck.ok) return { ok: false, reason: ttlCheck.reason };

    if (!this.tunnels.has(tunnelId) && this.tunnels.size >= MAX_AGENT_TUNNELS) {
      return { ok: false, reason: "max-active-tunnels-reached" };
    }

    // Replace any existing entry cleanly if re-registered
    if (this.tunnels.has(tunnelId)) {
      this.closeTunnel(tunnelId);
    }

    const expiresAtMs = Date.now() + ttlCheck.ttlMinutes * 60_000;
    const timer = setTimeout(() => {
      this.closeTunnel(tunnelId);
    }, ttlCheck.ttlMinutes * 60_000);
    timer.unref();

    this.tunnels.set(tunnelId, {
      tunnelId,
      targetHost: hostCheck.host,
      targetPort: portCheck.port,
      expiresAtMs,
      timer,
      streams: new Map(),
    });

    return {
      ok: true,
      tunnelId,
      targetHost: hostCheck.host,
      targetPort: portCheck.port,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  closeTunnel(tunnelId: string, sendFrame?: (frame: TunnelStreamOutboundFrame) => void): boolean {
    const tunnel = this.tunnels.get(tunnelId);
    if (!tunnel) return false;
    clearTimeout(tunnel.timer);
    this.tunnels.delete(tunnelId);
    for (const [streamId, socket] of tunnel.streams) {
      try {
        socket.destroy();
      } catch {
        // Ignore cleanup failure
      }
      sendFrame?.({
        type: "tunnel_stream_close",
        tunnelId,
        streamId,
        reason: "tunnel-closed",
      });
    }
    tunnel.streams.clear();
    return true;
  }

  hasTunnel(tunnelId: string): boolean {
    const tunnel = this.tunnels.get(tunnelId);
    if (!tunnel) return false;
    if (tunnel.expiresAtMs <= Date.now()) {
      this.closeTunnel(tunnelId);
      return false;
    }
    return true;
  }

  activeCount(): number {
    return this.tunnels.size;
  }

  handleStreamFrame(
    frame: TunnelStreamInboundFrame,
    sendFrame: (outbound: TunnelStreamOutboundFrame) => void,
  ): void {
    const tunnel = this.tunnels.get(frame.tunnelId);
    if (!tunnel || tunnel.expiresAtMs <= Date.now()) {
      if (tunnel) this.closeTunnel(tunnel.tunnelId, sendFrame);
      sendFrame({
        type: "tunnel_stream_error",
        tunnelId: frame.tunnelId,
        streamId: frame.streamId,
        error: "tunnel-not-active",
      });
      return;
    }

    if (frame.type === "tunnel_stream_open") {
      if (tunnel.streams.has(frame.streamId)) {
        return;
      }
      if (tunnel.streams.size >= MAX_STREAMS_PER_TUNNEL) {
        sendFrame({
          type: "tunnel_stream_error",
          tunnelId: frame.tunnelId,
          streamId: frame.streamId,
          error: "max-tunnel-streams-reached",
        });
        return;
      }

      const tcpSocket = net.connect({
        host: tunnel.targetHost,
        port: tunnel.targetPort,
      });
      tunnel.streams.set(frame.streamId, tcpSocket);

      let closed = false;
      const closeStream = (reason?: string) => {
        if (closed) return;
        closed = true;
        tunnel.streams.delete(frame.streamId);
        tcpSocket.destroy();
        sendFrame({
          type: "tunnel_stream_close",
          tunnelId: frame.tunnelId,
          streamId: frame.streamId,
          ...(reason ? { reason } : {}),
        });
      };

      tcpSocket.once("connect", () => {
        if (!tunnel.streams.has(frame.streamId) || closed) return;
        sendFrame({
          type: "tunnel_stream_ready",
          tunnelId: frame.tunnelId,
          streamId: frame.streamId,
        });
      });

      tcpSocket.on("data", (chunk: Buffer) => {
        if (closed) return;
        sendFrame({
          type: "tunnel_stream_data",
          tunnelId: frame.tunnelId,
          streamId: frame.streamId,
          chunkBase64: chunk.toString("base64"),
        });
      });

      tcpSocket.once("end", () => closeStream("remote-eof"));
      tcpSocket.once("close", () => closeStream("socket-closed"));
      tcpSocket.once("error", (err) => {
        if (closed) return;
        closed = true;
        tunnel.streams.delete(frame.streamId);
        tcpSocket.destroy();
        sendFrame({
          type: "tunnel_stream_error",
          tunnelId: frame.tunnelId,
          streamId: frame.streamId,
          error: err.message.slice(0, 120),
        });
      });
      return;
    }

    const socket = tunnel.streams.get(frame.streamId);
    if (!socket) {
      if (frame.type !== "tunnel_stream_close") {
        sendFrame({
          type: "tunnel_stream_close",
          tunnelId: frame.tunnelId,
          streamId: frame.streamId,
          reason: "stream-not-found",
        });
      }
      return;
    }

    if (frame.type === "tunnel_stream_data") {
      try {
        const bytes = Buffer.from(frame.chunkBase64, "base64");
        if (bytes.byteLength > 0 && !socket.destroyed) {
          socket.write(bytes);
        }
      } catch {
        socket.destroy();
        tunnel.streams.delete(frame.streamId);
      }
      return;
    }

    if (frame.type === "tunnel_stream_close") {
      tunnel.streams.delete(frame.streamId);
      socket.end();
      socket.destroy();
    }
  }

  closeAll(): void {
    for (const tunnelId of [...this.tunnels.keys()]) {
      this.closeTunnel(tunnelId);
    }
  }
}
