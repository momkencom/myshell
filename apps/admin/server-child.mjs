import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import next from "next";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dev = process.env.NODE_ENV !== "production";

async function startAdminServer() {
  const adminNextApp = next({
    dev,
    dir: __dirname,
  });

  await adminNextApp.prepare();
  const requestHandler = adminNextApp.getRequestHandler();
  const upgradeHandler = adminNextApp.getUpgradeHandler();

  const server = http.createServer((req, res) => {
    void requestHandler(req, res).catch((err) => {
      console.error("Admin Next.js request error:", err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end("Internal Server Error");
      }
    });
  });

  server.on("upgrade", (req, socket, head) => {
    void upgradeHandler(req, socket, head).catch(() => {
      socket.destroy();
    });
  });

  const shutdown = () => {
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 250).unref();
  };

  process.on("disconnect", shutdown);
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    if (!port) {
      process.send?.({ type: "error", message: "Admin server failed to bind ephemeral port" });
      process.exit(1);
    }
    process.send?.({ type: "ready", port });
  });
}

startAdminServer().catch((err) => {
  const message = err instanceof Error ? err.stack || err.message : String(err);
  console.error("Failed to start MyShell admin Next.js child server:", err);
  process.send?.({ type: "error", message });
  process.exit(1);
});
