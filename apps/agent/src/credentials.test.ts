import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { LinuxSecretServiceCredentialStore, type SecretToolProcess } from "./credentials.js";

function fakeSpawner(exitCode = 0, output = "") {
  const calls: { command: string; args: string[]; input: string }[] = [];
  const spawnFake = (command: string, args: string[]): SecretToolProcess => {
    const child = new EventEmitter() as EventEmitter & SecretToolProcess;
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let input = "";
    stdin.on("data", (chunk) => { input += chunk.toString(); });
    child.stdin = stdin;
    child.stdout = stdout;
    child.stderr = stderr;
    calls.push({ command, args, input: "" });
    stdin.on("finish", () => {
      calls[calls.length - 1]!.input = input;
      stdout.end(output);
      queueMicrotask(() => child.emit("close", exitCode));
    });
    return child;
  };
  return { calls, spawnFake };
}

describe("LinuxSecretServiceCredentialStore", () => {
  it("passes credentials over stdin, never as command arguments", async () => {
    const token = "msh_dev_test-secret";
    const fake = fakeSpawner();
    const store = new LinuxSecretServiceCredentialStore("com.myshell.agent", fake.spawnFake);
    await store.setToken("device_123", token);

    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]?.command).toBe("secret-tool");
    expect(fake.calls[0]?.args).not.toContain(token);
    expect(fake.calls[0]?.input).toBe(token);
  });

  it("retrieves a stored device token", async () => {
    const fake = fakeSpawner(0, "msh_dev_saved-token\n");
    const store = new LinuxSecretServiceCredentialStore("com.myshell.agent", fake.spawnFake);
    await expect(store.getToken("device_123")).resolves.toBe("msh_dev_saved-token");
  });

  it("rejects invalid device identifiers before invoking the secret service", async () => {
    const fake = fakeSpawner();
    const store = new LinuxSecretServiceCredentialStore("com.myshell.agent", fake.spawnFake);
    await expect(store.getToken("../other-device")).rejects.toThrow("invalid-agent-device-id");
    expect(fake.calls).toHaveLength(0);
  });
});
