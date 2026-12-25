import http from "node:http";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mountAgentInstallerRoutes, renderRemoteLinuxInstallerScript } from "./agent-installer.js";

let server: http.Server;
let baseUrl = "";

beforeAll(async () => {
  const app = express();
  mountAgentInstallerRoutes(app);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("failed-to-bind");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

describe("agent-installer routes", () => {
  it("renders installer script safely and sanitizes invalid origins", () => {
    const valid = renderRemoteLinuxInstallerScript("https://shell.momken.com/");
    expect(valid).toContain('DEFAULT_SERVER_URL="https://shell.momken.com"');
    expect(valid).toContain("SHA256SUMS.txt");
    expect(valid).toContain("go build");

    const sanitized = renderRemoteLinuxInstallerScript('https://evil.example";id #');
    expect(sanitized).toContain('DEFAULT_SERVER_URL="https://shell.momken.com"');
    expect(sanitized).not.toContain('evil.example"');
  });

  it("serves GET /install/remote-linux.sh with shellscript content type and safe headers", async () => {
    const res = await fetch(`${baseUrl}/install/remote-linux.sh`, {
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "shell.momken.com",
      },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/x-shellscript");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const text = await res.text();
    expect(text).toContain("https://shell.momken.com");
    expect(text).toContain("--verify-device");
    expect(text).toContain("--setup-key");
  });

  it("rejects unknown or traversal release artifacts with 404", async () => {
    const unknown = await fetch(`${baseUrl}/install/releases/not-a-real-binary`);
    expect(unknown.status).toBe(404);

    const traversal = await fetch(`${baseUrl}/install/releases/..%2F..%2Fetc%2Fpasswd`);
    expect(traversal.status).toBe(404);
  });

  it("streams the Go agent source tarball", async () => {
    const res = await fetch(`${baseUrl}/install/releases/myshell-agent-go-src.tar.gz`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/gzip");
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.length).toBeGreaterThan(100);
    // gzip magic bytes
    expect(buf[0]).toBe(0x1f);
    expect(buf[1]).toBe(0x8b);
  });
});
