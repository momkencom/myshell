import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  buildPowerShellInstallScript,
  buildStandaloneAgentBundle,
  buildUnixInstallScript,
  resolvePublicOrigin,
} from "./agent-bundle.js";

const execFileAsync = promisify(execFile);

describe("agent-bundle", () => {
  it("resolvePublicOrigin validates protocol and host against header injection", () => {
    expect(
      resolvePublicOrigin({
        "x-forwarded-proto": "https",
        "x-forwarded-host": "myshell.example.com",
      }),
    ).toBe("https://myshell.example.com");

    expect(
      resolvePublicOrigin({
        "x-forwarded-proto": "javascript",
        "x-forwarded-host": "evil.com'; rm -rf / #",
      }),
    ).toBe("http://127.0.0.1:3000");
  });

  it("install scripts download standalone agent.mjs without double-enrolling", () => {
    const sh = buildUnixInstallScript("https://app.myshell.test");
    expect(sh).toMatch(/\/agent\.mjs/);
    expect(sh).not.toMatch(/\/v1\/agents\/enroll/);
    expect(sh).toMatch(/exec node "\$AGENT_PATH"/);

    const ps = buildPowerShellInstallScript("https://app.myshell.test");
    expect(ps).toMatch(/\/agent\.mjs/);
    expect(ps).not.toMatch(/\/v1\/agents\/enroll/);
  });

  it("buildStandaloneAgentBundle runs in an isolated tmp folder with no node_modules", async () => {
    const bundle = await buildStandaloneAgentBundle();
    expect(bundle.length).toBeGreaterThan(5_000);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "myshell-agent-bundle-test-"));
    const agentFile = path.join(tmpDir, "agent.mjs");
    const cfgDir = path.join(tmpDir, "cfg");
    try {
      await fs.writeFile(agentFile, bundle, "utf8");
      const helpRes = await execFileAsync(process.execPath, [agentFile, "--help"], {
        cwd: tmpDir,
        env: { ...process.env, MYSHELL_CONFIG_DIR: cfgDir },
      });
      expect(helpRes.stdout).toMatch(/MyShell Connector Agent/);

      const statusRes = await execFileAsync(process.execPath, [agentFile, "--status"], {
        cwd: tmpDir,
        env: { ...process.env, MYSHELL_CONFIG_DIR: cfgDir },
      });
      expect(statusRes.stdout).toMatch(/Status: Unpaired/);
      expect(statusRes.stdout).toMatch(/Local policy: mode=read-only/);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
