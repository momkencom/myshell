import "reflect-metadata";
import http from "node:http";
import path from "node:path";
import express from "express";
import next from "next";
import { WebSocketServer } from "ws";
import type { LiveAgentResponsePayload } from "@myshell/relay";
import { mountNestApi, MyShellStore } from "./apps/api/src/server.js";
import { createMcpHttpHandler, MCP_ENDPOINT } from "./apps/mcp/src/index.js";

const HOST = "0.0.0.0";
const PORT = 3000;
const dev = process.env.NODE_ENV !== "production";

async function bootstrap() {
  const nextApp = next({
    dev,
    dir: path.resolve(process.cwd(), "apps/web"),
  });
  const nextHandler = nextApp.getRequestHandler();

  await nextApp.prepare();
  const nextUpgradeHandler = nextApp.getUpgradeHandler();

  const apiApp = express();
  apiApp.use(express.urlencoded({ extended: false }));
  const nestApp = await mountNestApi(apiApp);
  const store = nestApp.get(MyShellStore);

  const mcpApp = express();
  mcpApp.use(express.json({ limit: "64kb" }));
  mcpApp.all("/", createMcpHttpHandler(store));

  const rootApp = express();
  rootApp.use((req, res, nextFn) => {
    const pathname = req.url.split("?")[0] ?? "/";
    if (
      pathname === "/v1" ||
      pathname.startsWith("/v1/") ||
      pathname === "/.well-known/oauth-protected-resource" ||
      pathname === "/.well-known/oauth-authorization-server" ||
      pathname === "/oauth/register" ||
      pathname === "/oauth/authorize" ||
      pathname === "/oauth/token"
    ) {
      return apiApp(req, res, nextFn);
    }
    if (pathname === MCP_ENDPOINT) {
      req.url = "/";
      return mcpApp(req, res, nextFn);
    }
    return nextHandler(req, res);
  });

  const server = http.createServer(rootApp);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1_048_576, perMessageDeflate: false });

  server.on("upgrade", async (req, socket, head) => {
    const pathname = (req.url ?? "/").split("?")[0] ?? "/";
    if (dev && pathname.startsWith("/_next/")) {
      return nextUpgradeHandler(req, socket, head);
    }
    if (pathname !== "/ws/agent") {
      socket.destroy();
      return;
    }

    try {
      const authHeader = req.headers.authorization;
      const rawToken =
        typeof authHeader === "string" && authHeader.startsWith("Bearer ")
          ? authHeader.slice("Bearer ".length).trim()
          : "";
      const verified = await store.verifyAgentToken(rawToken);
      const declaredDeviceId = req.headers["x-myshell-device-id"];
      if (
        !verified ||
        (typeof declaredDeviceId === "string" && declaredDeviceId !== verified.deviceId)
      ) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        store.relay.registerAgentSocket(verified.deviceId, verified.userUid, ws);
        void store.recordAgentHeartbeat(verified.deviceId);

        ws.on("message", (raw) => {
          try {
            const msg = JSON.parse(raw.toString()) as {
              type?: string;
              payload?: LiveAgentResponsePayload;
            };
            if (msg.type === "heartbeat") {
              store.relay.touchAgentHeartbeat(verified.deviceId);
              void store.recordAgentHeartbeat(verified.deviceId);
              return;
            }
            if (msg.type === "result" && msg.payload?.requestId) {
              store.relay.handleAgentResponse(msg.payload);
            }
          } catch {
            // Ignore malformed agent message
          }
        });

        ws.on("close", () => {
          store.relay.unregisterAgentSocket(verified.deviceId, ws);
        });
        ws.on("error", () => {
          store.relay.unregisterAgentSocket(verified.deviceId, ws);
        });
      });
    } catch {
      socket.write("HTTP/1.1 500 Internal Server Error\r\nConnection: close\r\n\r\n");
      socket.destroy();
    }
  });

  server.listen(PORT, HOST, () => {
    console.log(
      `MyShell platform (${dev ? "dev" : "prod"}) listening on http://${HOST}:${PORT}`,
    );
  });
}

bootstrap().catch((err) => {
  console.error("Failed to start MyShell unified server:", err);
  process.exit(1);
});
