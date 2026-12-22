import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DevicePolicyConfig } from "@myshell/contracts";
import {
  closeAllBrowserSessions,
  executePlaywrightOperation,
  validateBrowserUrl,
} from "./browser.js";

const restrictedPolicy: DevicePolicyConfig = {
  mode: "restricted",
  shellEnabled: false,
  allowedPaths: ["/tmp/myshell-browser-test"],
  blockedCommands: ["rm"],
  requireApprovalFor: ["write", "destructive", "privileged"],
};

describe("Playwright Browser Automation Runtime", () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
<html>
  <head><title>MyShell Playwright Target</title></head>
  <body>
    <h1>Device Status Ready</h1>
    <input id="note" type="text" />
    <button id="apply" type="button" onclick="document.getElementById('out').textContent = document.getElementById('note').value">Apply</button>
    <div id="out">initial</div>
  </body>
</html>`);
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    delete process.env["MYSHELL_ALLOW_LOCAL_BROWSER"];
    await closeAllBrowserSessions();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("blocks SSRF, metadata, and non-http(s) URL schemes by default", () => {
    delete process.env["MYSHELL_ALLOW_LOCAL_BROWSER"];
    expect(validateBrowserUrl("file:///etc/passwd")).toEqual({
      ok: false,
      reason: "disallowed-url-scheme",
    });
    expect(validateBrowserUrl("javascript:alert(1)")).toEqual({
      ok: false,
      reason: "disallowed-url-scheme",
    });
    expect(validateBrowserUrl("http://169.254.169.254/latest/meta-data")).toEqual({
      ok: false,
      reason: "ssrf-blocked-host",
    });
    expect(validateBrowserUrl("http://127.0.0.1:3000")).toEqual({
      ok: false,
      reason: "ssrf-blocked-host",
    });
    expect(validateBrowserUrl("https://example.com/status")).toEqual({
      ok: true,
      url: "https://example.com/status",
    });
  });

  it("navigates, fills, clicks, extracts DOM, and captures PNG screenshot via real Chromium", async () => {
    process.env["MYSHELL_ALLOW_LOCAL_BROWSER"] = "true";

    const nav = await executePlaywrightOperation({
      toolName: "browser.navigate",
      url: baseUrl,
      sessionId: "test-session",
      policy: restrictedPolicy,
    });
    expect(nav.allowed).toBe(true);
    expect(nav.output).toContain("MyShell Playwright Target");

    const typed = await executePlaywrightOperation({
      toolName: "browser.type",
      selector: "#note",
      text: "verified-by-playwright",
      sessionId: "test-session",
      policy: restrictedPolicy,
    });
    expect(typed.allowed).toBe(true);

    const clicked = await executePlaywrightOperation({
      toolName: "browser.click",
      selector: "#apply",
      sessionId: "test-session",
      policy: restrictedPolicy,
    });
    expect(clicked.allowed).toBe(true);

    const extracted = await executePlaywrightOperation({
      toolName: "browser.extract",
      selector: "#out",
      sessionId: "test-session",
      policy: restrictedPolicy,
    });
    expect(extracted.allowed).toBe(true);
    expect(extracted.output).toContain("verified-by-playwright");

    const shot = await executePlaywrightOperation({
      toolName: "browser.screenshot",
      sessionId: "test-session",
      policy: restrictedPolicy,
    });
    expect(shot.allowed).toBe(true);
    expect(shot.imageMimeType).toBe("image/png");
    expect(typeof shot.imageBase64).toBe("string");
    expect((shot.imageBase64 ?? "").length).toBeGreaterThan(200);
  }, 20_000);
});
