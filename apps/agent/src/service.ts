import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const SYSTEMD_SERVICE_NAME = "myshell-agent.service";
export const LAUNCHD_LABEL = "io.myshell.agent";
export const WINDOWS_TASK_NAME = "MyShellConnectorAgent";

export interface ServiceInstallOptions {
  nodePath: string;
  agentScriptPath: string;
  configDir: string;
  platform?: NodeJS.Platform;
  homeDir?: string;
}

export interface ServiceActionResult {
  ok: boolean;
  platform: NodeJS.Platform;
  manager: "systemd-user" | "launchd" | "windows-task";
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

function getSystemdUnitPath(homeDir: string): string {
  return path.join(homeDir, ".config", "systemd", "user", SYSTEMD_SERVICE_NAME);
}

function getLaunchdPlistPath(homeDir: string): string {
  return path.join(homeDir, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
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
  const configDir = validateServicePath(options.configDir, "config-dir");
  await fs.mkdir(path.join(configDir, "logs"), { recursive: true, mode: 0o700 });

  if (platform === "linux") {
    const unitPath = getSystemdUnitPath(homeDir);
    await fs.mkdir(path.dirname(unitPath), { recursive: true });
    await fs.writeFile(unitPath, renderSystemdServiceUnit(options), { mode: 0o644 });
    await runCmd("systemctl", ["--user", "daemon-reload"]);
    const enableRes = await runCmd("systemctl", ["--user", "enable", "--now", SYSTEMD_SERVICE_NAME]);
    if (!enableRes.ok) {
      return {
        ok: true,
        platform,
        manager: "systemd-user",
        unitPath,
        serviceName: SYSTEMD_SERVICE_NAME,
        status: "installed",
        message:
          `Installed systemd user unit at ${unitPath}. Start it with: systemctl --user enable --now ${SYSTEMD_SERVICE_NAME}` +
          (enableRes.stderr ? ` (${enableRes.stderr})` : ""),
      };
    }
    return {
      ok: true,
      platform,
      manager: "systemd-user",
      unitPath,
      serviceName: SYSTEMD_SERVICE_NAME,
      status: "running",
      message: `Installed and started systemd user service ${SYSTEMD_SERVICE_NAME} (${unitPath}).`,
    };
  }

  if (platform === "darwin") {
    const plistPath = getLaunchdPlistPath(homeDir);
    await fs.mkdir(path.dirname(plistPath), { recursive: true });
    await fs.writeFile(plistPath, renderLaunchdPlist(options), { mode: 0o644 });
    await runCmd("launchctl", ["unload", plistPath]);
    const loadRes = await runCmd("launchctl", ["load", "-w", plistPath]);
    return {
      ok: true,
      platform,
      manager: "launchd",
      unitPath: plistPath,
      serviceName: LAUNCHD_LABEL,
      status: loadRes.ok ? "running" : "installed",
      message: loadRes.ok
        ? `Installed and started launchd agent ${LAUNCHD_LABEL} (${plistPath}).`
        : `Installed launchd plist at ${plistPath}. Load it with: launchctl load -w "${plistPath}"`,
    };
  }

  // Windows scheduled task on logon
  const createArgs = buildWindowsTaskCreateArgs(options);
  const createRes = await runCmd("schtasks", createArgs);
  if (!createRes.ok) {
    return {
      ok: false,
      platform,
      manager: "windows-task",
      serviceName: WINDOWS_TASK_NAME,
      status: "error",
      message: createRes.stderr || "Failed to create Windows Scheduled Task.",
    };
  }
  const runRes = await runCmd("schtasks", ["/Run", "/TN", WINDOWS_TASK_NAME]);
  return {
    ok: true,
    platform,
    manager: "windows-task",
    serviceName: WINDOWS_TASK_NAME,
    status: runRes.ok ? "running" : "installed",
    message: runRes.ok
      ? `Installed and started Windows Scheduled Task "${WINDOWS_TASK_NAME}".`
      : `Installed Windows Scheduled Task "${WINDOWS_TASK_NAME}". It will run on next logon.`,
  };
}

export async function uninstallAgentService(homeDir = os.homedir()): Promise<ServiceActionResult> {
  const platform = process.platform;
  if (platform === "linux") {
    const unitPath = getSystemdUnitPath(homeDir);
    await runCmd("systemctl", ["--user", "disable", "--now", SYSTEMD_SERVICE_NAME]);
    await fs.unlink(unitPath).catch(() => undefined);
    await runCmd("systemctl", ["--user", "daemon-reload"]);
    return {
      ok: true,
      platform,
      manager: "systemd-user",
      unitPath,
      serviceName: SYSTEMD_SERVICE_NAME,
      status: "not-installed",
      message: `Removed systemd user service ${SYSTEMD_SERVICE_NAME}.`,
    };
  }
  if (platform === "darwin") {
    const plistPath = getLaunchdPlistPath(homeDir);
    await runCmd("launchctl", ["unload", "-w", plistPath]);
    await fs.unlink(plistPath).catch(() => undefined);
    return {
      ok: true,
      platform,
      manager: "launchd",
      unitPath: plistPath,
      serviceName: LAUNCHD_LABEL,
      status: "not-installed",
      message: `Removed launchd agent ${LAUNCHD_LABEL}.`,
    };
  }
  await runCmd("schtasks", ["/End", "/TN", WINDOWS_TASK_NAME]);
  await runCmd("schtasks", ["/Delete", "/F", "/TN", WINDOWS_TASK_NAME]);
  return {
    ok: true,
    platform,
    manager: "windows-task",
    serviceName: WINDOWS_TASK_NAME,
    status: "not-installed",
    message: `Removed Windows Scheduled Task "${WINDOWS_TASK_NAME}".`,
  };
}

export async function getAgentServiceStatus(homeDir = os.homedir()): Promise<ServiceActionResult> {
  const platform = process.platform;
  if (platform === "linux") {
    const unitPath = getSystemdUnitPath(homeDir);
    const exists = await fs.access(unitPath).then(() => true, () => false);
    if (!exists) {
      return {
        ok: true,
        platform,
        manager: "systemd-user",
        unitPath,
        serviceName: SYSTEMD_SERVICE_NAME,
        status: "not-installed",
        message: "Service is not installed. Run with --install-service to register it.",
      };
    }
    const active = await runCmd("systemctl", ["--user", "is-active", SYSTEMD_SERVICE_NAME]);
    const isRunning = active.ok && active.stdout === "active";
    return {
      ok: true,
      platform,
      manager: "systemd-user",
      unitPath,
      serviceName: SYSTEMD_SERVICE_NAME,
      status: isRunning ? "running" : "stopped",
      message: `Service ${SYSTEMD_SERVICE_NAME} is ${isRunning ? "active (running)" : active.stdout || "stopped"}.`,
    };
  }
  if (platform === "darwin") {
    const plistPath = getLaunchdPlistPath(homeDir);
    const exists = await fs.access(plistPath).then(() => true, () => false);
    if (!exists) {
      return {
        ok: true,
        platform,
        manager: "launchd",
        unitPath: plistPath,
        serviceName: LAUNCHD_LABEL,
        status: "not-installed",
        message: "Service is not installed. Run with --install-service to register it.",
      };
    }
    const listed = await runCmd("launchctl", ["list", LAUNCHD_LABEL]);
    return {
      ok: true,
      platform,
      manager: "launchd",
      unitPath: plistPath,
      serviceName: LAUNCHD_LABEL,
      status: listed.ok ? "running" : "stopped",
      message: listed.ok ? `launchd agent ${LAUNCHD_LABEL} is loaded.` : `launchd agent ${LAUNCHD_LABEL} is installed but not loaded.`,
    };
  }
  const query = await runCmd("schtasks", ["/Query", "/TN", WINDOWS_TASK_NAME]);
  if (!query.ok) {
    return {
      ok: true,
      platform,
      manager: "windows-task",
      serviceName: WINDOWS_TASK_NAME,
      status: "not-installed",
      message: "Service task is not installed. Run with --install-service to register it.",
    };
  }
  const running = /running/i.test(query.stdout);
  return {
    ok: true,
    platform,
    manager: "windows-task",
    serviceName: WINDOWS_TASK_NAME,
    status: running ? "running" : "installed",
    message: `Windows Scheduled Task "${WINDOWS_TASK_NAME}" is ${running ? "running" : "installed"}.`,
  };
}

export async function controlAgentService(
  action: "start" | "stop" | "restart",
  homeDir = os.homedir(),
): Promise<ServiceActionResult> {
  const platform = process.platform;
  if (platform === "linux") {
    const unitPath = getSystemdUnitPath(homeDir);
    const res = await runCmd("systemctl", ["--user", action, SYSTEMD_SERVICE_NAME]);
    return {
      ok: res.ok,
      platform,
      manager: "systemd-user",
      unitPath,
      serviceName: SYSTEMD_SERVICE_NAME,
      status: res.ok ? (action === "stop" ? "stopped" : "running") : "error",
      message: res.ok
        ? `Service ${SYSTEMD_SERVICE_NAME} ${action} succeeded.`
        : res.stderr || `Failed to ${action} ${SYSTEMD_SERVICE_NAME}.`,
    };
  }
  if (platform === "darwin") {
    const plistPath = getLaunchdPlistPath(homeDir);
    if (action === "stop") {
      const res = await runCmd("launchctl", ["unload", plistPath]);
      return {
        ok: res.ok,
        platform,
        manager: "launchd",
        unitPath: plistPath,
        serviceName: LAUNCHD_LABEL,
        status: res.ok ? "stopped" : "error",
        message: res.ok ? `Stopped ${LAUNCHD_LABEL}.` : res.stderr || "Failed to stop launchd agent.",
      };
    }
    if (action === "restart") await runCmd("launchctl", ["unload", plistPath]);
    const res = await runCmd("launchctl", ["load", "-w", plistPath]);
    return {
      ok: res.ok,
      platform,
      manager: "launchd",
      unitPath: plistPath,
      serviceName: LAUNCHD_LABEL,
      status: res.ok ? "running" : "error",
      message: res.ok ? `${action === "restart" ? "Restarted" : "Started"} ${LAUNCHD_LABEL}.` : res.stderr || "Failed to start launchd agent.",
    };
  }
  if (action === "stop") {
    const res = await runCmd("schtasks", ["/End", "/TN", WINDOWS_TASK_NAME]);
    return {
      ok: res.ok,
      platform,
      manager: "windows-task",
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
    manager: "windows-task",
    serviceName: WINDOWS_TASK_NAME,
    status: res.ok ? "running" : "error",
    message: res.ok ? `${action === "restart" ? "Restarted" : "Started"} ${WINDOWS_TASK_NAME}.` : res.stderr || "Failed to run task.",
  };
}
