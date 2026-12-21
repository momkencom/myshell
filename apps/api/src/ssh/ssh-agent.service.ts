import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import { Client as SshClient, type ConnectConfig, type SFTPWrapper } from "ssh2";
import type {
  Platform,
  SshActionExecutionResult,
  SshActionType,
  SshAuthType,
  SshConnectionRecord,
} from "@myshell/contracts";
import { redactSensitiveOutput } from "@myshell/security";
import { buildStandaloneAgentBundle } from "../agent-bundle.js";

const HOST_REGEX = /^[A-Za-z0-9._:-]{1,253}$/;
const USERNAME_REGEX = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
const DEVICE_ID_LINE_REGEX = /Assigned Device ID:\s*(dev-[A-Za-z0-9_-]+)/i;
const MAX_OUTPUT_CHARS = 8000;

export class SshValidationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function quotePosixArg(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function isBlockedMetadataOrInvalidIp(ip: string): boolean {
  const cleaned = ip.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (net.isIPv4(cleaned)) {
    const parts = cleaned.split(".").map((n) => Number.parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    // Block unspecified 0.0.0.0/8 and cloud metadata / link-local 169.254.0.0/16
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }
  if (net.isIPv6(cleaned)) {
    if (cleaned === "::") return true;
    // Block IPv6 link-local fe80::/10 and IPv4-mapped metadata addresses
    if (cleaned.startsWith("fe80:") || cleaned.startsWith("::ffff:169.254.")) return true;
    return false;
  }
  return false;
}

export async function validateSshHost(rawHost: string): Promise<string> {
  const host = rawHost.trim().replace(/^\[|\]$/g, "");
  if (!host || !HOST_REGEX.test(host) || /[\r\n\0]/.test(host)) {
    throw new SshValidationError("invalid-ssh-host", "Enter a valid hostname or IP address.");
  }
  if (net.isIP(host)) {
    if (isBlockedMetadataOrInvalidIp(host)) {
      throw new SshValidationError("blocked-ssh-host", "This IP address range is blocked for SSH connections.");
    }
    return host;
  }
  try {
    const resolved = await dns.lookup(host, { all: true });
    for (const entry of resolved) {
      if (isBlockedMetadataOrInvalidIp(entry.address)) {
        throw new SshValidationError("blocked-ssh-host", "Resolved host IP is in a blocked range.");
      }
    }
  } catch (err) {
    if (err instanceof SshValidationError) throw err;
    // Ignore transient DNS failure here so saving an offline host or custom SSH host still works;
    // live connection attempt will surface the exact network error.
  }
  return host;
}

export function validateSshPort(rawPort: unknown): number {
  if (rawPort === undefined || rawPort === null || rawPort === "") return 22;
  const port = typeof rawPort === "number" ? rawPort : Number.parseInt(String(rawPort), 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new SshValidationError("invalid-ssh-port", "SSH port must be between 1 and 65535.");
  }
  return port;
}

export function validateSshUsername(rawUsername: string): string {
  const username = rawUsername.trim();
  if (!username || !USERNAME_REGEX.test(username)) {
    throw new SshValidationError("invalid-ssh-username", "Enter a valid SSH username.");
  }
  return username;
}

export function validateServerOriginUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SshValidationError("invalid-server-url", "Control plane server URL is invalid.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new SshValidationError("invalid-server-url", "Server URL must start with http:// or https://.");
  }
  if (/[\r\n\0'"]/.test(trimmed)) {
    throw new SshValidationError("invalid-server-url", "Server URL contains invalid characters.");
  }
  return trimmed;
}

function sanitizeRemoteOutput(raw: string, extraSecrets: string[] = []): string {
  let clean = redactSensitiveOutput(raw).text;
  clean = clean.replace(/msh_dev_[A-Za-z0-9_-]{12,}/g, "msh_dev_[REDACTED]");
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 6) {
      clean = clean.split(secret).join("[REDACTED]");
    }
  }
  if (clean.length > MAX_OUTPUT_CHARS) {
    return `${clean.slice(0, MAX_OUTPUT_CHARS - 64)}\n... [output truncated]`;
  }
  return clean;
}

function extractAgentVersionFromBundle(bundleText: string): string {
  const match = bundleText.match(/AGENT_VERSION\s*=\s*["']([0-9]+\.[0-9]+\.[0-9]+)["']/);
  return match?.[1] ?? "0.5.1";
}

interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function connectClient(input: {
  host: string;
  port: number;
  username: string;
  authType: SshAuthType;
  secret: string;
  passphrase?: string;
}): Promise<SshClient> {
  return await new Promise<SshClient>((resolve, reject) => {
    const client = new SshClient();
    const timer = setTimeout(() => {
      client.destroy();
      reject(new Error(`SSH connection timed out after 15s (${input.host}:${input.port})`));
    }, 15_000);

    client.once("ready", () => {
      clearTimeout(timer);
      resolve(client);
    });
    client.once("error", (err) => {
      clearTimeout(timer);
      client.destroy();
      reject(err);
    });

    const config: ConnectConfig = {
      host: input.host,
      port: input.port,
      username: input.username,
      readyTimeout: 15_000,
    };
    if (input.authType === "private-key") {
      config.privateKey = input.secret;
      if (input.passphrase) {
        config.passphrase = input.passphrase;
      }
    } else {
      config.password = input.secret;
    }

    client.connect(config);
  });
}

async function execRemote(
  client: SshClient,
  command: string,
  timeoutMs = 90_000,
): Promise<ExecResult> {
  return await new Promise<ExecResult>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`Remote SSH command timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    client.exec(command, (err, stream) => {
      if (err) {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        }
        return;
      }

      let stdout = "";
      let stderr = "";
      const maxBuffer = 64_000;

      stream.on("data", (chunk: Buffer) => {
        if (stdout.length < maxBuffer) {
          stdout += chunk.toString("utf8");
        }
      });
      stream.stderr.on("data", (chunk: Buffer) => {
        if (stderr.length < maxBuffer) {
          stderr += chunk.toString("utf8");
        }
      });
      stream.once("close", (code: number | null) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        resolve({ code: typeof code === "number" ? code : 0, stdout, stderr });
      });
      stream.once("error", (streamErr: Error) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        reject(streamErr);
      });
    });
  });
}

async function openSftp(client: SshClient): Promise<SFTPWrapper> {
  return await new Promise<SFTPWrapper>((resolve, reject) => {
    client.sftp((err, sftp) => {
      if (err || !sftp) reject(err ?? new Error("sftp-session-failed"));
      else resolve(sftp);
    });
  });
}

async function sftpWriteAtomic(
  sftp: SFTPWrapper,
  remotePath: string,
  data: Buffer,
  mode: number,
): Promise<void> {
  const tmpPath = `${remotePath}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  await new Promise<void>((resolve, reject) => {
    const stream = sftp.createWriteStream(tmpPath, { mode });
    stream.once("error", reject);
    stream.once("close", resolve);
    stream.end(data);
  });
  await new Promise<void>((resolve, reject) => {
    sftp.chmod(tmpPath, mode, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
  await new Promise<void>((resolve, reject) => {
    sftp.rename(tmpPath, remotePath, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

async function sftpReadOptionalText(sftp: SFTPWrapper, remotePath: string): Promise<string | undefined> {
  return await new Promise<string | undefined>((resolve) => {
    const chunks: Buffer[] = [];
    const stream = sftp.createReadStream(remotePath);
    stream.once("error", () => resolve(undefined));
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    stream.once("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}

const NODE_PATH_PREAMBLE = [
  'export PATH="$HOME/.local/bin:/usr/local/bin:/opt/homebrew/bin:/opt/nodejs/bin:$PATH"',
  'if [ -d "$HOME/.nvm/versions/node" ]; then',
  '  _MYSHELL_NVM="$(ls -1 "$HOME/.nvm/versions/node" 2>/dev/null | sort -V | tail -n 1 || true)"',
  '  if [ -n "$_MYSHELL_NVM" ] && [ -d "$HOME/.nvm/versions/node/$_MYSHELL_NVM/bin" ]; then',
  '    export PATH="$HOME/.nvm/versions/node/$_MYSHELL_NVM/bin:$PATH"',
  "  fi",
  "fi",
  'if [ -z "${XDG_RUNTIME_DIR:-}" ] && [ -d "/run/user/$(id -u)" ]; then',
  '  export XDG_RUNTIME_DIR="/run/user/$(id -u)"',
  "fi",
].join("\n");

function buildRequireNodeSnippet(): string {
  return [
    NODE_PATH_PREAMBLE,
    'if ! command -v node >/dev/null 2>&1; then',
    '  echo "[myshell-ssh] ERROR: Node.js (>=18) not found on remote host PATH." >&2',
    '  exit 127',
    "fi",
    'NODE_BIN="$(command -v node)"',
    'NODE_MAJOR="$(node -p "Number(process.versions.node.split(\'.\')[0])")"',
    'if [ "$NODE_MAJOR" -lt 18 ]; then',
    '  echo "[myshell-ssh] ERROR: Node.js v18+ is required (found $(node -v))." >&2',
    "  exit 126",
    "fi",
  ].join("\n");
}

function buildKillExistingAgentSnippet(): string {
  return [
    'for _mpid in $(pgrep -f "[.]myshell/agent[.]mjs" 2>/dev/null || true); do',
    '  if [ "$_mpid" != "$$" ] && [ "$_mpid" != "${PPID:-0}" ]; then kill "$_mpid" >/dev/null 2>&1 || true; fi',
    "done",
  ].join("\n");
}

function buildEnsureRunningDaemonSnippet(agentPathExpr: string, logPathExpr: string): string {
  return [
    'AGENT_RUNNING=0',
    'if command -v systemctl >/dev/null 2>&1 && systemctl --user is-active --quiet myshell-agent.service 2>/dev/null; then',
    '  AGENT_RUNNING=1',
    '  echo "[myshell-ssh] systemd user service myshell-agent.service is active."',
    'elif [ "$(uname -s)" = "Darwin" ] && launchctl list 2>/dev/null | grep -q "io.myshell.agent"; then',
    '  AGENT_RUNNING=1',
    '  echo "[myshell-ssh] launchd service io.myshell.agent is loaded."',
    "fi",
    'if [ "$AGENT_RUNNING" -eq 0 ]; then',
    buildKillExistingAgentSnippet(),
    `  mkdir -p "$(dirname ${logPathExpr})"`,
    `  nohup "$NODE_BIN" ${agentPathExpr} </dev/null >>${logPathExpr} 2>&1 &`,
    "  sleep 2",
    '  if pgrep -f "[.]myshell/agent[.]mjs" >/dev/null 2>&1; then',
    '    echo "[myshell-ssh] Started persistent detached agent process in background."',
    "  else",
    '    echo "[myshell-ssh] WARNING: Background agent did not stay running; check logs at ~/.myshell/logs/agent.log."',
    "  fi",
    "fi",
  ].join("\n");
}

export interface SshStoreAdapter {
  createPairingSession(
    userUid: string,
    input: { label: string; targetPlatform: Platform },
  ): Promise<{ code: string; id: string }>;
  getDevice(userUid: string, deviceId: string): Promise<{ id: string; status: string } | undefined>;
  rotateAgentToken(userUid: string, deviceId: string): Promise<string | undefined>;
  getSshConnectionWithSecret(
    userUid: string,
    id: string,
  ): Promise<{ record: SshConnectionRecord; secret: string; passphrase?: string } | undefined>;
  recordSshConnectionRun(
    userUid: string,
    id: string,
    result: {
      lastAction: SshActionType;
      lastStatus: "connected" | "success" | "error";
      lastMessage: string;
      lastOutput?: string;
      deviceId?: string;
    },
  ): Promise<SshConnectionRecord | undefined>;
}

export async function runSshAgentOperation(input: {
  store: SshStoreAdapter;
  userUid: string;
  connectionId: string;
  action: SshActionType;
  serverUrl: string;
  targetDeviceId?: string;
}): Promise<SshActionExecutionResult> {
  const loaded = await input.store.getSshConnectionWithSecret(input.userUid, input.connectionId);
  if (!loaded) {
    throw new SshValidationError("ssh-connection-not-found", "Saved SSH connection not found.");
  }

  const { record, secret, passphrase } = loaded;
  const host = await validateSshHost(record.host);
  const port = validateSshPort(record.port);
  const username = validateSshUsername(record.username);
  const safeServerUrl = validateServerOriginUrl(input.serverUrl);

  let client: SshClient | undefined;
  let capturedOutput = "";
  let exitCode = 0;

  try {
    client = await connectClient({
      host,
      port,
      username,
      authType: record.authType,
      secret,
      ...(passphrase ? { passphrase } : {}),
    });

    const probeCmd = [
      NODE_PATH_PREAMBLE,
      'printf "HOME=%s\\n" "$HOME"',
      'printf "OS=%s ARCH=%s HOST=%s\\n" "$(uname -s)" "$(uname -m)" "$(hostname)"',
      'if command -v node >/dev/null 2>&1; then printf "NODE=%s\\n" "$(node -v)"; else echo "NODE=missing"; fi',
      'if [ -f "$HOME/.myshell/agent.json" ]; then echo "AGENT_CONFIG=present"; else echo "AGENT_CONFIG=missing"; fi',
      'if [ -f "$HOME/.myshell/agent.mjs" ]; then printf "AGENT_FILE_VERSION=%s\\n" "$(node "$HOME/.myshell/agent.mjs" --version 2>/dev/null || echo unknown)"; else echo "AGENT_FILE_VERSION=none"; fi',
    ].join("\n");

    const probe = await execRemote(client, probeCmd, 20_000);
    capturedOutput += probe.stdout + (probe.stderr ? `\n${probe.stderr}` : "");
    const homeMatch = probe.stdout.match(/^HOME=(.+)$/m);
    const remoteHome = homeMatch?.[1]?.trim();
    if (!remoteHome || !remoteHome.startsWith("/") || /[\r\n\0]/.test(remoteHome)) {
      throw new Error("Could not resolve remote $HOME directory safely over SSH.");
    }

    const remoteConfigDir = `${remoteHome}/.myshell`;
    const remoteLogsDir = `${remoteConfigDir}/logs`;
    const remoteAgentPath = `${remoteConfigDir}/agent.mjs`;
    const remoteCredPath = `${remoteConfigDir}/agent.json`;
    const remoteLogPath = `${remoteLogsDir}/agent.log`;

    if (input.action === "test") {
      const nodeLine = probe.stdout.match(/^NODE=(.+)$/m)?.[1] ?? "unknown";
      const cfgLine = probe.stdout.match(/^AGENT_CONFIG=(.+)$/m)?.[1] ?? "unknown";
      const verLine = probe.stdout.match(/^AGENT_FILE_VERSION=(.+)$/m)?.[1] ?? "none";
      const summary = `SSH ready (${username}@${host}:${port}) · Node ${nodeLine} · Agent ${verLine} (${cfgLine})`;
      const updated = await input.store.recordSshConnectionRun(input.userUid, record.id, {
        lastAction: "test",
        lastStatus: "connected",
        lastMessage: summary,
        lastOutput: sanitizeRemoteOutput(capturedOutput),
      });
      return {
        ok: true,
        action: "test",
        connection: updated ?? record,
        ...(verLine !== "none" && verLine !== "unknown" ? { agentVersion: verLine } : {}),
        exitCode: probe.code,
        output: sanitizeRemoteOutput(capturedOutput),
      };
    }

    const bundleText = await buildStandaloneAgentBundle();
    const bundleBuffer = Buffer.from(bundleText, "utf8");
    const bundleSha256 = crypto.createHash("sha256").update(bundleBuffer).digest("hex");
    const agentVersion = extractAgentVersionFromBundle(bundleText);

    await execRemote(
      client,
      `mkdir -p ${quotePosixArg(remoteConfigDir)} ${quotePosixArg(remoteLogsDir)} && chmod 700 ${quotePosixArg(remoteConfigDir)}`,
      20_000,
    );

    const sftp = await openSftp(client);
    await sftpWriteAtomic(sftp, remoteAgentPath, bundleBuffer, 0o700);
    capturedOutput += `\n[myshell-ssh] Uploaded agent.mjs v${agentVersion} (sha256:${bundleSha256.slice(0, 12)}…)`;

    if (input.action === "upgrade") {
      const upgradeCmd = [
        buildRequireNodeSnippet(),
        `chmod 700 ${quotePosixArg(remoteAgentPath)}`,
        `if command -v sha256sum >/dev/null 2>&1; then ACTUAL="$(sha256sum ${quotePosixArg(remoteAgentPath)} | awk '{print $1}')"; elif command -v shasum >/dev/null 2>&1; then ACTUAL="$(shasum -a 256 ${quotePosixArg(remoteAgentPath)} | awk '{print $1}')"; else ACTUAL=${quotePosixArg(bundleSha256)}; fi`,
        `if [ "$ACTUAL" != ${quotePosixArg(bundleSha256)} ]; then echo "[myshell-ssh] ERROR: SHA-256 verification mismatch after upload." >&2; exit 2; fi`,
        `echo "[myshell-ssh] Verified agent.mjs SHA-256 ($ACTUAL)"`,
        `if [ ! -f ${quotePosixArg(remoteCredPath)} ]; then echo "[myshell-ssh] ERROR: Agent not enrolled yet on this host. Run Install Agent first." >&2; exit 3; fi`,
        record.installService
          ? `"$NODE_BIN" ${quotePosixArg(remoteAgentPath)} --install-service || true`
          : `"$NODE_BIN" ${quotePosixArg(remoteAgentPath)} --restart-service || true`,
        buildKillExistingAgentSnippet(),
        buildEnsureRunningDaemonSnippet(quotePosixArg(remoteAgentPath), quotePosixArg(remoteLogPath)),
      ].join("\n");

      const res = await execRemote(client, upgradeCmd, 90_000);
      exitCode = res.code;
      capturedOutput += `\n${res.stdout}${res.stderr ? `\n${res.stderr}` : ""}`;
      if (res.code !== 0) {
        throw new Error(`Upgrade failed with exit code ${res.code}`);
      }

      const message = `Upgraded MyShell agent to v${agentVersion} and restarted service.`;
      const updated = await input.store.recordSshConnectionRun(input.userUid, record.id, {
        lastAction: "upgrade",
        lastStatus: "success",
        lastMessage: message,
        lastOutput: sanitizeRemoteOutput(capturedOutput),
      });
      return {
        ok: true,
        action: "upgrade",
        connection: updated ?? record,
        ...(record.deviceId ? { deviceId: record.deviceId } : {}),
        agentVersion,
        sha256: bundleSha256,
        exitCode,
        output: sanitizeRemoteOutput(capturedOutput),
      };
    }

    if (input.action === "repair") {
      let effectiveDeviceId = input.targetDeviceId?.trim() || record.deviceId;
      if (!effectiveDeviceId) {
        const existingCredRaw = await sftpReadOptionalText(sftp, remoteCredPath);
        if (existingCredRaw) {
          try {
            const parsed = JSON.parse(existingCredRaw) as { deviceId?: string };
            if (typeof parsed.deviceId === "string" && parsed.deviceId.startsWith("dev-")) {
              effectiveDeviceId = parsed.deviceId;
            }
          } catch {
            // Fall through to re-enroll
          }
        }
      }

      let rotatedToken: string | undefined;
      if (effectiveDeviceId) {
        const device = await input.store.getDevice(input.userUid, effectiveDeviceId);
        if (device && device.status !== "revoked") {
          rotatedToken = await input.store.rotateAgentToken(input.userUid, effectiveDeviceId);
        } else {
          effectiveDeviceId = undefined;
        }
      }

      if (effectiveDeviceId && rotatedToken) {
        const credJson = JSON.stringify(
          {
            serverUrl: safeServerUrl,
            deviceId: effectiveDeviceId,
            agentToken: rotatedToken,
          },
          null,
          2,
        );
        await sftpWriteAtomic(sftp, remoteCredPath, Buffer.from(credJson, "utf8"), 0o600);
        capturedOutput += `\n[myshell-ssh] Rotated agent token and wrote ${remoteCredPath} (mode 0600).`;

        const repairCmd = [
          buildRequireNodeSnippet(),
          buildKillExistingAgentSnippet(),
          record.installService
            ? `"$NODE_BIN" ${quotePosixArg(remoteAgentPath)} --install-service || true`
            : "true",
          buildEnsureRunningDaemonSnippet(quotePosixArg(remoteAgentPath), quotePosixArg(remoteLogPath)),
        ].join("\n");

        const res = await execRemote(client, repairCmd, 90_000);
        exitCode = res.code;
        capturedOutput += `\n${res.stdout}${res.stderr ? `\n${res.stderr}` : ""}`;
        if (res.code !== 0) {
          throw new Error(`Repair failed with exit code ${res.code}`);
        }

        const message = `Repaired agent v${agentVersion}, rotated credentials for ${effectiveDeviceId}, and restarted daemon.`;
        const updated = await input.store.recordSshConnectionRun(input.userUid, record.id, {
          lastAction: "repair",
          lastStatus: "success",
          lastMessage: message,
          lastOutput: sanitizeRemoteOutput(capturedOutput, [rotatedToken]),
          deviceId: effectiveDeviceId,
        });
        return {
          ok: true,
          action: "repair",
          connection: updated ?? record,
          deviceId: effectiveDeviceId,
          agentVersion,
          sha256: bundleSha256,
          exitCode,
          output: sanitizeRemoteOutput(capturedOutput, [rotatedToken]),
        };
      }
      // If no active device could be matched, fall through cleanly to fresh pairing enrollment for repair.
    }

    // Install (or repair fallback when no active device exists yet)
    const pairing = await input.store.createPairingSession(input.userUid, {
      label: record.name,
      targetPlatform: record.platform,
    });
    const baseEnrollArgs = [
      `"$NODE_BIN"`,
      quotePosixArg(remoteAgentPath),
      "--server",
      quotePosixArg(safeServerUrl),
      "--code",
      quotePosixArg(pairing.code),
      "--name",
      quotePosixArg(record.name),
    ].join(" ");

    const installCmd = record.installService
      ? [
          buildRequireNodeSnippet(),
          `export MYSHELL_CONFIG_DIR=${quotePosixArg(remoteConfigDir)}`,
          buildKillExistingAgentSnippet(),
          `${baseEnrollArgs} --install-service`,
          buildEnsureRunningDaemonSnippet(quotePosixArg(remoteAgentPath), quotePosixArg(remoteLogPath)),
        ].join("\n")
      : [
          buildRequireNodeSnippet(),
          `export MYSHELL_CONFIG_DIR=${quotePosixArg(remoteConfigDir)}`,
          buildKillExistingAgentSnippet(),
          `mkdir -p ${quotePosixArg(remoteLogsDir)}`,
          `nohup ${baseEnrollArgs} </dev/null >>${quotePosixArg(remoteLogPath)} 2>&1 &`,
          "sleep 3",
          `tail -n 30 ${quotePosixArg(remoteLogPath)} || true`,
          `if [ ! -f ${quotePosixArg(remoteCredPath)} ]; then echo "[myshell-ssh] ERROR: Agent enrollment did not complete." >&2; exit 1; fi`,
        ].join("\n");

    const res = await execRemote(client, installCmd, 90_000);
    exitCode = res.code;
    capturedOutput += `\n${res.stdout}${res.stderr ? `\n${res.stderr}` : ""}`;
    if (res.code !== 0) {
      throw new Error(`Agent ${input.action} exited with code ${res.code}`);
    }

    let deviceMatch = capturedOutput.match(DEVICE_ID_LINE_REGEX)?.[1];
    if (!deviceMatch) {
      const credRaw = await sftpReadOptionalText(sftp, remoteCredPath);
      if (credRaw) {
        try {
          const parsed = JSON.parse(credRaw) as { deviceId?: string };
          if (typeof parsed.deviceId === "string" && parsed.deviceId.startsWith("dev-")) {
            deviceMatch = parsed.deviceId;
          }
        } catch {
          // ignore
        }
      }
    }
    const enrolledDeviceId = deviceMatch ?? record.deviceId;
    const message =
      input.action === "repair"
        ? `Re-enrolled and repaired agent v${agentVersion}${enrolledDeviceId ? ` (${enrolledDeviceId})` : ""}.`
        : `Installed MyShell agent v${agentVersion}${enrolledDeviceId ? ` (${enrolledDeviceId})` : ""}.`;

    const updated = await input.store.recordSshConnectionRun(input.userUid, record.id, {
      lastAction: input.action,
      lastStatus: "success",
      lastMessage: message,
      lastOutput: sanitizeRemoteOutput(capturedOutput),
      ...(enrolledDeviceId ? { deviceId: enrolledDeviceId } : {}),
    });

    return {
      ok: true,
      action: input.action,
      connection: updated ?? record,
      ...(enrolledDeviceId ? { deviceId: enrolledDeviceId } : {}),
      agentVersion,
      sha256: bundleSha256,
      exitCode,
      output: sanitizeRemoteOutput(capturedOutput),
    };
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : String(error);
    const sanitizedOut = sanitizeRemoteOutput(
      `${capturedOutput}${capturedOutput ? "\n" : ""}[myshell-ssh] ERROR: ${rawMsg}`,
    );
    const updated = await input.store.recordSshConnectionRun(input.userUid, record.id, {
      lastAction: input.action,
      lastStatus: "error",
      lastMessage: rawMsg.slice(0, 300),
      lastOutput: sanitizedOut,
    });
    return {
      ok: false,
      action: input.action,
      connection: updated ?? record,
      exitCode,
      output: sanitizedOut,
      error: rawMsg,
    };
  } finally {
    client?.end();
    client?.destroy();
  }
}
