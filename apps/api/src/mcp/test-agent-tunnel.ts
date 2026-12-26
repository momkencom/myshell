import net from "node:net";

export const MAX_AGENT_TUNNELS = 16;
export const MAX_STREAMS_PER_TUNNEL = 32;

export type TunnelStreamOutboundFrame =
  | { type: "tunnel_stream_ready"; tunnelId: string; streamId: string }
  | { type: "tunnel_stream_data"; tunnelId: string; streamId: string; chunkBase64: string }
  | { type: "tunnel_stream_close"; tunnelId: string; streamId: string; reason?: string }
  | { type: "tunnel_stream_error"; tunnelId: string; streamId: string; error: string };

type TunnelStreamInboundFrame =
  | { type: "tunnel_stream_open"; tunnelId: string; streamId: string }
  | { type: "tunnel_stream_data"; tunnelId: string; streamId: string; chunkBase64: string }
  | { type: "tunnel_stream_close"; tunnelId: string; streamId: string; reason?: string };

interface TestTunnel {
  targetPort: number;
  expiresAt: number;
  timer: NodeJS.Timeout;
  streams: Map<string, net.Socket>;
}

function parseLoopbackPort(value: unknown): number | undefined {
  const port = typeof value === "number" ? value : Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : undefined;
}

export async function probeLoopbackTcpPort(
  rawHost: unknown,
  rawPort: unknown,
  timeoutMs = 2_500,
): Promise<{ ok: boolean; reachable: boolean; host: "127.0.0.1"; port: number; latencyMs: number; error?: string }> {
  const host = typeof rawHost === "string" ? rawHost.trim().toLowerCase() : "";
  const port = parseLoopbackPort(rawPort);
  if (!["127.0.0.1", "localhost", "::1"].includes(host)) {
    return { ok: false, reachable: false, host: "127.0.0.1", port: port ?? 0, latencyMs: 0, error: "target-host-must-be-loopback" };
  }
  if (!port) return { ok: false, reachable: false, host: "127.0.0.1", port: 0, latencyMs: 0, error: "invalid-target-port" };
  const started = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const socket = net.connect({ host: "127.0.0.1", port });
    const timer = setTimeout(() => finish(false, "tcp-probe-timeout"), timeoutMs);
    timer.unref();
    const finish = (reachable: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve({ ok: true, reachable, host: "127.0.0.1", port, latencyMs: Date.now() - started, ...(error ? { error } : {}) });
    };
    socket.once("connect", () => finish(true));
    socket.once("error", (error) => finish(false, error.message.slice(0, 120)));
  });
}

export class AgentTunnelManager {
  private readonly tunnels = new Map<string, TestTunnel>();

  openTunnel(input: {
    tunnelId: string;
    targetHost?: unknown;
    targetPort: unknown;
    ttlMinutes?: unknown;
  }): { ok: true; tunnelId: string; targetHost: "127.0.0.1"; targetPort: number; expiresAt: string } | { ok: false; reason: string } {
    const id = input.tunnelId.trim();
    const host = typeof input.targetHost === "string" ? input.targetHost.trim().toLowerCase() : "";
    const port = parseLoopbackPort(input.targetPort);
    const ttl = input.ttlMinutes === undefined ? 15 : Number(input.ttlMinutes);
    if (!/^tun-[a-zA-Z0-9_-]{4,48}$/.test(id)) return { ok: false, reason: "invalid-tunnel-id" };
    if (!["127.0.0.1", "localhost", "::1"].includes(host)) return { ok: false, reason: "target-host-must-be-loopback" };
    if (!port) return { ok: false, reason: "invalid-target-port" };
    if (!Number.isInteger(ttl) || ttl < 1 || ttl > 60) return { ok: false, reason: "invalid-tunnel-ttl" };
    if (!this.tunnels.has(id) && this.tunnels.size >= MAX_AGENT_TUNNELS) return { ok: false, reason: "max-active-tunnels-reached" };
    this.closeTunnel(id);
    const expiresAt = Date.now() + ttl * 60_000;
    const timer = setTimeout(() => this.closeTunnel(id), ttl * 60_000);
    timer.unref();
    this.tunnels.set(id, { targetPort: port, expiresAt, timer, streams: new Map() });
    return { ok: true, tunnelId: id, targetHost: "127.0.0.1", targetPort: port, expiresAt: new Date(expiresAt).toISOString() };
  }

  closeTunnel(tunnelId: string, sendFrame?: (frame: TunnelStreamOutboundFrame) => void): boolean {
    const tunnel = this.tunnels.get(tunnelId);
    if (!tunnel) return false;
    clearTimeout(tunnel.timer);
    this.tunnels.delete(tunnelId);
    for (const [streamId, socket] of tunnel.streams) {
      socket.destroy();
      sendFrame?.({ type: "tunnel_stream_close", tunnelId, streamId, reason: "tunnel-closed" });
    }
    tunnel.streams.clear();
    return true;
  }

  activeCount(): number {
    return this.tunnels.size;
  }

  handleStreamFrame(frame: TunnelStreamInboundFrame, sendFrame: (outbound: TunnelStreamOutboundFrame) => void): void {
    const tunnel = this.tunnels.get(frame.tunnelId);
    if (!tunnel || tunnel.expiresAt <= Date.now()) {
      if (tunnel) this.closeTunnel(frame.tunnelId, sendFrame);
      sendFrame({ type: "tunnel_stream_error", tunnelId: frame.tunnelId, streamId: frame.streamId, error: "tunnel-not-active" });
      return;
    }

    if (frame.type === "tunnel_stream_open") {
      if (tunnel.streams.has(frame.streamId)) return;
      if (tunnel.streams.size >= MAX_STREAMS_PER_TUNNEL) {
        sendFrame({ type: "tunnel_stream_error", tunnelId: frame.tunnelId, streamId: frame.streamId, error: "max-tunnel-streams-reached" });
        return;
      }
      const socket = net.connect({ host: "127.0.0.1", port: tunnel.targetPort });
      tunnel.streams.set(frame.streamId, socket);
      let closed = false;
      const close = (reason?: string) => {
        if (closed) return;
        closed = true;
        tunnel.streams.delete(frame.streamId);
        socket.destroy();
        sendFrame({ type: "tunnel_stream_close", tunnelId: frame.tunnelId, streamId: frame.streamId, ...(reason ? { reason } : {}) });
      };
      socket.once("connect", () => {
        if (!closed && tunnel.streams.has(frame.streamId)) sendFrame({ type: "tunnel_stream_ready", tunnelId: frame.tunnelId, streamId: frame.streamId });
      });
      socket.on("data", (chunk) => {
        if (!closed) sendFrame({ type: "tunnel_stream_data", tunnelId: frame.tunnelId, streamId: frame.streamId, chunkBase64: chunk.toString("base64") });
      });
      socket.once("error", (error) => close(error.message.slice(0, 120)));
      socket.once("close", () => {
        if (!closed) {
          closed = true;
          tunnel.streams.delete(frame.streamId);
          sendFrame({ type: "tunnel_stream_close", tunnelId: frame.tunnelId, streamId: frame.streamId });
        }
      });
      return;
    }

    const socket = tunnel.streams.get(frame.streamId);
    if (!socket) return;
    if (frame.type === "tunnel_stream_data") {
      const chunk = Buffer.from(frame.chunkBase64, "base64");
      if (chunk.length > 0) socket.write(chunk);
    } else {
      tunnel.streams.delete(frame.streamId);
      socket.end();
      setTimeout(() => socket.destroy(), 250).unref();
    }
  }
}
