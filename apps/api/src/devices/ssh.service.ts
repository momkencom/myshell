import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Injectable } from "@nestjs/common";
import type { SshAuthType } from "@myshell/contracts";

export interface SshExecutionInput {
  host: string;
  port: number;
  username: string;
  authType: SshAuthType;
  secret: string;
  passphrase?: string;
  command?: string;
  timeoutMs?: number;
}

export interface SshExecutionResult {
  ok: boolean;
  output: string;
  exitCode: number | null;
  durationMs: number;
  error?: string;
}

const MAX_OUTPUT_BYTES = 64 * 1024;
const MAX_COMMAND_BYTES = 16 * 1024;

function truncateUtf8(value: string, maxBytes: number): string {
  const buf = Buffer.from(value);
  if (buf.length <= maxBytes) return value;
  return buf.subarray(0, maxBytes).toString("utf8");
}

export function validateSshHost(host: string): boolean {
  const value = host.trim();
  if (!value || value.length > 253 || /[\s\x00-\x1f\x7f]/.test(value)) return false;
  if (/^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(value)) return true;
  return /^\[[0-9A-Fa-f:.]+\]$/.test(value);
}

export function validateSshUsername(username: string): boolean {
  return /^[A-Za-z0-9._-]{1,128}$/.test(username);
}

@Injectable()
export class SshService {
  async execute(input: SshExecutionInput): Promise<SshExecutionResult> {
    if (!validateSshHost(input.host)) {
      return { ok: false, output: "", exitCode: null, durationMs: 0, error: "invalid-ssh-host" };
    }
    if (!validateSshUsername(input.username)) {
      return { ok: false, output: "", exitCode: null, durationMs: 0, error: "invalid-ssh-username" };
    }
    if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) {
      return { ok: false, output: "", exitCode: null, durationMs: 0, error: "invalid-ssh-port" };
    }

    const command = input.command?.trim() ?? "";
    if (Buffer.byteLength(command) > MAX_COMMAND_BYTES) {
      return { ok: false, output: "", exitCode: null, durationMs: 0, error: "ssh-command-too-long" };
    }
    if (/[\x00]/.test(command)) {
      return { ok: false, output: "", exitCode: null, durationMs: 0, error: "ssh-command-invalid" };
    }

    const dir = await mkdtemp(path.join(tmpdir(), "myshell-ssh-"));
    let keyPath: string | undefined;
    let askpassSecretPath: string | undefined;
    let askpassScript: string | undefined;

    try {
      await chmod(dir, 0o700);
      const args = [
        "-p", String(input.port),
        "-l", input.username,
        "-o", "StrictHostKeyChecking=accept-new",
        "-o", "ConnectTimeout=10",
        "-o", "ServerAliveInterval=15",
        "-o", "NumberOfPasswordPrompts=1",
      ];

      if (input.authType === "private-key") {
        keyPath = path.join(dir, "id");
        await writeFile(keyPath, input.secret, { mode: 0o600 });
        await chmod(keyPath, 0o600);
        args.push("-i", keyPath, "-o", "IdentitiesOnly=yes", "-o", "PreferredAuthentications=publickey");
        if (input.passphrase) {
          askpassSecretPath = path.join(dir, "passphrase");
          await writeFile(askpassSecretPath, input.passphrase, { mode: 0o600 });
        }
      } else {
        askpassSecretPath = path.join(dir, "password");
        await writeFile(askpassSecretPath, input.secret, { mode: 0o600 });
        args.push("-o", "PubkeyAuthentication=no", "-o", "PreferredAuthentications=password,keyboard-interactive");
      }

      if (askpassSecretPath) {
        askpassScript = path.join(dir, "askpass");
        await writeFile(askpassScript, "#!/bin/sh\ncat \"$MYSHELL_SSH_ASKPASS_SECRET\"\n", { mode: 0o700 });
        await chmod(askpassScript, 0o700);
      }

      args.push(input.host);
      if (command) args.push(command);

      const started = Date.now();
      const result = await new Promise<{ stdout: string; stderr: string; exitCode: number | null; error?: string }>((resolve) => {
        execFile(
          "ssh",
          args,
          {
            timeout: input.timeoutMs ?? 30_000,
            maxBuffer: MAX_OUTPUT_BYTES * 2,
            env: {
              ...process.env,
              ...(askpassScript
                ? {
                    SSH_ASKPASS: askpassScript,
                    SSH_ASKPASS_REQUIRE: "force",
                    DISPLAY: ":0",
                    MYSHELL_SSH_ASKPASS_SECRET: askpassSecretPath!,
                  }
                : {}),
            },
            windowsHide: true,
          },
          (error, stdout, stderr) => {
            const code = typeof error?.code === "number" ? error.code : null;
            resolve({
              stdout: String(stdout ?? ""),
              stderr: String(stderr ?? ""),
              exitCode: code,
              ...(error?.message ? { error: error.message } : {}),
            });
          },
        );
      });

      let combined = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
      combined = combined
        .split(input.secret).join("[REDACTED]");
      if (input.passphrase) {
        combined = combined.split(input.passphrase).join("[REDACTED]");
      }
      combined = truncateUtf8(combined, MAX_OUTPUT_BYTES);
      const durationMs = Date.now() - started;
      if (result.error) {
        const error = result.error.includes("timed out")
          ? "ssh-execution-timed-out"
          : "ssh-execution-failed";
        return { ok: false, output: combined, exitCode: result.exitCode, durationMs, error };
      }
      return { ok: true, output: combined, exitCode: 0, durationMs };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
