import net from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type WebSocket from "ws";
import type { DeviceRecord } from "@myshell/contracts";
import { db, devices, activeTunnels, users } from "@myshell/database";
import { RelayCoordinator } from "@myshell/relay";
import { eq } from "drizzle-orm";
import { AgentTunnelManager, probeLoopbackTcpPort, type TunnelStreamOutboundFrame } from "../../../agent/src/tunnel.js";
import {
  closeAllTunnelBrokers,
  closeTunnelBroker,
  expireStaleTunnels,
  getLiveTunnelBrokerCount,
  getTunnelStatusDetails,
  openLocalTunnelBroker,
  probeTunnelTarget,
  restoreLocalTunnelBroker,
} from "./tunnel-broker.js";

const openServers: net.Server[] = [];

afterEach(async () => {
  await closeAllTunnelBrokers();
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
  if (!addr || typeof addr === "string") throw new Error("Missing echo port");
  return addr.port;
}

function createBridgedAgentPair(device: DeviceRecord) {
  const relay = new RelayCoordinator();
  const agentTunnels = new AgentTunnelManager();

  const socket = {
    readyState: 1,
    close: vi.fn(),
    terminate: vi.fn(),
    send: vi.fn((raw: string, cb?: (err?: Error) => void) => {
      cb?.();
      const msg = JSON.parse(raw) as {
        type: string;
        envelope?: {
          requestId: string;
          payload: { toolName: string; content?: string };
        };
        tunnelId?: string;
        streamId?: string;
        chunkBase64?: string;
        reason?: string;
      };
      if (msg.type === "execute" && msg.envelope) {
        const { requestId, payload } = msg.envelope;
        const parsed = payload.content ? (JSON.parse(payload.content) as Record<string, unknown>) : {};
        if (payload.toolName === "tunnel.open") {
          const res = agentTunnels.openTunnel({
            tunnelId: String(parsed["tunnelId"]),
            targetHost: parsed["targetHost"],
            targetPort: parsed["targetPort"],
            ttlMinutes: parsed["ttlMinutes"],
          });
          relay.handleAgentResponse(device.id, {
            requestId,
            allowed: res.ok,
            reason: res.ok ? "permitted" : res.reason,
            ...(res.ok ? { output: JSON.stringify(res) } : {}),
            redactedCount: 0,
          });
        } else if (payload.toolName === "tunnel.probe") {
          void probeLoopbackTcpPort(parsed["targetHost"], parsed["targetPort"]).then((probe) => {
            relay.handleAgentResponse(device.id, {
              requestId,
              allowed: probe.ok,
              reason: probe.ok ? "permitted" : probe.error ?? "probe-failed",
              output: JSON.stringify(probe),
              redactedCount: 0,
            });
          });
        } else if (payload.toolName === "tunnel.close") {
          const closed = agentTunnels.closeTunnel(String(parsed["tunnelId"]));
          relay.handleAgentResponse(device.id, {
            requestId,
            allowed: true,
            reason: "permitted",
            output: JSON.stringify({ ok: true, closed }),
            redactedCount: 0,
          });
        }
        return;
      }

      if (
        (msg.type === "tunnel_stream_open" ||
          msg.type === "tunnel_stream_data" ||
          msg.type === "tunnel_stream_close") &&
        msg.tunnelId &&
        msg.streamId
      ) {
        agentTunnels.handleStreamFrame(
          msg as Parameters<AgentTunnelManager["handleStreamFrame"]>[0],
          (outbound: TunnelStreamOutboundFrame) => {
            relay.handleTunnelStreamMessage(device.id, outbound);
          },
        );
      }
    }),
  } as unknown as WebSocket;

  relay.registerAgentSocket(device.id, "user-tun-test", socket);
  return { relay, agentTunnels, socket };
}

describe("TunnelBrokerService", () => {
  it("forwards loopback TCP bytes end-to-end, tracks byte counters, probes, and tears down cleanly", async () => {
    const echoPort = await startTcpEchoServer();
    const uid = "user-tun-test";
    const now = new Date().toISOString();

    await db
      .insert(users)
      .values({ uid, email: `${uid}@example.com` })
      .onConflictDoNothing();

    await db
      .insert(devices)
      .values({
        id: "dev-tun-1",
        userUid: uid,
        name: "Tunnel Node",
        hostname: "tunnel.local",
        platform: "linux",
        status: "online",
        agentVersion: "1.0.0",
        region: "local",
        lastHeartbeatAt: now,
        enrolledAt: now,
        activeSessionsCount: 0,
        policyMode: "read-only",
        shellEnabled: false,
        allowedPaths: [],
        blockedCommands: [],
        requireApprovalFor: [],
      })
      .onConflictDoNothing();

    const device: DeviceRecord = {
      id: "dev-tun-1",
      name: "Tunnel Node",
      hostname: "tunnel.local",
      platform: "linux",
      status: "online",
      agentVersion: "1.0.0",
      region: "local",
      lastHeartbeatAt: now,
      enrolledAt: now,
      activeSessionsCount: 0,
      trustLevel: 3,
      policy: {
        mode: "read-only",
        shellEnabled: false,
        allowedPaths: [],
        blockedCommands: [],
        requireApprovalFor: [],
      },
    };

    const { relay, socket } = createBridgedAgentPair(device);

    const openRes = await openLocalTunnelBroker({
      uid,
      actor: "test-actor",
      device,
      relay,
      localPort: 0,
      remotePort: echoPort,
      ttlMinutes: 15,
    });
    expect(openRes.ok).toBe(true);
    if (!openRes.ok) return;

    expect(openRes.targetReachable).toBe(true);
    expect(openRes.tunnel.localPort).toBeGreaterThanOrEqual(1024);
    expect(openRes.tunnel.remoteHost).toBe("127.0.0.1");
    expect(getLiveTunnelBrokerCount()).toBe(1);

    // A relay outage must not expire the broker; a replacement socket must
    // re-register the same tunnel with the agent before traffic is accepted.
    // Remove and re-register the same test socket to exercise relay lifecycle.
    relay.unregisterAgentSocket(device.id, socket);
    const offlineStatus = await getTunnelStatusDetails(uid, openRes.tunnel.id);
    expect(offlineStatus?.runtime.listening).toBe(false);
    expect(getLiveTunnelBrokerCount()).toBe(1);

    const rejectedDuringOutage = await new Promise<boolean>((resolve) => {
      const client = net.connect({ host: "127.0.0.1", port: openRes.tunnel.localPort });
      let settled = false;
      const finish = (rejected: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        client.destroy();
        resolve(rejected);
      };
      const timeout = setTimeout(() => finish(false), 500);
      client.once("connect", () => {
        // The TCP handshake may complete before the broker immediately
        // destroys the socket while the agent is offline.
        client.once("close", () => finish(true));
        client.once("data", () => finish(false));
      });
      client.once("error", () => finish(true));
    });
    expect(rejectedDuringOutage).toBe(true);
    expect(getLiveTunnelBrokerCount()).toBe(1);

    relay.registerAgentSocket(device.id, uid, socket);
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const recovered = await getTunnelStatusDetails(uid, openRes.tunnel.id);
      if (recovered?.runtime.listening) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const recoveredStatus = await getTunnelStatusDetails(uid, openRes.tunnel.id);
    expect(recoveredStatus?.runtime.listening).toBe(true);

    // Connect a real TCP client to 127.0.0.1:<assignedLocalPort> and verify round-trip echo
    const echoed = await new Promise<string>((resolve, reject) => {
      const client = net.connect({ host: "127.0.0.1", port: openRes.tunnel.localPort }, () => {
        client.write("hello-myshell-tunnel");
      });
      client.once("data", (chunk) => {
        const text = chunk.toString("utf8");
        client.end();
        resolve(text);
      });
      client.once("error", reject);
    });
    expect(echoed).toBe("hello-myshell-tunnel");

    await new Promise((r) => setTimeout(r, 40));

    const status = await getTunnelStatusDetails(uid, openRes.tunnel.id);
    expect(status?.runtime.listening).toBe(true);
    expect(status?.tunnel.bytesForwarded).toBeGreaterThan(0);

    const probe = await probeTunnelTarget({ uid, tunnelId: openRes.tunnel.id, relay, device });
    expect(probe.ok).toBe(true);
    if (probe.ok) expect(probe.reachable).toBe(true);

    // Simulate expired TTL timestamp and sweep stale tunnels
    await db
      .update(activeTunnels)
      .set({ expiresAt: new Date(Date.now() - 5_000).toISOString() })
      .where(eq(activeTunnels.id, openRes.tunnel.id));

    const expiredCount = await expireStaleTunnels(relay);
    expect(expiredCount).toBe(1);
    expect(getLiveTunnelBrokerCount()).toBe(0);

    const after = await getTunnelStatusDetails(uid, openRes.tunnel.id);
    expect(after?.tunnel.status).toBe("expired");
    expect(after?.runtime.listening).toBe(false);

    // Re-open & close explicitly
    const openRes2 = await openLocalTunnelBroker({
      uid,
      actor: "test-actor",
      device,
      relay,
      localPort: 0,
      remotePort: echoPort,
      ttlMinutes: 10,
    });
    expect(openRes2.ok).toBe(true);
    if (openRes2.ok) {
      const closed = await closeTunnelBroker(uid, openRes2.tunnel.id, relay);
      expect(closed?.status).toBe("closed");
      expect(getLiveTunnelBrokerCount()).toBe(0);
    }
  });
});


async function createRestoreFixture(suffix: string, localPort: number) {
  const uid = `user-restore-${suffix}`;
  const deviceId = `dev-restore-${suffix}`;
  const now = new Date().toISOString();
  await db.insert(users).values({ uid, email: `${uid}@example.com` }).onConflictDoNothing();
  await db.insert(devices).values({
    id: deviceId,
    userUid: uid,
    name: "Restore Node",
    hostname: "restore.local",
    platform: "linux",
    status: "online",
    agentVersion: "1.0.0",
    region: "local",
    lastHeartbeatAt: now,
    enrolledAt: now,
    activeSessionsCount: 0,
    policyMode: "read-only",
    shellEnabled: false,
    allowedPaths: [],
    blockedCommands: [],
    requireApprovalFor: [],
  }).onConflictDoNothing();

  const device: DeviceRecord = {
    id: deviceId,
    name: "Restore Node",
    hostname: "restore.local",
    platform: "linux",
    status: "online",
    agentVersion: "1.0.0",
    region: "local",
    lastHeartbeatAt: now,
    enrolledAt: now,
    activeSessionsCount: 0,
    trustLevel: 3,
    policy: {
      mode: "read-only",
      shellEnabled: false,
      allowedPaths: [],
      blockedCommands: [],
      requireApprovalFor: [],
    },
  };
  const recordId = `tun-restore-${suffix}`;
  await db.insert(activeTunnels).values({
    id: recordId,
    userUid: uid,
    deviceId,
    deviceName: device.name,
    localPort,
    remoteHost: "127.0.0.1",
    remotePort: 43210,
    protocol: "local",
    status: "active",
    ttlMinutes: 10,
    expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    bytesForwarded: 123,
    activeConnections: 0,
    lastActivityAt: now,
    errorMessage: null,
    createdByActor: "restore-test",
    createdAt: now,
    closedAt: null,
  });
  const [record] = await db.select().from(activeTunnels).where(eq(activeTunnels.id, recordId)).limit(1);
  if (!record) throw new Error("failed-to-create-restore-record");
  return { uid, device, record };
}

describe("TunnelBrokerService startup recovery", () => {
  it("restores an offline tunnel idempotently and preserves its persisted identity", async () => {
    const portServer = net.createServer();
    await new Promise<void>((resolve, reject) => {
      portServer.once("error", reject);
      portServer.listen(0, "127.0.0.1", () => resolve());
    });
    const address = portServer.address();
    if (!address || typeof address === "string") throw new Error("missing reserved port");
    const localPort = address.port;
    await new Promise<void>((resolve) => portServer.close(() => resolve()));

    const { uid, device, record } = await createRestoreFixture("offline", localPort);
    const relay = new RelayCoordinator();
    const first = await restoreLocalTunnelBroker({ record, device, relay });
    expect(first).toEqual({ ok: true });
    expect(getLiveTunnelBrokerCount()).toBe(1);

    const second = await restoreLocalTunnelBroker({ record, device, relay });
    expect(second).toEqual({ ok: true });
    expect(getLiveTunnelBrokerCount()).toBe(1);

    const status = await getTunnelStatusDetails(uid, record.id);
    expect(status?.runtime.listening).toBe(false);
    expect(status?.tunnel.id).toBe(record.id);
    expect(status?.tunnel.localPort).toBe(localPort);
    expect(status?.tunnel.bytesForwarded).toBe(123);
    await closeTunnelBroker(uid, record.id, relay);
  });


  it("re-registers an online agent before marking a restored tunnel ready", async () => {
    const portServer = net.createServer();
    await new Promise<void>((resolve, reject) => {
      portServer.once("error", reject);
      portServer.listen(0, "127.0.0.1", () => resolve());
    });
    const address = portServer.address();
    if (!address || typeof address === "string") throw new Error("missing reserved port");
    const localPort = address.port;
    await new Promise<void>((resolve) => portServer.close(() => resolve()));

    const { uid, device, record } = await createRestoreFixture("online", localPort);
    const { relay } = createBridgedAgentPair(device);
    const result = await restoreLocalTunnelBroker({ record, device, relay });
    expect(result).toEqual({ ok: true });
    expect(getLiveTunnelBrokerCount()).toBe(1);

    const status = await getTunnelStatusDetails(uid, record.id);
    expect(status?.runtime.listening).toBe(true);
    expect(status?.tunnel.id).toBe(record.id);
    expect(status?.tunnel.localPort).toBe(localPort);
    await closeTunnelBroker(uid, record.id, relay);
  });

  it("reports a persisted local-port conflict without replacing the tunnel record", async () => {
    const blocker = net.createServer();
    await new Promise<void>((resolve, reject) => {
      blocker.once("error", reject);
      blocker.listen(0, "127.0.0.1", () => resolve());
    });
    openServers.push(blocker);
    const address = blocker.address();
    if (!address || typeof address === "string") throw new Error("missing blocked port");

    const { record, device } = await createRestoreFixture("port-conflict", address.port);
    const relay = new RelayCoordinator();
    const result = await restoreLocalTunnelBroker({ record, device, relay });
    expect(result).toEqual({ ok: false, error: "local-port-in-use" });
    expect(getLiveTunnelBrokerCount()).toBe(0);
    const [persisted] = await db.select().from(activeTunnels).where(eq(activeTunnels.id, record.id)).limit(1);
    expect(persisted?.status).toBe("active");
    expect(persisted?.localPort).toBe(address.port);
  });

  it("refuses to restore expired persisted tunnel records", async () => {
    const { record, device } = await createRestoreFixture("expired", 0);
    await db.update(activeTunnels).set({
      expiresAt: new Date(Date.now() - 1_000).toISOString(),
    }).where(eq(activeTunnels.id, record.id));
    const relay = new RelayCoordinator();
    const result = await restoreLocalTunnelBroker({
      record: { ...record, expiresAt: new Date(Date.now() - 1_000).toISOString() },
      device,
      relay,
    });
    expect(result).toEqual({ ok: false, error: "tunnel-not-restorable" });
    expect(getLiveTunnelBrokerCount()).toBe(0);
  });
});
