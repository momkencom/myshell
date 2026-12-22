import { describe, expect, it } from "vitest";
import {
  buildWindowsTaskCreateArgs,
  LAUNCHD_LABEL,
  renderLaunchdPlist,
  renderSystemdServiceUnit,
  renderSystemdSystemServiceUnit,
  SYSTEMD_SERVICE_NAME,
  WINDOWS_TASK_NAME,
} from "./service.js";

describe("agent OS background service templates", () => {
  const baseOptions = {
    nodePath: "/usr/local/bin/node",
    agentScriptPath: "/opt/myshell/agent.mjs",
    configDir: "/home/dev/.myshell",
  };

  it("renders a hardened systemd user unit with restart policy and no root requirement", () => {
    const unit = renderSystemdServiceUnit(baseOptions);
    expect(unit).toContain("ExecStart=\"/usr/local/bin/node\" \"/opt/myshell/agent.mjs\"");
    expect(unit).toContain('Environment="MYSHELL_CONFIG_DIR=/home/dev/.myshell"');
    expect(unit).toContain("Restart=always");
    expect(unit).toContain("RestartSec=5");
    expect(unit).toContain("NoNewPrivileges=true");
    expect(unit).toContain("PrivateTmp=true");
    expect(unit).toContain("WantedBy=default.target");
    expect(SYSTEMD_SERVICE_NAME).toBe("myshell-agent.service");
  });

  it("renders a hardened systemd system unit with multi-user target and ProtectSystem", () => {
    const unit = renderSystemdSystemServiceUnit({
      ...baseOptions,
      scope: "system",
      serviceUser: "myshell",
    });
    expect(unit).toContain("User=myshell");
    expect(unit).toContain("ProtectSystem=strict");
    expect(unit).toContain("ReadWritePaths=/home/dev/.myshell");
    expect(unit).toContain("WantedBy=multi-user.target");
    expect(() =>
      renderSystemdSystemServiceUnit({
        ...baseOptions,
        scope: "system",
        serviceUser: "bad user;rm -rf /",
      }),
    ).toThrow("invalid-service-user");
  });

  it("renders a macOS launchd plist with XML escaping and KeepAlive", () => {
    const plist = renderLaunchdPlist({
      nodePath: "/usr/local/bin/node",
      agentScriptPath: "/Users/a&b/myshell/agent.mjs",
      configDir: "/Users/a&b/.myshell",
    });
    expect(plist).toContain(`<string>${LAUNCHD_LABEL}</string>`);
    expect(plist).toContain("<string>/Users/a&amp;b/myshell/agent.mjs</string>");
    expect(plist).toContain("<key>RunAtLoad</key>");
    expect(plist).toContain("<key>KeepAlive</key>");
    expect(plist).toContain("<string>/Users/a&amp;b/.myshell/logs/agent.out.log</string>");
    expect(plist).not.toContain("/Users/a&b/");
  });

  it("builds safe schtasks arguments without shell interpolation for user and system scope", () => {
    const userArgs = buildWindowsTaskCreateArgs(baseOptions);
    expect(userArgs).toEqual([
      "/Create",
      "/F",
      "/SC",
      "ONLOGON",
      "/TN",
      WINDOWS_TASK_NAME,
      "/TR",
      '"/usr/local/bin/node" "/opt/myshell/agent.mjs"',
    ]);
    const sysArgs = buildWindowsTaskCreateArgs({ ...baseOptions, scope: "system" });
    expect(sysArgs).toEqual([
      "/Create",
      "/F",
      "/SC",
      "ONSTART",
      "/RU",
      "SYSTEM",
      "/TN",
      WINDOWS_TASK_NAME,
      "/TR",
      '"/usr/local/bin/node" "/opt/myshell/agent.mjs"',
    ]);
  });

  it("rejects control characters and newlines in service paths", () => {
    expect(() =>
      renderSystemdServiceUnit({
        ...baseOptions,
        agentScriptPath: "/opt/myshell/agent.mjs\nExecStart=/bin/sh",
      }),
    ).toThrow("invalid-service-agent-path");
    expect(() =>
      renderLaunchdPlist({
        ...baseOptions,
        configDir: "/tmp/bad\0dir",
      }),
    ).toThrow("invalid-service-config-dir");
    expect(() =>
      buildWindowsTaskCreateArgs({
        ...baseOptions,
        nodePath: "node\r\nwhoami",
      }),
    ).toThrow("invalid-service-node-path");
  });
});
