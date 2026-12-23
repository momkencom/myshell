import { spawn } from "node:child_process";

const browserArgs = [
  "--headless",
  "--browser=chromium",
  "--host=127.0.0.1",
  "--port=8931",
  "--allowed-hosts=localhost,127.0.0.1",
];

let stopping = false;
let browserProcess;
let restartTimer;
let forceStopTimer;
let backendExited = false;
let browserExited = true;

function isRunning(child) {
  return Boolean(child) && child.exitCode === null && child.signalCode === null;
}

function signalIfRunning(child, signal) {
  if (!isRunning(child)) return false;
  return child.kill(signal);
}

function clearForceStopWhenFinished() {
  if (backendExited && browserExited && forceStopTimer) {
    clearTimeout(forceStopTimer);
    forceStopTimer = undefined;
  }
}

function scheduleBrowserRestart() {
  if (stopping || restartTimer) return;
  restartTimer = setTimeout(() => {
    restartTimer = undefined;
    startBrowserMcp();
  }, 5_000);
  restartTimer.unref();
}

function startBrowserMcp() {
  if (stopping) return;
  let child;
  try {
    child = spawn("playwright-mcp", browserArgs, {
      env: process.env,
      stdio: "inherit",
    });
  } catch (error) {
    console.error("Unable to start Browser MCP:", error instanceof Error ? error.message : String(error));
    scheduleBrowserRestart();
    return;
  }

  browserProcess = child;
  browserExited = false;
  child.once("error", (error) => {
    console.error("Browser MCP process error:", error.message);
  });
  child.once("close", (code, signal) => {
    browserExited = true;
    if (browserProcess === child) browserProcess = undefined;
    clearForceStopWhenFinished();
    if (stopping) return;
    console.error(
      `Browser MCP exited (code=${String(code)}, signal=${String(signal)}); restarting in 5 seconds`,
    );
    scheduleBrowserRestart();
  });
}

const backend = spawn("./node_modules/.bin/tsx", ["server.ts"], {
  env: process.env,
  stdio: "inherit",
});

backend.once("error", (error) => {
  console.error("MyShell backend process error:", error.message);
  process.exitCode = 1;
  stop("SIGTERM");
});

backend.once("close", (code, signal) => {
  backendExited = true;
  if (!stopping) stop("SIGTERM");
  process.exitCode = code ?? (signal ? 1 : 0);
  clearForceStopWhenFinished();
});

function stop(signal) {
  if (stopping) return;
  stopping = true;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = undefined;
  }

  signalIfRunning(browserProcess, signal);
  signalIfRunning(backend, signal);

  forceStopTimer = setTimeout(() => {
    // ChildProcess.killed only means a signal was sent; exitCode/signalCode
    // are the authoritative indicators that the process has actually exited.
    signalIfRunning(browserProcess, "SIGKILL");
    signalIfRunning(backend, "SIGKILL");
    clearForceStopWhenFinished();
  }, 10_000);
  forceStopTimer.unref();
}

process.on("SIGTERM", () => stop("SIGTERM"));
process.on("SIGINT", () => stop("SIGINT"));

startBrowserMcp();
