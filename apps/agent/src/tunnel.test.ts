import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { AgentTunnelManager, probeLoopbackTcpPort, type TunnelStreamOutboundFrame } from "./tunnel.js";

const openServers: net.Server[] = [];

afterEach(async () => {
  while (openServers.length > 0) {
    const server = openServers.pop()!;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function startTcpEchoServer(): Promise<number> {
  const server = net.createServer((socket) => {
    socket.pipe(socket);
  });
  openServers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Missing echo server port");
  return addr.port;
}

describe("AgentTunnelManager", () => {
  it("enforces loopback host, valid port range, and TTL bounds", () => {
    const mgr = new AgentTunnelManager();
    const badHost = mgr.openTunnel({
      tunnelId: "tun-badhost",
      targetHost: "10.0.0.5",
      targetPort: 5432,
      ttlMinutes: 15,
    });
    expect(badHost.ok).toBe(false);

    const badPort = mgr.openTunnel({
      tunnelId: "tun-badport",
      targetHost: "127.0.0.1",
      targetPort: 22,
      ttlMinutes: 15,
    });
    expect(badPort.ok).toBe(false);

    const badTtl = mgr.openTunnel({
      tunnelId: "tun-badttl",
      targetHost: "127.0.0.1",
      targetPort: 5432,
      ttlMinutes: 500,
    });
    expect(badTtl.ok).toBe(false);

    const ok = mgr.openTunnel({
      tunnelId: "tun-valid1",
      targetHost: "localhost",
      targetPort: 5432,
      ttlMinutes: 10,
    });
    expect(ok).toMatchObject({ ok: true, targetHost: "127.0.0.1", targetPort: 5432 });
    expect(mgr.hasTunnel("tun-valid1")).toBe(true);
    mgr.closeAll();
    expect(mgr.activeCount()).toBe(0);
  });

  it("probes local loopback ports and forwards bidirectional stream traffic", async () => {
    const echoPort = await startTcpEchoServer();
    const probeUp = await probeLoopbackTcpPort("127.0.0.1", echoPort);
    expect(probeUp.ok).toBe(true);
    expect(probeUp.reachable).toBe(true);

    const probeHostBlocked = await probeLoopbackTcpPort("169.254.169.254", echoPort);
    expect(probeHostBlocked.ok).toBe(false);

    const mgr = new AgentTunnelManager();
    const opened = mgr.openTunnel({
      tunnelId: "tun-echo1",
      targetHost: "127.0.0.1",
      targetPort: echoPort,
      ttlMinutes: 5,
    });
    expect(opened.ok).toBe(true);

    const frames: TunnelStreamOutboundFrame[] = [];
    let resolveReady: (() => void) | undefined;
    let resolveData: ((text: string) => void) | undefined;
    const readyPromise = new Promise<void>((resolve) => { resolveReady = resolve; });
    const dataPromise = new Promise<string>((resolve) => { resolveData = resolve; });

    const sendFrame = (frame: TunnelStreamOutboundFrame) => {
      frames.push(frame);
      if (frame.type === "tunnel_stream_ready") resolveReady?.();
      if (frame.type === "tunnel_stream_data") {
        resolveData?.(Buffer.from(frame.chunkBase64, "base64").toString("utf8"));
      }
    };

    mgr.handleStreamFrame({ type: "tunnel_stream_open", tunnelId: "tun-echo1", streamId: "st-1" }, sendFrame);
    await readyPromise;

    mgr.handleStreamFrame(
      {
        type: "tunnel_stream_data",
        tunnelId: "tun-echo1",
        streamId: "st-1",
        chunkBase64: Buffer.from("ping-through-tunnel", "utf8").toString("base64"),
      },
      sendFrame,
    );

    expect(await dataPromise).toBe("ping-through-tunnel");

    mgr.closeTunnel("tun-echo1", sendFrame);
    expect(frames.some((f) => f.type === "tunnel_stream_close")).toBe(true);
  });
});
