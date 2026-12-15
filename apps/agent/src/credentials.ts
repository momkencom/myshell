import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

export interface AgentCredentialStore {
  getToken(deviceId: string): Promise<string | undefined>;
  setToken(deviceId: string, token: string): Promise<void>;
  deleteToken(deviceId: string): Promise<void>;
}

export interface SecretToolProcess {
  stdout: NodeJS.ReadableStream;
  stderr: NodeJS.ReadableStream;
  stdin: NodeJS.WritableStream;
  once(event: "error", listener: (error: Error) => void): this;
  once(event: "close", listener: (code: number | null) => void): this;
}

export type SecretToolSpawner = (
  command: string,
  args: string[],
) => SecretToolProcess;

/**
 * Linux Secret Service adapter backed by secret-tool (libsecret).
 *
 * Requires a running user Secret Service (for example GNOME Keyring).
 * It deliberately fails closed if the service or command is unavailable:
 * credentials are never written to a plaintext file or environment variable.
 */
export class LinuxSecretServiceCredentialStore implements AgentCredentialStore {
  constructor(
    private readonly service = "com.myshell.agent",
    private readonly spawnProcess: SecretToolSpawner = (command, args) =>
      spawn(command, args, { stdio: ["pipe", "pipe", "pipe"], shell: false }) as ChildProcessWithoutNullStreams,
  ) {
    if (process.platform !== "linux") {
      throw new Error("agent-credential-store-linux-only");
    }
    if (!service || service.length > 128) {
      throw new Error("invalid-credential-service");
    }
  }

  async getToken(deviceId: string): Promise<string | undefined> {
    const output = await this.run(["lookup", "service", this.service, "device", this.validateDeviceId(deviceId)]);
    const token = output.trim();
    if (!token) return undefined;
    if (!token.startsWith("msh_dev_")) throw new Error("invalid-stored-agent-credential");
    return token;
  }

  async setToken(deviceId: string, token: string): Promise<void> {
    if (!token.startsWith("msh_dev_") || token.length > 4096) {
      throw new Error("invalid-agent-credential");
    }
    await this.run(
      ["store", "--label=MyShell Agent credential", "service", this.service, "device", this.validateDeviceId(deviceId)],
      token,
    );
  }

  async deleteToken(deviceId: string): Promise<void> {
    await this.run(["clear", "service", this.service, "device", this.validateDeviceId(deviceId)]);
  }

  private validateDeviceId(deviceId: string): string {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(deviceId)) {
      throw new Error("invalid-agent-device-id");
    }
    return deviceId;
  }

  private run(args: string[], secretInput?: string): Promise<string> {
    return new Promise((resolve, reject) => {
      let child: SecretToolProcess;
      try {
        child = this.spawnProcess("secret-tool", args);
      } catch {
        reject(new Error("linux-secret-service-unavailable"));
        return;
      }

      let stdout = "";
      let stderr = "";
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        if (error) reject(error);
        else resolve(stdout);
      };

      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
        if (stdout.length > 8192) finish(new Error("secret-service-output-too-large"));
      });
      child.stderr.on("data", (chunk: string) => {
        stderr += chunk;
        if (stderr.length > 2048) stderr = stderr.slice(-2048);
      });
      child.once("error", () => finish(new Error("linux-secret-service-unavailable")));
      child.once("close", (code) => {
        if (code !== 0) {
          finish(new Error(code === 1 ? "agent-credential-not-found" : "linux-secret-service-operation-failed"));
          return;
        }
        finish();
      });

      if (secretInput !== undefined) child.stdin.end(secretInput);
      else child.stdin.end();
    });
  }
}
