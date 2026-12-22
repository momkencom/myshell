import "reflect-metadata";
import { fork, type ChildProcess } from "node:child_process";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import type { Duplex } from "node:stream";
import express from "express";
import next from "next";
import { WebSocketServer } from "ws";
import type { LiveAgentResponsePayload } from "@myshell/relay";
import {
  buildPowerShellInstallScript,
  buildStandaloneAgentBundle,
  buildUnixInstallScript,
  sha256Hex,
  resolvePublicOrigin,
} from "./apps/api/src/agent-bundle.js";
import { HostDeviceService, mountNestApi, MyShellStore } from "./apps/api/src/server.js";
import {
  consumeAppOAuthState,
  OAUTH_CALLBACK_PATH,
  OAUTH_STATE_COOKIE_NAME,
  parseCookieHeader,
  renderOAuthCallbackHtml,
} from "./apps/api/src/services/app-oauth.js";
import {
  completeSocialLoginCallback,
  consumeSocialAuthState,
  renderSocialAuthCallbackHtml,
  SOCIAL_CALLBACK_PATH,
  SOCIAL_STATE_COOKIE_NAME,
} from "./apps/api/src/auth/social-auth.js";
import { createMcpHttpHandler, MCP_ENDPOINT } from "./apps/mcp/src/index.js";

const HOST = "0.0.0.0";
const PORT = 3000;
const dev = process.env.NODE_ENV !== "production";

function startAdminChildServer(): Promise<{ port: number; child: ChildProcess }> {
  return new Promise((resolve, reject) => {
    const childPath = path.resolve(process.cwd(), "apps/admin/server-child.mjs");
    const child = fork(childPath, [], {
      execArgv: [],
      env: { ...process.env },
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });

    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGTERM");
      reject(new Error("Timed out waiting for admin Next.js child server"));
    }, 60_000);
    timeout.unref();

    child.on("message", (msg: unknown) => {
      if (settled || typeof msg !== "object" || msg === null) return;
      const record = msg as { type?: string; port?: number; message?: string };
      if (record.type === "ready" && typeof record.port === "number" && record.port > 0) {
        settled = true;
        clearTimeout(timeout);
        resolve({ port: record.port, child });
      } else if (record.type === "error") {
        settled = true;
        clearTimeout(timeout);
        reject(new Error(record.message || "Admin Next.js child server failed"));
      }
    });

    child.once("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(err);
    });

    child.once("exit", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(new Error(`Admin Next.js child exited unexpectedly (code=${code}, signal=${signal})`));
    });
  });
}

function proxyHttpToAdmin(
  adminPort: number,
  req: express.Request,
  res: express.Response,
) {
  const upstreamPath = req.originalUrl || req.url || "/admin";
  const proxyReq = http.request(
    {
      hostname: "127.0.0.1",
      port: adminPort,
      path: upstreamPath,
      method: req.method,
      headers: { ...req.headers },
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
      proxyRes.pipe(res);
    },
  );

  proxyReq.on("error", (err) => {
    if (!res.headersSent) {
      res.status(502).json({ error: "admin-upstream-unavailable", message: err.message });
    } else {
      res.destroy();
    }
  });

  res.on("close", () => {
    if (!res.writableEnded) {
      proxyReq.destroy();
    }
  });

  req.pipe(proxyReq);
}

function proxyUpgradeToAdmin(
  adminPort: number,
  req: http.IncomingMessage,
  socket: Duplex,
  head: Buffer,
) {
  const upstream = net.connect(adminPort, "127.0.0.1", () => {
    let rawRequest = `${req.method ?? "GET"} ${req.url ?? "/admin"} HTTP/${req.httpVersion}\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      rawRequest += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    }
    rawRequest += "\r\n";
    upstream.write(rawRequest);
    if (head.length > 0) {
      upstream.write(head);
    }
    upstream.pipe(socket);
    socket.pipe(upstream);
  });

  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
}

async function bootstrap() {
  const nextApp = next({
    dev,
    dir: path.resolve(process.cwd(), "apps/web"),
  });
  const nextHandler = nextApp.getRequestHandler();

  const [, adminRuntime] = await Promise.all([
    nextApp.prepare(),
    startAdminChildServer(),
  ]);
  const adminPort = adminRuntime.port;
  const adminChild = adminRuntime.child;

  const cleanupAdminChild = () => {
    if (!adminChild.killed) {
      adminChild.kill("SIGTERM");
    }
  };
  process.on("exit", cleanupAdminChild);

  const nextUpgradeHandler = nextApp.getUpgradeHandler();

  const apiApp = express();
  apiApp.use(express.urlencoded({ extended: false }));
  const nestApp = await mountNestApi(apiApp);
  const store = nestApp.get(MyShellStore);
  const hostDeviceService = nestApp.get(HostDeviceService);
  process.on("exit", () => hostDeviceService.stopLocalClient());

  const mcpApp = express();
  mcpApp.use(express.json({ limit: "64kb" }));
  const mcpHandler = createMcpHttpHandler(store);
  mcpApp.all("/", mcpHandler);
  mcpApp.all("/gw/:slug", mcpHandler);

  const rootApp = express();
  // CRITICAL: Nginx terminates TLS and forwards X-Forwarded-Proto: https.
  rootApp.set("trust proxy", 1);

  // Dynamic 3P OAuth 2.0 popup callback handler (both with and without trailing slash)
  rootApp.get([OAUTH_CALLBACK_PATH, `${OAUTH_CALLBACK_PATH}/`], async (req, res) => {
    const error = typeof req.query["error"] === "string" ? req.query["error"] : undefined;
    const errorDesc =
      typeof req.query["error_description"] === "string" ? req.query["error_description"] : undefined;
    const code = typeof req.query["code"] === "string" ? req.query["code"] : undefined;
    const installationId =
      typeof req.query["installation_id"] === "string" ? req.query["installation_id"].trim() : undefined;
    const setupAction =
      typeof req.query["setup_action"] === "string" ? req.query["setup_action"].trim() : undefined;
    const state = typeof req.query["state"] === "string" ? req.query["state"] : undefined;
    const cookieNonce = parseCookieHeader(req.headers.cookie, OAUTH_STATE_COOKIE_NAME);

    res.clearCookie(OAUTH_STATE_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      path: OAUTH_CALLBACK_PATH,
    });

    if (error) {
      res
        .status(400)
        .type("html")
        .send(renderOAuthCallbackHtml(false, { error: errorDesc || error }));
      return;
    }

    const pending = consumeAppOAuthState(state, cookieNonce);
    if (!pending || (!code && !installationId)) {
      res
        .status(400)
        .type("html")
        .send(renderOAuthCallbackHtml(false, { error: "Invalid or expired OAuth state. Please try connecting again." }));
      return;
    }

    try {
      const completed =
        installationId && /^\d{1,20}$/.test(installationId)
          ? await store.completeGitHubAppInstallationCallback({
              userUid: pending.userUid,
              appId: pending.appId,
              installationId,
              ...(setupAction ? { setupAction } : {}),
            })
          : await store.completeAppOAuthCallback({
              userUid: pending.userUid,
              appId: pending.appId,
              code: code ?? "",
              ...(pending.codeVerifier ? { codeVerifier: pending.codeVerifier } : {}),
            });
      if (!completed.ok) {
        res
          .status(400)
          .type("html")
          .send(renderOAuthCallbackHtml(false, { appId: pending.appId, error: completed.error }));
        return;
      }
      res
        .status(200)
        .type("html")
        .send(
          renderOAuthCallbackHtml(true, {
            appId: pending.appId,
            accountLabel: completed.account.accountLabel,
          }),
        );
    } catch (err) {
      console.error("OAuth callback error:", err);
      const message = err instanceof Error ? err.message : "OAuth token exchange failed";
      // Never return 502/503/504 from /auth/callback (Nginx intercepts them with warmup.html)
      res
        .status(500)
        .type("html")
        .send(renderOAuthCallbackHtml(false, { appId: pending.appId, error: message }));
    }
  });

  // Platform identity OAuth 2.0 popup login callback (GitHub & Google)
  rootApp.get([SOCIAL_CALLBACK_PATH, `${SOCIAL_CALLBACK_PATH}/`], async (req, res) => {
    const error = typeof req.query["error"] === "string" ? req.query["error"] : undefined;
    const errorDesc =
      typeof req.query["error_description"] === "string" ? req.query["error_description"] : undefined;
    const code = typeof req.query["code"] === "string" ? req.query["code"] : undefined;
    const state = typeof req.query["state"] === "string" ? req.query["state"] : undefined;
    const cookieNonce = parseCookieHeader(req.headers.cookie, SOCIAL_STATE_COOKIE_NAME);

    res.clearCookie(SOCIAL_STATE_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      path: SOCIAL_CALLBACK_PATH,
    });

    if (error) {
      res
        .status(400)
        .type("html")
        .send(renderSocialAuthCallbackHtml(false, { error: errorDesc || error }));
      return;
    }

    const pending = consumeSocialAuthState(state, cookieNonce);
    if (!code || !pending) {
      res
        .status(400)
        .type("html")
        .send(renderSocialAuthCallbackHtml(false, { error: "Invalid or expired sign-in state." }));
      return;
    }

    try {
      const result = await completeSocialLoginCallback({
        provider: pending.provider,
        code,
        ...(pending.codeVerifier ? { codeVerifier: pending.codeVerifier } : {}),
      });
      const sessionCookieName = process.env["SESSION_COOKIE_NAME"] ?? "myshell_session";
      const forwardedProto = req.get("x-forwarded-proto")?.split(",")[0]?.trim();
      const isHttps = req.secure || req.protocol === "https" || forwardedProto === "https";
      res.cookie(sessionCookieName, result.sessionToken, {
        httpOnly: true,
        secure: isHttps || process.env["NODE_ENV"] === "production",
        sameSite: isHttps ? "none" : "lax",
        path: "/",
        maxAge: 30 * 24 * 60 * 60 * 1000,
      });
      res
        .status(200)
        .type("html")
        .send(renderSocialAuthCallbackHtml(true, { provider: pending.provider }));
    } catch (err) {
      console.error("Social auth callback error:", err);
      const message = err instanceof Error ? err.message : "Social sign-in failed";
      // Never return 502/503/504 (Nginx intercepts with warmup.html)
      res
        .status(500)
        .type("html")
        .send(renderSocialAuthCallbackHtml(false, { provider: pending.provider, error: message }));
    }
  });

  // Public HMAC-verified inbound webhook trigger endpoint
  rootApp.post(
    "/webhooks/apps/:triggerId",
    express.raw({ type: "*/*", limit: "256kb" }),
    async (req, res) => {
      const triggerId = String(req.params["triggerId"] || "").trim();
      if (!triggerId || !/^[a-zA-Z0-9_-]{4,64}$/.test(triggerId)) {
        res.status(400).json({ error: "invalid-trigger-id" });
        return;
      }
      const rawBody = Buffer.isBuffer(req.body)
        ? req.body.toString("utf8")
        : typeof req.body === "string"
          ? req.body
          : "";
      try {
        const result = await store.handleInboundAppWebhook(triggerId, rawBody, req.headers);
        res.status(result.status).json(result.body);
      } catch (err) {
        console.error("Webhook handler error:", err);
        res.status(500).json({ error: "webhook-processing-failed" });
      }
    },
  );

  rootApp.use(async (req, res, nextFn) => {
    const pathname = req.url.split("?")[0] ?? "/";
    if (pathname === "/.well-known/oauth-protected-resource" || pathname.startsWith("/.well-known/oauth-protected-resource/") || pathname === "/.well-known/oauth-authorization-server" || pathname === "/oauth/register" || pathname === "/oauth/authorize" || pathname === "/oauth/token" || pathname === "/v1" || pathname.startsWith("/v1/")) {
      return apiApp(req, res, nextFn);
    }

    if (pathname === "/agent.mjs" || pathname === "/agent.mjs.sha256") {
      try {
        const bundle = await buildStandaloneAgentBundle();
        if (pathname === "/agent.mjs.sha256") {
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.setHeader("Cache-Control", "public, max-age=60");
          return res.send(`${sha256Hex(bundle)}  agent.mjs\n`);
        }
        res.setHeader("Content-Type", "application/javascript; charset=utf-8");
        res.setHeader("Cache-Control", "public, max-age=60");
        return res.send(bundle);
      } catch (err) {
        console.error("Failed to build standalone agent bundle:", err);
        return res.status(500).json({ error: "agent-bundle-build-failed" });
      }
    }

    if (pathname === "/install.sh") {
      const serverUrl = resolvePublicOrigin(req.headers);
      res.setHeader("Content-Type", "text/x-shellscript; charset=utf-8");
      return res.send(buildUnixInstallScript(serverUrl));
    }

    if (pathname === "/install.ps1") {
      const serverUrl = resolvePublicOrigin(req.headers);
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      return res.send(buildPowerShellInstallScript(serverUrl));
    }
    const accept = typeof req.headers.accept === "string" ? req.headers.accept : "";
    const isNextMcpUiRequest =
      req.method === "GET" &&
      !req.headers.authorization &&
      (Boolean(req.headers.rsc) ||
        Boolean(req.headers["next-router-state-tree"]) ||
        accept.includes("text/html"));
    const isMcpGatewayRoute =
      pathname === MCP_ENDPOINT || /^\/mcp\/gw\/[a-zA-Z0-9_-]{2,48}$/.test(pathname);
    if (isMcpGatewayRoute && !isNextMcpUiRequest) {
      req.url = pathname === MCP_ENDPOINT ? "/" : pathname.slice(MCP_ENDPOINT.length);
      return mcpApp(req, res, nextFn);
    }
    if (pathname === "/admin" || pathname.startsWith("/admin/")) {
      return proxyHttpToAdmin(adminPort, req, res);
    }
    return nextHandler(req, res);
  });

  const server = http.createServer(rootApp);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1_048_576, perMessageDeflate: false });

  server.on("upgrade", async (req, socket, head) => {
    const pathname = (req.url ?? "/").split("?")[0] ?? "/";
    if (dev && pathname.startsWith("/admin/_next/")) {
      return proxyUpgradeToAdmin(adminPort, req, socket, head);
    }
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
        setTimeout(() => {
          void store.flushQueuedJobsForDevice(verified.deviceId).catch((err) => {
            console.error("Failed to flush queued jobs for device:", err);
          });
        }, 250);

        ws.on("message", (raw) => {
          try {
            const msg = JSON.parse(raw.toString()) as {
              type?: string;
              metrics?: unknown;
              payload?: LiveAgentResponsePayload;
            };
            if (msg.type === "heartbeat") {
              store.relay.touchAgentHeartbeat(verified.deviceId);
              void store.recordAgentHeartbeat(verified.deviceId, msg.metrics);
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
    void hostDeviceService
      .startAutoConnectIfEnrolled(PORT)
      .then((res) => {
        if (res.connected) {
          console.log(`Host device agent auto-connected (${res.deviceId})`);
        }
      })
      .catch((err) => {
        console.warn("Host device auto-connect skipped:", err);
      });
  });
}

bootstrap().catch((err) => {
  console.error("Failed to start MyShell unified server:", err);
  process.exit(1);
});
