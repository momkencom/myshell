import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const SYSTEMD_SERVICE_NAME = "myshell-agent.service";
export const LAUNCHD_LABEL = "io.myshell.agent";
export const WINDOWS_TASK_NAME = "MyShellConnectorAgent";

export type ServiceScope = "user" | "system";

export interface ServiceInstallOptions {
  nodePath: string;
  agentScriptPath: string;
  configDir: string;
  platform?: NodeJS.Platform;
  homeDir?: string;
  scope?: ServiceScope;
  serviceUser?: string;
}

export interface ServiceActionResult {
  ok: boolean;
  platform: NodeJS.Platform;
  manager:
    | "systemd-user"
    | "systemd-system"
    | "launchd"
    | "launchd-daemon"
    | "windows-task"
    | "windows-system-task";
  scope?: ServiceScope;
  unitPath?: string;
  serviceName: string;
  status: "installed" | "running" | "stopped" | "not-installed" | "error";
  message: string;
}

function escapeSystemdValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, " ");
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function validateServicePath(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) {
    throw new Error(`invalid-service-${label}`);
  }
  return path.resolve(trimmed);
}

/** Generates a hardened user-level systemd unit file (no root required). */
export function renderSystemdServiceUnit(options: ServiceInstallOptions): string {
  const nodePath = escapeSystemdValue(validateServicePath(options.nodePath, "node-path"));
  const agentPath = escapeSystemdValue(validateServicePath(options.agentScriptPath, "agent-path"));
  const configDir = escapeSystemdValue(validateServicePath(options.configDir, "config-dir"));

  return [
    "[Unit]",
    "Description=MyShell Connector Agent (Outbound TLS Tunnel)",
    "Documentation=https://github.com/myshell/agent",
    "After=network-online.target",
    "Wants=network-online.target",
    "",
    "[Service]",
    "Type=simple",
    `ExecStart="${nodePath}" "${agentPath}"`,
    `Environment="MYSHELL_CONFIG_DIR=${configDir}"`,
    `WorkingDirectory=${configDir}`,
    "Restart=always",
    "RestartSec=5",
    "StandardOutput=journal",
    "StandardError=journal",
    "NoNewPrivileges=true",
    "PrivateTmp=true",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

function validateServiceUser(value: string): string {
  const trimmed = value.trim();
  if (!/^[a-zA-Z_][a-zA-Z0-9._-]{0,63}$/.test(trimmed)) {
    throw new Error("invalid-service-user");
  }
  return trimmed;
}

/** Generates a hardened system-level systemd unit file (/etc/systemd/system) that starts on boot. */
export function renderSystemdSystemServiceUnit(options: ServiceInstallOptions): string {
  const nodePath = escapeSystemdValue(validateServicePath(options.nodePath, "node-path"));
  const agentPath = escapeSystemdValue(validateServicePath(options.agentScriptPath, "agent-path"));
  const configDir = escapeSystemdValue(validateServicePath(options.configDir, "config-dir"));
  const userLine = options.serviceUser?.trim()
    ? `User=${validateServiceUser(options.serviceUser)}`
    : null;

  return [
    "[Unit]",
    "Description=MyShell Connector Agent (System Service - Outbound TLS Tunnel)",
    "Documentation=https://github.com/myshell/agent",
    "After=network-online.target",
    "Wants=network-online.target",
    "",
    "[Service]",
    "Type=simple",
    ...(userLine ? [userLine] : []),
    `ExecStart="${nodePath}" "${agentPath}"`,
    `Environment="MYSHELL_CONFIG_DIR=${configDir}"`,
    `WorkingDirectory=${configDir}`,
    "Restart=always",
    "RestartSec=5",
    "StandardOutput=journal",
    "StandardError=journal",
    "NoNewPrivileges=true",
    "PrivateTmp=true",
    "ProtectSystem=strict",
    `ReadWritePaths=${configDir}`,
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    "",
  ].join("\n");
}

/** Generates a macOS LaunchAgent property list for automatic login/keep-alive. */
export function renderLaunchdPlist(options: ServiceInstallOptions): string {
  const nodePath = escapeXml(validateServicePath(options.nodePath, "node-path"));
  const agentPath = escapeXml(validateServicePath(options.agentScriptPath, "agent-path"));
  const configDir = validateServicePath(options.configDir, "config-dir");
  const logDir = escapeXml(path.join(configDir, "logs"));

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  <string>${LAUNCHD_LABEL}</string>`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    `    <string>${nodePath}</string>`,
    `    <string>${agentPath}</string>`,
    "  </array>",
    "  <key>EnvironmentVariables</key>",
    "  <dict>",
    "    <key>MYSHELL_CONFIG_DIR</key>",
    `    <string>${escapeXml(configDir)}</string>`,
    "  </dict>",
    "  <key>WorkingDirectory</key>",
    `  <string>${escapeXml(configDir)}</string>`,
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>KeepAlive</key>",
    "  <true/>",
    "  <key>StandardOutPath</key>",
    `  <string>${logDir}/agent.out.log</string>`,
    "  <key>StandardErrorPath</key>",
    `  <string>${logDir}/agent.err.log</string>`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

/** Builds safe argument array for Windows schtasks registration (no shell string). */
export function buildWindowsTaskCreateArgs(options: ServiceInstallOptions): string[] {
  const nodePath = validateServicePath(options.nodePath, "node-path");
  const agentPath = validateServicePath(options.agentScriptPath, "agent-path");
  if (options.scope === "system") {
    return [
      "/Create",
      "/F",
      "/SC",
      "ONSTART",
      "/RU",
      "SYSTEM",
      "/TN",
      WINDOWS_TASK_NAME,
      "/TR",
      `"${nodePath}" "${agentPath}"`,
    ];
  }
  return [
    "/Create",
    "/F",
    "/SC",
    "ONLOGON",
    "/TN",
    WINDOWS_TASK_NAME,
    "/TR",
    `"${nodePath}" "${agentPath}"`,
  ];
}

function getSystemdUnitPath(homeDir: string, scope: ServiceScope = "user"): string {
  if (scope === "system") {
    return path.join("/etc/systemd/system", SYSTEMD_SERVICE_NAME);
  }
  return path.join(homeDir, ".config", "systemd", "user", SYSTEMD_SERVICE_NAME);
}

function getLaunchdPlistPath(homeDir: string, scope: ServiceScope = "user"): string {
  if (scope === "system") {
    return path.join("/Library/LaunchDaemons", `${LAUNCHD_LABEL}.plist`);
  }
  return path.join(homeDir, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
}

async function resolveInstalledLinuxScope(homeDir: string, explicitScope?: ServiceScope): Promise<ServiceScope> {
  if (explicitScope) return explicitScope;
  const sysExists = await fs.access(getSystemdUnitPath(homeDir, "system")).then(() => true, () => false);
  if (sysExists) return "system";
  return "user";
}

async function resolveInstalledDarwinScope(homeDir: string, explicitScope?: ServiceScope): Promise<ServiceScope> {
  if (explicitScope) return explicitScope;
  const sysExists = await fs.access(getLaunchdPlistPath(homeDir, "system")).then(() => true, () => false);
  if (sysExists) return "system";
  return "user";
}

async function runCmd(cmd: string, args: string[]): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const res = await execFileAsync(cmd, args, { timeout: 15_000 });
    return { ok: true, stdout: res.stdout.trim(), stderr: res.stderr.trim() };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: (e.stdout ?? "").trim(),
      stderr: (e.stderr ?? e.message ?? "").trim(),
    };
  }
}

export async function installAgentService(options: ServiceInstallOptions): Promise<ServiceActionResult> {
  const platform = options.platform ?? process.platform;
  const homeDir = options.homeDir ?? os.homedir();
  const scope: ServiceScope = options.scope ?? "user";
  const configDir = validateServicePath(options.configDir, "config-dir");
  await fs.mkdir(path.join(configDir, "logs"), { recursive: true, mode: 0o700 });

  if (platform === "linux") {
    const unitPath = getSystemdUnitPath(homeDir, scope);
    const manager = scope === "system" ? "systemd-system" : "systemd-user";
    const systemctlPrefix = scope === "system" ? [] : ["--user"];
    const unitContent =
      scope === "system"
        ? renderSystemdSystemServiceUnit(options)
        : renderSystemdServiceUnit(options);

    try {
      await fs.mkdir(path.dirname(unitPath), { recursive: true });
      await fs.writeFile(unitPath, unitContent, { mode: 0o644 });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (scope === "system") {
        const fallbackUnitPath = path.join(configDir, SYSTEMD_SERVICE_NAME);
        await fs.writeFile(fallbackUnitPath, unitContent, { mode: 0o644 });
        return {
          ok: false,
          platform,
          manager,
          scope,
          unitPath: fallbackUnitPath,
          serviceName: SYSTEMD_SERVICE_NAME,
          status: "error",
          message:
            `System unit requires root permissions (${msg}). Unit written to ${fallbackUnitPath}. Install with: ` +
            `sudo cp "${fallbackUnitPath}" ${unitPath} && sudo systemctl daemon-reload && sudo systemctl enable --now ${SYSTEMD_SERVICE_NAME}`,
        };
      }
      throw err;
    }

    await runCmd("systemctl", [...systemctlPrefix, "daemon-reload"]);
    const enableRes = await runCmd("systemctl", [...systemctlPrefix, "enable", "--now", SYSTEMD_SERVICE_NAME]);
    if (!enableRes.ok) {
      const startCmd =
        scope === "system"
          ? `sudo systemctl enable --now ${SYSTEMD_SERVICE_NAME}`
          : `systemctl --user enable --now ${SYSTEMD_SERVICE_NAME}`;
      return {
        ok: true,
        platform,
        manager,
        scope,
        unitPath,
        serviceName: SYSTEMD_SERVICE_NAME,
        status: "installed",
        message:
          `Installed systemd ${scope} unit at ${unitPath}. Start it with: ${startCmd}` +
          (enableRes.stderr ? ` (${enableRes.stderr})` : ""),
      };
    }
    return {
      ok: true,
      platform,
      manager,
      scope,
      unitPath,
      serviceName: SYSTEMD_SERVICE_NAME,
      status: "running",
      message: `Installed and started systemd ${scope} service ${SYSTEMD_SERVICE_NAME} (${unitPath}).`,
    };
  }

  if (platform === "darwin") {
    const plistPath = getLaunchdPlistPath(homeDir, scope);
    const manager = scope === "system" ? "launchd-daemon" : "launchd";
    const plistContent = renderLaunchdPlist(options);
    try {
      await fs.mkdir(path.dirname(plistPath), { recursive: true });
      await fs.writeFile(plistPath, plistContent, { mode: 0o644 });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (scope === "system") {
        const fallbackPlist = path.join(configDir, `${LAUNCHD_LABEL}.plist`);
        await fs.writeFile(fallbackPlist, plistContent, { mode: 0o644 });
        return {
          ok: false,
          platform,
          manager,
          scope,
          unitPath: fallbackPlist,
          serviceName: LAUNCHD_LABEL,
          status: "error",
          message:
            `System LaunchDaemon requires root permissions (${msg}). Plist written to ${fallbackPlist}. Install with: ` +
            `sudo cp "${fallbackPlist}" "${plistPath}" && sudo launchctl load -w "${plistPath}"`,
        };
      }
      throw err;
    }
    if (scope === "system") {
      await runCmd("launchctl", ["bootout", "system", plistPath]);
      const bootRes = await runCmd("launchctl", ["bootstrap", "system", plistPath]);
      const fallbackRes = bootRes.ok ? bootRes : await runCmd("launchctl", ["load", "-w", plistPath]);
      return {
        ok: true,
        platform,
        manager,
        scope,
        unitPath: plistPath,
        serviceName: LAUNCHD_LABEL,
        status: fallbackRes.ok ? "running" : "installed",
        message: fallbackRes.ok
          ? `Installed and started system LaunchDaemon ${LAUNCHD_LABEL} (${plistPath}).`
          : `Installed LaunchDaemon plist at ${plistPath}. Load it with: sudo launchctl load -w "${plistPath}"`,
      };
    }
    await runCmd("launchctl", ["unload", plistPath]);
    const loadRes = await runCmd("launchctl", ["load", "-w", plistPath]);
    return {
      ok: true,
      platform,
      manager,
      scope,
      unitPath: plistPath,
      serviceName: LAUNCHD_LABEL,
      status: loadRes.ok ? "running" : "installed",
      message: loadRes.ok
        ? `Installed and started launchd agent ${LAUNCHD_LABEL} (${plistPath}).`
        : `Installed launchd plist at ${plistPath}. Load it with: launchctl load -w "${plistPath}"`,
    };
  }

  // Windows scheduled task (ONLOGON for user, ONSTART as SYSTEM for system)
  const manager = scope === "system" ? "windows-system-task" : "windows-task";
  const createArgs = buildWindowsTaskCreateArgs(options);
  const createRes = await runCmd("schtasks", createArgs);
  if (!createRes.ok) {
    return {
      ok: false,
      platform,
      manager,
      scope,
      serviceName: WINDOWS_TASK_NAME,
      status: "error",
      message:
        createRes.stderr ||
        (scope === "system"
          ? "Failed to create Windows System Scheduled Task. Re-run PowerShell as Administrator."
          : "Failed to create Windows Scheduled Task."),
    };
  }
  const runRes = await runCmd("schtasks", ["/Run", "/TN", WINDOWS_TASK_NAME]);
  return {
    ok: true,
    platform,
    manager,
    scope,
    serviceName: WINDOWS_TASK_NAME,
    status: runRes.ok ? "running" : "installed",
    message: runRes.ok
      ? `Installed and started Windows ${scope === "system" ? "System " : ""}Scheduled Task "${WINDOWS_TASK_NAME}".`
      : `Installed Windows ${scope === "system" ? "System " : ""}Scheduled Task "${WINDOWS_TASK_NAME}". It will run on next ${scope === "system" ? "boot" : "logon"}.`,
  };
}

export async function uninstallAgentService(
  homeDir = os.homedir(),
  explicitScope?: ServiceScope,
): Promise<ServiceActionResult> {
  const platform = process.platform;
  if (platform === "linux") {
    const scope = await resolveInstalledLinuxScope(homeDir, explicitScope);
    const unitPath = getSystemdUnitPath(homeDir, scope);
    const manager = scope === "system" ? "systemd-system" : "systemd-user";
    const systemctlPrefix = scope === "system" ? [] : ["--user"];
    await runCmd("systemctl", [...systemctlPrefix, "disable", "--now", SYSTEMD_SERVICE_NAME]);
    await fs.unlink(unitPath).catch(() => undefined);
    await runCmd("systemctl", [...systemctlPrefix, "daemon-reload"]);
    return {
      ok: true,
      platform,
      manager,
      scope,
      unitPath,
      serviceName: SYSTEMD_SERVICE_NAME,
      status: "not-installed",
      message: `Removed systemd ${scope} service ${SYSTEMD_SERVICE_NAME}.`,
    };
  }
  if (platform === "darwin") {
    const scope = await resolveInstalledDarwinScope(homeDir, explicitScope);
    const plistPath = getLaunchdPlistPath(homeDir, scope);
    const manager = scope === "system" ? "launchd-daemon" : "launchd";
    if (scope === "system") {
      await runCmd("launchctl", ["bootout", "system", plistPath]);
    } else {
      await runCmd("launchctl", ["unload", "-w", plistPath]);
    }
    await fs.unlink(plistPath).catch(() => undefined);
    return {
      ok: true,
      platform,
      manager,
      scope,
      unitPath: plistPath,
      serviceName: LAUNCHD_LABEL,
      status: "not-installed",
      message: `Removed launchd ${scope} service ${LAUNCHD_LABEL}.`,
    };
  }
  await runCmd("schtasks", ["/End", "/TN", WINDOWS_TASK_NAME]);
  await runCmd("schtasks", ["/Delete", "/F", "/TN", WINDOWS_TASK_NAME]);
  return {
    ok: true,
    platform,
    manager: explicitScope === "system" ? "windows-system-task" : "windows-task",
    scope: explicitScope ?? "user",
    serviceName: WINDOWS_TASK_NAME,
    status: "not-installed",
    message: `Removed Windows Scheduled Task "${WINDOWS_TASK_NAME}".`,
  };
}

export async function getAgentServiceStatus(
  homeDir = os.homedir(),
  explicitScope?: ServiceScope,
): Promise<ServiceActionResult> {
  const platform = process.platform;
  if (platform === "linux") {
    const scope = await resolveInstalledLinuxScope(homeDir, explicitScope);
    const unitPath = getSystemdUnitPath(homeDir, scope);
    const manager = scope === "system" ? "systemd-system" : "systemd-user";
    const systemctlPrefix = scope === "system" ? [] : ["--user"];
    const exists = await fs.access(unitPath).then(() => true, () => false);
    if (!exists) {
      return {
        ok: true,
        platform,
        manager,
        scope,
        unitPath,
        serviceName: SYSTEMD_SERVICE_NAME,
        status: "not-installed",
        message: "Service is not installed. Run with --install-service or --install-system-service to register it.",
      };
    }
    const active = await runCmd("systemctl", [...systemctlPrefix, "is-active", SYSTEMD_SERVICE_NAME]);
    const isRunning = active.ok && active.stdout === "active";
    return {
      ok: true,
      platform,
      manager,
      scope,
      unitPath,
      serviceName: SYSTEMD_SERVICE_NAME,
      status: isRunning ? "running" : "stopped",
      message: `Service ${SYSTEMD_SERVICE_NAME} (${scope}) is ${isRunning ? "active (running)" : active.stdout || "stopped"}.`,
    };
  }
  if (platform === "darwin") {
    const scope = await resolveInstalledDarwinScope(homeDir, explicitScope);
    const plistPath = getLaunchdPlistPath(homeDir, scope);
    const manager = scope === "system" ? "launchd-daemon" : "launchd";
    const exists = await fs.access(plistPath).then(() => true, () => false);
    if (!exists) {
      return {
        ok: true,
        platform,
        manager,
        scope,
        unitPath: plistPath,
        serviceName: LAUNCHD_LABEL,
        status: "not-installed",
        message: "Service is not installed. Run with --install-service or --install-system-service to register it.",
      };
    }
    const listed = await runCmd("launchctl", ["list", LAUNCHD_LABEL]);
    return {
      ok: true,
      platform,
      manager,
      scope,
      unitPath: plistPath,
      serviceName: LAUNCHD_LABEL,
      status: listed.ok ? "running" : "stopped",
      message: listed.ok
        ? `launchd ${scope} service ${LAUNCHD_LABEL} is loaded.`
        : `launchd ${scope} service ${LAUNCHD_LABEL} is installed but not loaded.`,
    };
  }
  const query = await runCmd("schtasks", ["/Query", "/TN", WINDOWS_TASK_NAME]);
  if (!query.ok) {
    return {
      ok: true,
      platform,
      manager: explicitScope === "system" ? "windows-system-task" : "windows-task",
      scope: explicitScope ?? "user",
      serviceName: WINDOWS_TASK_NAME,
      status: "not-installed",
      message: "Service task is not installed. Run with --install-service or --install-system-service to register it.",
    };
  }
  const running = /running/i.test(query.stdout);
  return {
    ok: true,
    platform,
    manager: explicitScope === "system" ? "windows-system-task" : "windows-task",
    scope: explicitScope ?? "user",
    serviceName: WINDOWS_TASK_NAME,
    status: running ? "running" : "installed",
    message: `Windows Scheduled Task "${WINDOWS_TASK_NAME}" is ${running ? "running" : "installed"}.`,
  };
}

export async function controlAgentService(
  action: "start" | "stop" | "restart",
  homeDir = os.homedir(),
  explicitScope?: ServiceScope,
): Promise<ServiceActionResult> {
  const platform = process.platform;
  if (platform === "linux") {
    const scope = await resolveInstalledLinuxScope(homeDir, explicitScope);
    const unitPath = getSystemdUnitPath(homeDir, scope);
    const manager = scope === "system" ? "systemd-system" : "systemd-user";
    const systemctlPrefix = scope === "system" ? [] : ["--user"];
    const res = await runCmd("systemctl", [...systemctlPrefix, action, SYSTEMD_SERVICE_NAME]);
    return {
      ok: res.ok,
      platform,
      manager,
      scope,
      unitPath,
      serviceName: SYSTEMD_SERVICE_NAME,
      status: res.ok ? (action === "stop" ? "stopped" : "running") : "error",
      message: res.ok
        ? `Service ${SYSTEMD_SERVICE_NAME} (${scope}) ${action} succeeded.`
        : res.stderr || `Failed to ${action} ${SYSTEMD_SERVICE_NAME}.`,
    };
  }
  if (platform === "darwin") {
    const scope = await resolveInstalledDarwinScope(homeDir, explicitScope);
    const plistPath = getLaunchdPlistPath(homeDir, scope);
    const manager = scope === "system" ? "launchd-daemon" : "launchd";
    if (action === "stop") {
      const res =
        scope === "system"
          ? await runCmd("launchctl", ["bootout", "system", plistPath])
          : await runCmd("launchctl", ["unload", plistPath]);
      return {
        ok: res.ok,
        platform,
        manager,
        scope,
        unitPath: plistPath,
        serviceName: LAUNCHD_LABEL,
        status: res.ok ? "stopped" : "error",
        message: res.ok ? `Stopped ${LAUNCHD_LABEL}.` : res.stderr || "Failed to stop launchd service.",
      };
    }
    if (action === "restart") {
      await runCmd("launchctl", scope === "system" ? ["bootout", "system", plistPath] : ["unload", plistPath]);
    }
    const res =
      scope === "system"
        ? await runCmd("launchctl", ["bootstrap", "system", plistPath])
        : await runCmd("launchctl", ["load", "-w", plistPath]);
    return {
      ok: res.ok,
      platform,
      manager,
      scope,
      unitPath: plistPath,
      serviceName: LAUNCHD_LABEL,
      status: res.ok ? "running" : "error",
      message: res.ok
        ? `${action === "restart" ? "Restarted" : "Started"} ${LAUNCHD_LABEL}.`
        : res.stderr || "Failed to start launchd service.",
    };
  }
  if (action === "stop") {
    const res = await runCmd("schtasks", ["/End", "/TN", WINDOWS_TASK_NAME]);
    return {
      ok: res.ok,
      platform,
      manager: explicitScope === "system" ? "windows-system-task" : "windows-task",
      scope: explicitScope ?? "user",
      serviceName: WINDOWS_TASK_NAME,
      status: res.ok ? "stopped" : "error",
      message: res.ok ? `Stopped ${WINDOWS_TASK_NAME}.` : res.stderr || "Failed to stop task.",
    };
  }
  if (action === "restart") await runCmd("schtasks", ["/End", "/TN", WINDOWS_TASK_NAME]);
  const res = await runCmd("schtasks", ["/Run", "/TN", WINDOWS_TASK_NAME]);
  return {
    ok: res.ok,
    platform,
    manager: explicitScope === "system" ? "windows-system-task" : "windows-task",
    scope: explicitScope ?? "user",
    serviceName: WINDOWS_TASK_NAME,
    status: res.ok ? "running" : "error",
    message: res.ok ? `${action === "restart" ? "Restarted" : "Started"} ${WINDOWS_TASK_NAME}.` : res.stderr || "Failed to run task.",
  };
}
