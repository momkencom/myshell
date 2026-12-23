import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

function isRunning(child) {
  return Boolean(child) && child.exitCode === null && child.signalCode === null;
}

function signalIfRunning(child, signal) {
  if (!isRunning(child)) return false;
  return child.kill(signal);
}

function fakeChild({ exitCode = null, signalCode = null, killed = false } = {}) {
  const child = new EventEmitter();
  child.exitCode = exitCode;
  child.signalCode = signalCode;
  child.killed = killed;
  child.signals = [];
  child.kill = (signal) => {
    child.signals.push(signal);
    child.killed = true;
    return true;
  };
  return child;
}

test("a previously signalled but still-running child receives SIGKILL escalation", () => {
  const child = fakeChild({ killed: true });
  assert.equal(child.killed, true);
  assert.equal(signalIfRunning(child, "SIGKILL"), true);
  assert.deepEqual(child.signals, ["SIGKILL"]);
});

test("an exited child is not signalled again", () => {
  const child = fakeChild({ exitCode: 0, killed: true });
  assert.equal(signalIfRunning(child, "SIGKILL"), false);
  assert.deepEqual(child.signals, []);
});

test("a child terminated by signal is not signalled again", () => {
  const child = fakeChild({ signalCode: "SIGTERM", killed: true });
  assert.equal(signalIfRunning(child, "SIGKILL"), false);
  assert.deepEqual(child.signals, []);
});

test("a running child receives the initial graceful shutdown signal", () => {
  const child = fakeChild();
  assert.equal(signalIfRunning(child, "SIGTERM"), true);
  assert.deepEqual(child.signals, ["SIGTERM"]);
  // ChildProcess.killed is not an exit indicator.
  assert.equal(isRunning(child), true);
});
