import { spawnSync } from "node:child_process";

const apiUrl = process.env.MYSHELL_HEALTH_URL ?? "http://127.0.0.1:3000/v1/health";
const apiResponse = await fetch(apiUrl, { signal: AbortSignal.timeout(3_000) });
if (!apiResponse.ok) throw new Error(`MyShell API health failed: HTTP ${apiResponse.status}`);
const api = await apiResponse.json();
if (api.status !== "ok") throw new Error("MyShell API health payload is not healthy.");

const browser = spawnSync(process.execPath, ["scripts/smoke-browser-mcp.mjs"], {
  env: process.env,
  encoding: "utf8",
  timeout: 12_000,
  stdio: "inherit",
});
if (browser.error) throw browser.error;
if (browser.status !== 0) {
  throw new Error(`Browser MCP protocol health check failed (status=${String(browser.status)}, signal=${String(browser.signal)}).`);
}
