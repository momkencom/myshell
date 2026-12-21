import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  buildPowerShellInstallScript,
  buildStandaloneAgentBundle,
  buildUnixInstallScript,
  getAgentDistributionStatus,
  resolvePublicOrigin,
  sanitizeGitHubRepo,
  sanitizeNpmPackage,
  sanitizeReleaseTag,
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

  it("sanitizes npm package, github repo, and release tag inputs", () => {
    expect(sanitizeGitHubRepo("acme/myshell")).toBe("acme/myshell");
    expect(sanitizeGitHubRepo("bad; rm -rf /")).toBe("");
    expect(sanitizeNpmPackage("@myshell/agent@1.0.0")).toBe("@myshell/agent@1.0.0");
    expect(sanitizeNpmPackage("@myshell/agent;whoami")).toBe("@myshell/agent");
    expect(sanitizeReleaseTag("v0.5.1")).toBe("v0.5.1");
    expect(sanitizeReleaseTag("v1;curl evil.com")).toBe("latest");
  });

  it("install scripts download standalone agent.mjs without double-enrolling and include GitHub fallback", () => {
    const sh = buildUnixInstallScript("https://app.myshell.test", { githubRepo: "acme/myshell" });
    expect(sh).toMatch(/\/agent\.mjs/);
    expect(sh).not.toMatch(/\/v1\/agents\/enroll/);
    expect(sh).toMatch(/exec node "\$AGENT_PATH"/);
    expect(sh).toMatch(/try_install_from_npm/);
    expect(sh).toMatch(/try_install_from_github_release/);

    const ps = buildPowerShellInstallScript("https://app.myshell.test", { githubRepo: "acme/myshell" });
    expect(ps).toMatch(/\/agent\.mjs/);
    expect(ps).not.toMatch(/\/v1\/agents\/enroll/);
    expect(ps).toMatch(/Try-InstallFromNpm/);
    expect(ps).toMatch(/Try-InstallFromGitHubRelease/);
    expect(ps).toMatch(/agent\\.mjs\\.sha256/);
  });

  it("falls back to GitHub Releases with SHA-256 verification when npm fails with E404", async () => {
    const ghScript = "console.log('GITHUB_RELEASE_AGENT_OK:' + process.argv.slice(2).join(','));\n";
    const ghSha = crypto.createHash("sha256").update(ghScript, "utf8").digest("hex");
    const srvScript = "console.log('SERVER_FALLBACK_AGENT_OK:' + process.argv.slice(2).join(','));\n";
    const srvSha = crypto.createHash("sha256").update(srvScript, "utf8").digest("hex");

    const server = http.createServer((req, res) => {
      if (req.url === "/acme/myshell/releases/latest/download/agent.mjs") {
        res.writeHead(200, { "Content-Type": "application/javascript" });
        res.end(ghScript);
        return;
      }
      if (req.url === "/acme/myshell/releases/latest/download/agent.mjs.sha256") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end(`${ghSha}  agent.mjs\n`);
        return;
      }
      if (req.url === "/tampered/repo/releases/latest/download/agent.mjs") {
        res.writeHead(200, { "Content-Type": "application/javascript" });
        res.end(ghScript);
        return;
      }
      if (req.url === "/tampered/repo/releases/latest/download/agent.mjs.sha256") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end(`${"0".repeat(64)}  agent.mjs\n`);
        return;
      }
      if (req.url === "/agent.mjs") {
        res.writeHead(200, { "Content-Type": "application/javascript" });
        res.end(srvScript);
        return;
      }
      if (req.url === "/agent.mjs.sha256") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end(`${srvSha}  agent.mjs\\n`);
        return;
      }
      res.writeHead(404);
      res.end("Not Found");
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "myshell-installer-fallback-"));
    try {
      const binDir = path.join(tmpDir, "fake-bin");
      await fs.mkdir(binDir, { recursive: true });
      const fakeNpmPath = path.join(binDir, "npm");
      await fs.writeFile(
        fakeNpmPath,
        "#!/usr/bin/env bash\necho 'npm error code E404' >&2\nexit 1\n",
        { mode: 0o755 },
      );

      // 1) npm E404 -> falls back to GitHub Releases and verifies SHA-256 checksum
      const cfg1 = path.join(tmpDir, "cfg-gh");
      const sh1 = buildUnixInstallScript(baseUrl, { githubRepo: "acme/myshell" });
      const installer1 = path.join(tmpDir, "install1.sh");
      await fs.writeFile(installer1, sh1, { mode: 0o755 });
      const res1 = await execFileAsync("bash", [installer1, "--code", "MSH-1111-2222"], {
        cwd: tmpDir,
        env: {
          ...process.env,
          PATH: `${binDir}:${process.env["PATH"] ?? ""}`,
          MYSHELL_CONFIG_DIR: cfg1,
          MYSHELL_AGENT_GITHUB_BASE_URL: baseUrl,
        },
      });
      expect(res1.stdout).toMatch(/npm registry resolution failed for '@myshell\/agent'/);
      expect(res1.stdout).toMatch(/Verified SHA-256 checksum/);
      expect(res1.stdout).toMatch(/GITHUB_RELEASE_AGENT_OK:--server,http:\/\/127\.0\.0\.1:/);

      // 2) Corrupt GitHub checksum -> rejects release and falls back to server /agent.mjs
      const cfg2 = path.join(tmpDir, "cfg-srv");
      const sh2 = buildUnixInstallScript(baseUrl, { githubRepo: "tampered/repo" });
      const installer2 = path.join(tmpDir, "install2.sh");
      await fs.writeFile(installer2, sh2, { mode: 0o755 });
      const res2 = await execFileAsync("bash", [installer2, "--code", "MSH-3333-4444"], {
        cwd: tmpDir,
        env: {
          ...process.env,
          PATH: `${binDir}:${process.env["PATH"] ?? ""}`,
          MYSHELL_CONFIG_DIR: cfg2,
          MYSHELL_AGENT_GITHUB_BASE_URL: baseUrl,
        },
      });
      expect(res2.stdout).toMatch(/Checksum verification failed/);
      expect(res2.stdout).toMatch(/GitHub Releases download failed for 'tampered\/repo'/);
      expect(res2.stdout).toMatch(/SERVER_FALLBACK_AGENT_OK:--server,http:\/\/127\.0\.0\.1:/);

      // 3) Succeeding npm package resolution installs directly from npm package bin
      const cfg3 = path.join(tmpDir, "cfg-npm");
      const okNpmPath = path.join(binDir, "npm");
      await fs.writeFile(
        okNpmPath,
        [
          "#!/usr/bin/env bash",
          'PREFIX_DIR="$2"',
          'PKG_DIR="$PREFIX_DIR/node_modules/@myshell/agent"',
          'mkdir -p "$PKG_DIR/dist"',
          'cat <<\'PKG\' > "$PKG_DIR/package.json"',
          '{"name":"@myshell/agent","version":"0.5.1","bin":{"myshell-agent":"./dist/cli.mjs"}}',
          "PKG",
          'cat <<\'CLI\' > "$PKG_DIR/dist/cli.mjs"',
          "console.log('NPM_PACKAGE_AGENT_OK:' + process.argv.slice(2).join(','));",
          "CLI",
          "exit 0",
        ].join("\n"),
        { mode: 0o755 },
      );
      const res3 = await execFileAsync("bash", [installer1, "--code", "MSH-5555-6666"], {
        cwd: tmpDir,
        env: {
          ...process.env,
          PATH: `${binDir}:${process.env["PATH"] ?? ""}`,
          MYSHELL_CONFIG_DIR: cfg3,
          MYSHELL_AGENT_GITHUB_BASE_URL: baseUrl,
        },
      });
      expect(res3.stdout).toMatch(/Resolved MyShell agent from npm package '@myshell\/agent'/);
      expect(res3.stdout).toMatch(/NPM_PACKAGE_AGENT_OK:--server,http:\/\/127\.0\.0\.1:/);
    } finally {
      server.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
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

  it("getAgentDistributionStatus reports accurate SHA-256 digests and 3-tier fallback chain", async () => {
    const status = await getAgentDistributionStatus("https://myshell.example.com", {
      githubRepo: "acme/myshell",
      releaseTag: "v0.5.1",
    });

    expect(status.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(status.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(status.installerSha256.unix).toMatch(/^[a-f0-9]{64}$/);
    expect(status.installerSha256.powershell).toMatch(/^[a-f0-9]{64}$/);

    const bundle = await buildStandaloneAgentBundle();
    const expectedBundleSha = crypto.createHash("sha256").update(bundle, "utf8").digest("hex");
    expect(status.sha256).toBe(expectedBundleSha);

    const expectedUnixSha = crypto
      .createHash("sha256")
      .update(
        buildUnixInstallScript("https://myshell.example.com", {
          githubRepo: "acme/myshell",
          releaseTag: "v0.5.1",
        }),
        "utf8",
      )
      .digest("hex");
    expect(status.installerSha256.unix).toBe(expectedUnixSha);

    expect(status.fallbackChain.map((t) => t.id)).toEqual(["npm", "github-release", "server"]);
    expect(status.fallbackChain[1]?.configured).toBe(true);
    expect(status.fallbackChain[1]?.target).toBe(
      "https://github.com/acme/myshell/releases/download/v0.5.1/agent.mjs",
    );
    expect(status.fallbackChain[2]?.target).toBe("https://myshell.example.com/agent.mjs");

    const unconfigured = await getAgentDistributionStatus("https://myshell.example.com");
    expect(unconfigured.fallbackChain[1]?.configured).toBe(false);
    expect(unconfigured.fallbackChain[1]?.probeStatus).toBe("not-configured");
  });
});
