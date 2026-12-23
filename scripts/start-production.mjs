import { spawn, type ChildProcess } from "node:child_process";

const browserArgs = [
  "--headless",
  "--browser=chromium",
  "--host=127.0.0.1",
  "--port=8931",
  "--allowed-hosts=localhost",
];

let stopping = false;
let browserProcess: ChildProcess | undefined;
let restartTimer: NodeJS.Timeout | undefined;
let forceStopTimer: NodeJS.Timeout | undefined;

function startBrowserMcp() {
  if (stopping) return;
  const child = spawn("playwright-mcp", browserArgs, {
    env: process.env,
    stdio: "inherit",
  });
  browserProcess = child;
  child.once("error", (error) => {
    console.error("Browser MCP process error:", error.message);
  });
  child.once("close", (code, signal) => {
    if (browserProcess === child) browserProcess = undefined;
    if (stopping) return;
    console.error(
      `Browser MCP exited (code=${String(code)}, signal=${String(signal)}); restarting in 5 seconds`,
    );
    restartTimer = setTimeout(startBrowserMcp, 5_000);
    restartTimer.unref();
  });
}

const backend = spawn("./node_modules/.bin/tsx", ["server.ts"], {
  env: process.env,
  stdio: "inherit",
});

function stop(signal: NodeJS.Signals) {
  if (stopping) return;
  stopping = true;
  if (restartTimer) clearTimeout(restartTimer);
  browserProcess?.kill(signal);
  if (!backend.killed) backend.kill(signal);
  forceStopTimer = setTimeout(() => {
    browserProcess?.kill("SIGKILL");
    if (!backend.killed) backend.kill("SIGKILL");
  }, 10_000);
  forceStopTimer.unref();
}

process.on("SIGTERM", () => stop("SIGTERM"));
process.on("SIGINT", () => stop("SIGINT"));

backend.once("error", (error) => {
  console.error("MyShell backend process error:", error.message);
  stop("SIGTERM");
  process.exitCode = 1;
});
backend.once("close", (code, signal) => {
  if (forceStopTimer) clearTimeout(forceStopTimer);
  if (!stopping) stop("SIGTERM");
  process.exitCode = code ?? (signal ? 1 : 0);
});

startBrowserMcp();
