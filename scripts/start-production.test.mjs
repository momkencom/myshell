import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { isChildRunning, signalChildIfRunning } from "./child-process-lifecycle.mjs";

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
  assert.equal(signalChildIfRunning(child, "SIGKILL"), true);
  assert.deepEqual(child.signals, ["SIGKILL"]);
});

test("an exited child is not signalled again", () => {
  const child = fakeChild({ exitCode: 0, killed: true });
  assert.equal(signalChildIfRunning(child, "SIGKILL"), false);
  assert.deepEqual(child.signals, []);
});

test("a child terminated by signal is not signalled again", () => {
  const child = fakeChild({ signalCode: "SIGTERM", killed: true });
  assert.equal(signalChildIfRunning(child, "SIGKILL"), false);
  assert.deepEqual(child.signals, []);
});

test("a running child receives graceful shutdown and remains running until exit", () => {
  const child = fakeChild();
  assert.equal(signalChildIfRunning(child, "SIGTERM"), true);
  assert.deepEqual(child.signals, ["SIGTERM"]);
  assert.equal(isChildRunning(child), true);
});
