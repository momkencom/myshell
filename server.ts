import "reflect-metadata";
import { fork, type ChildProcess } from "node:child_process";
import { createPublicKey, randomUUID, verify as cryptoVerify } from "node:crypto";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import type { Duplex } from "node:stream";
import express from "express";
import next from "next";
import { getResponseSecurityHeaders } from "./apps/api/src/security/http-headers.js";
import { computeEd25519Fingerprint, consumeChallenge, createDeviceKeyChallenge, getDevicePublicKey, getPendingChallenge } from "./packages/database/src/index.js";
import { isMcpReadOnlyMode, setMcpReadOnlyMode } from "./packages/security/src/index.js";
import { createMcpHttpHandler } from "./apps/api/src/mcp/mcp-http.handler.js";
import { RateLimitExceededError } from "./apps/api/src/auth/rate-limit.js";
import { enforceAgentWebSocketAuthRateLimit } from "./apps/api/src/devices/agent-websocket-rate-limit.js";
import { enforceAgentWebSocketProofRateLimit } from "./apps/api/src/devices/agent-websocket-proof-rate-limit.js";
import { mountAgentInstallerRoutes } from "./apps/api/src/devices/agent-installer.js";
import { WebSocketServer } from "ws";
import type { LiveAgentResponsePayload, TunnelStreamFrame } from "./packages/relay/src/index.js";
import { processDueBackupJobs } from "./apps/api/src/mcp/backup-runner.js";
import { closeAllTunnelBrokers, expireStaleTunnels } from "./apps/api/src/mcp/tunnel-broker.js";
import { HostDeviceService, mountNestApi, MyShellStore, TriggersService } from "./apps/api/src/server.js";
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

const HOST = "0.0.0.0";
const PORT = 3000;
const dev = process.env.NODE_ENV !== "production";
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function verifyAgentSocketProof(publicKeyBase64: string, messageBase64: string, signatureBase64: string): boolean {
  try {
    const publicBytes = Buffer.from(publicKeyBase64, "base64");
    const message = Buffer.from(messageBase64, "base64");
    const signature = Buffer.from(signatureBase64, "base64");
    if (publicBytes.length !== 32 || signature.length !== 64 || message.length === 0 || message.length > 4096) {
      return false;
    }
    const key = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, publicBytes]),
      format: "der",
      type: "spki",
    });
    return cryptoVerify(null, message, key, signature);
  } catch {
    return false;
  }
}

if (process.argv.includes("--readonly") || process.argv.includes("--read-only")) {
  process.env["MYSHELL_READONLY"] = "true";
  setMcpReadOnlyMode(true);
}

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
  const createNextApp = typeof next === "function" ? next : (next as unknown as { default: typeof next }).default;
  const nextApp = (createNextApp as unknown as (opts: unknown) => {
    prepare: () => Promise<void>;
    getRequestHandler: () => (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void>;
  })({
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
  const triggersService = nestApp.get(TriggersService);
  process.on("exit", () => {
    hostDeviceService.stopLocalClient();
    void closeAllTunnelBrokers();
  });

  const rootApp = express();
  // CRITICAL: Nginx terminates TLS and forwards X-Forwarded-Proto: https.
  rootApp.set("trust proxy", 1);
  rootApp.use((req, res, nextFn) => {
    const forwardedProto = req.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
    const secure = req.secure || req.protocol === "https" || forwardedProto === "https";
    for (const [name, value] of Object.entries(
      getResponseSecurityHeaders({
        production: process.env["NODE_ENV"] === "production",
        secure,
      }),
    )) {
      res.setHeader(name, value);
    }
    nextFn();
  });

  // Authenticated, tenant-scoped MCP Streamable HTTP endpoint (stateless POST).
  rootApp.use("/mcp", createMcpHttpHandler(store));

  // Hosted Go Connector Agent installer & verified release artifacts.
  mountAgentInstallerRoutes(rootApp);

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
      const storeAny = store as any;
      const completed =
        installationId && /^\d{1,20}$/.test(installationId) && typeof storeAny.completeGitHubAppInstallationCallback === "function"
          ? await storeAny.completeGitHubAppInstallationCallback({
              userUid: pending.userUid,
              appId: pending.appId,
              installationId,
              ...(setupAction ? { setupAction } : {}),
            })
          : typeof storeAny.completeAppOAuthCallback === "function"
            ? await storeAny.completeAppOAuthCallback({
                userUid: pending.userUid,
                appId: pending.appId,
                code: code ?? "",
                ...(pending.codeVerifier ? { codeVerifier: pending.codeVerifier } : {}),
              })
            : { ok: false, error: "OAuth app callback is not supported by store." };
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
        const result = await triggersService.handleInboundWebhook(
          triggerId,
          rawBody,
          req.headers as Record<string, string | string[] | undefined>,
        );
        res.status(result.status).json(result.body);
      } catch (err) {
        console.error("Webhook handler error:", err);
        res.status(500).json({ error: "webhook-processing-failed" });
      }
    },
  );

  rootApp.use(async (req, res, nextFn) => {
    const pathname = req.url.split("?")[0] ?? "/";
    if (pathname === "/.well-known/myshell-plugin.json" || pathname === "/.well-known/oauth-protected-resource" || pathname.startsWith("/.well-known/oauth-protected-resource/") || pathname === "/.well-known/oauth-authorization-server" || pathname === "/oauth/register" || pathname === "/oauth/authorize" || pathname === "/oauth/token" || pathname === "/v1" || pathname.startsWith("/v1/")) {
      return apiApp(req, res, nextFn);
    }

    if (pathname === "/admin" || pathname.startsWith("/admin/")) {
      return proxyHttpToAdmin(adminPort, req, res);
    }
    return nextHandler(req, res);
  });

  const server = http.createServer(rootApp);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8_388_608, perMessageDeflate: false });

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
      const forwardedFor = req.headers["x-forwarded-for"];
      const forwardedIps = typeof forwardedFor === "string" ? forwardedFor.split(",") : [];
      const sourceIp = forwardedIps.at(-1)?.trim() || req.socket.remoteAddress || "unknown";
      if (!verified) {
        try {
          enforceAgentWebSocketAuthRateLimit(sourceIp);
        } catch (error) {
          if (error instanceof RateLimitExceededError) {
            socket.write(
              `HTTP/1.1 429 Too Many Requests\r\nRetry-After: ${error.retryAfterSeconds}\r\nConnection: close\r\n\r\n`,
            );
            socket.destroy();
            return;
          }
          throw error;
        }
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      if (typeof declaredDeviceId === "string" && declaredDeviceId !== verified.deviceId) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      const headerAgentVersion =
        typeof req.headers["x-myshell-agent-version"] === "string"
          ? req.headers["x-myshell-agent-version"].trim()
          : undefined;

      wss.handleUpgrade(req, socket, head, (ws) => {
        const activateAuthenticatedSocket = () => {
          store.relay.registerAgentSocket(verified.deviceId, verified.userUid, ws);
          void store.recordAgentHeartbeat(verified.deviceId, undefined, headerAgentVersion);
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
                agentVersion?: unknown;
                payload?: LiveAgentResponsePayload;
                tunnelId?: string;
                streamId?: string;
                chunkBase64?: string;
                reason?: string;
                error?: string;
              };
              if (msg.type === "heartbeat") {
                store.relay.touchAgentHeartbeat(verified.deviceId);
                const heartbeatVersion =
                  typeof msg.agentVersion === "string" ? msg.agentVersion.trim() : headerAgentVersion;
                void store.recordAgentHeartbeat(verified.deviceId, msg.metrics, heartbeatVersion);
                return;
              }
              if (msg.type === "result" && msg.payload?.requestId) {
                store.relay.handleAgentResponse(verified.deviceId, msg.payload);
                return;
              }
              if (
                (msg.type === "tunnel_stream_ready" ||
                  msg.type === "tunnel_stream_data" ||
                  msg.type === "tunnel_stream_close" ||
                  msg.type === "tunnel_stream_error") &&
                typeof msg.tunnelId === "string" &&
                typeof msg.streamId === "string"
              ) {
                store.relay.handleTunnelStreamMessage(verified.deviceId, msg as TunnelStreamFrame);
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
        };

        const deviceKey = getDevicePublicKey(verified.deviceId);
        if (deviceKey?.status === "revoked") {
          ws.close(4403, "device-revoked");
          return;
        }
        if (!deviceKey?.publicKey) {
          if (process.env["MYSHELL_AGENT_WS_POP_REQUIRED"] === "true") {
            ws.close(4403, "device-proof-key-required");
            return;
          }
          // Explicit compatibility path for pre-key enrollments only. Devices
          // with a bound key always prove possession, regardless of client claims.
          ws.send(JSON.stringify({ type: "device_proof_not_required", reason: "legacy-device-key-unbound" }));
          activateAuthenticatedSocket();
          return;
        }

        const challenge = createDeviceKeyChallenge({
          deviceId: verified.deviceId,
          hostname: verified.deviceId,
          platform: "linux",
          publicKey: deviceKey.publicKey,
          publicKeyFingerprint: deviceKey.publicKeyFingerprint ?? computeEd25519Fingerprint(deviceKey.publicKey),
        });
        const connectionId = randomUUID();
        const proofMessage = Buffer.from(JSON.stringify({
          protocol: "myshell-agent-ws-pop-v1",
          audience: "myshell-agent-relay",
          deviceId: verified.deviceId,
          connectionId,
          challengeId: challenge.id,
          nonce: challenge.challengeNonce,
          expiresAt: challenge.expiresAt,
        })).toString("base64");

        let proofSettled = false;
        const proofTimeout = setTimeout(() => {
          if (proofSettled) return;
          proofSettled = true;
          consumeChallenge(challenge.id);
          ws.close(4408, "device-proof-timeout");
        }, 10_000);
        proofTimeout.unref();
        ws.once("close", () => {
          clearTimeout(proofTimeout);
          if (!proofSettled) {
            proofSettled = true;
            consumeChallenge(challenge.id);
          }
        });
        ws.send(JSON.stringify({
          type: "device_proof_challenge",
          challengeId: challenge.id,
          messageBase64: proofMessage,
          expiresAt: challenge.expiresAt,
        }));
        ws.once("message", (raw) => {
          if (proofSettled) return;

          const rejectProof = (reason: string, countFailure: boolean) => {
            proofSettled = true;
            clearTimeout(proofTimeout);
            consumeChallenge(challenge.id);
            if (countFailure) {
              try {
                enforceAgentWebSocketProofRateLimit(verified.deviceId, sourceIp);
              } catch (error) {
                if (error instanceof RateLimitExceededError) {
                  ws.close(4429, "device-proof-rate-limited");
                  return;
                }
                console.error("Agent WebSocket proof rate-limit enforcement failed:", error);
                ws.close(1011, "device-proof-unavailable");
                return;
              }
            }
            ws.close(4401, reason);
          };

          let response: {
            type?: string;
            challengeId?: string;
            signature?: string;
          };
          try {
            response = JSON.parse(raw.toString()) as typeof response;
          } catch {
            rejectProof("device-proof-malformed", Date.parse(challenge.expiresAt) > Date.now());
            return;
          }

          const pending = getPendingChallenge(challenge.id);
          const challengeUnexpired = Date.parse(challenge.expiresAt) > Date.now();
          const challengeBoundToDevice =
            pending?.deviceId === verified.deviceId &&
            pending.challengeNonce === challenge.challengeNonce;
          const valid = response.type === "device_proof" &&
            response.challengeId === challenge.id &&
            typeof response.signature === "string" &&
            pending?.status === "pending" &&
            challengeBoundToDevice &&
            challengeUnexpired &&
            verifyAgentSocketProof(deviceKey.publicKey!, proofMessage, response.signature);
          const consumed = consumeChallenge(challenge.id);
          if (!valid || !consumed) {
            proofSettled = true;
            clearTimeout(proofTimeout);
            if (challengeUnexpired) {
              try {
                enforceAgentWebSocketProofRateLimit(verified.deviceId, req.socket.remoteAddress ?? "");
              } catch (error) {
                if (error instanceof RateLimitExceededError) {
                  ws.close(4429, "device-proof-rate-limited");
                  return;
                }
                console.error("Agent WebSocket proof rate-limit enforcement failed:", error);
                ws.close(1011, "device-proof-unavailable");
                return;
              }
            }
            ws.close(4401, "device-proof-invalid");
            return;
          }
          proofSettled = true;
          clearTimeout(proofTimeout);
          ws.send(JSON.stringify({ type: "device_proof_ok", connectionId }));
          activateAuthenticatedSocket();
        });
      });
    } catch {
      socket.write("HTTP/1.1 500 Internal Server Error\r\nConnection: close\r\n\r\n");
      socket.destroy();
    }
  });

  server.listen(PORT, HOST, () => {
    console.log(
      `MyShell platform (${dev ? "dev" : "prod"}${isMcpReadOnlyMode() ? ", readonly" : ""}) listening on http://${HOST}:${PORT}`,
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
    const scheduleTimer = setInterval(() => {
      void store.processDueSchedules().catch((err) => {
        console.warn("Schedule tick skipped:", err);
      });
      void processDueBackupJobs(store).catch((err) => {
        console.warn("Backup job tick skipped:", err);
      });
      void expireStaleTunnels(store.relay).catch((err) => {
        console.warn("Tunnel expiry tick skipped:", err);
      });
      void triggersService.processDueRetries().catch((err) => {
        console.warn("Trigger retry tick skipped:", err);
      });
    }, 30_000);
    scheduleTimer.unref();
  });
}

bootstrap().catch((err) => {
  console.error("Failed to start MyShell unified server:", err);
  process.exit(1);
});
