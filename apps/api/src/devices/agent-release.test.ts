import http from "node:http";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildChecksumsManifest,
  compareAgentVersions,
  getLatestAgentReleaseInfo,
  resolveLatestAgentVersion,
} from "./agent-release.js";
import { mountAgentInstallerRoutes } from "./agent-installer.js";

describe("agent-release utilities", () => {
  it("resolves latest agent version from agent-go DefaultVersion", () => {
    const version = resolveLatestAgentVersion();
    expect(version).toMatch(/^\d+\.\d+\.\d+/);
  });


  it("includes the packaged source tarball in the checksum manifest", () => {
    const distDir = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-agent-dist-"));
    try {
      fs.writeFileSync(path.join(distDir, "myshell-agent-linux-amd64"), "binary");
      fs.writeFileSync(path.join(distDir, "myshell-agent-go-src.tar.gz"), "source archive");

      const manifest = buildChecksumsManifest(distDir);
      const sourceHash = createHash("sha256").update("source archive").digest("hex");
      expect(manifest).toContain(`${sourceHash}  myshell-agent-go-src.tar.gz`);
      expect(manifest).toMatch(/^[a-f0-9]{64}  myshell-agent-linux-amd64$/m);
    } finally {
      fs.rmSync(distDir, { recursive: true, force: true });
    }
  });

  it("compares installed and latest agent versions accurately while ignoring channel suffixes", () => {
    expect(compareAgentVersions("1.0.0-go", "1.0.0-go")).toEqual({
      installedVersion: "1.0.0-go",
      latestVersion: "1.0.0-go",
      comparison: "up-to-date",
      updateAvailable: false,
    });

    expect(compareAgentVersions("v1.0.0", "1.0.0-go")).toEqual({
      installedVersion: "1.0.0",
      latestVersion: "1.0.0-go",
      comparison: "up-to-date",
      updateAvailable: false,
    });

    expect(compareAgentVersions("0.9.0-go", "1.0.0-go")).toEqual({
      installedVersion: "0.9.0-go",
      latestVersion: "1.0.0-go",
      comparison: "outdated",
      updateAvailable: true,
    });

    expect(compareAgentVersions("1.0.0-rc1", "1.0.0-go")).toEqual({
      installedVersion: "1.0.0-rc1",
      latestVersion: "1.0.0-go",
      comparison: "outdated",
      updateAvailable: true,
    });

    expect(compareAgentVersions("1.2.0-go", "1.0.0-go")).toEqual({
      installedVersion: "1.2.0-go",
      latestVersion: "1.0.0-go",
      comparison: "ahead",
      updateAvailable: false,
    });

    expect(compareAgentVersions("", "1.0.0-go")).toEqual({
      installedVersion: "unknown",
      latestVersion: "1.0.0-go",
      comparison: "unknown",
      updateAvailable: false,
    });
  });

  it("builds release metadata with sanitized serverUrl and source tarball flag", () => {
    const info = getLatestAgentReleaseInfo("https://shell.momken.com/");
    expect(info.latestVersion).toBe(resolveLatestAgentVersion());
    expect(info.tag).toBe(`v${info.latestVersion}`);
    expect(info.serverUrl).toBe("https://shell.momken.com");
    expect(info.sourceTarballAvailable).toBe(true);
    expect(info.sourceTarballPath).toBe("/install/releases/myshell-agent-go-src.tar.gz");
  });
});

describe("GET /install/releases/latest.json", () => {
  let server: http.Server;
  let baseUrl = "";

  beforeAll(async () => {
    const app = express();
    mountAgentInstallerRoutes(app);
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("failed-to-bind");
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  it("returns latest client release metadata JSON", async () => {
    const res = await fetch(`${baseUrl}/install/releases/latest.json`, {
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": "shell.momken.com",
      },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = (await res.json()) as ReturnType<typeof getLatestAgentReleaseInfo>;
    expect(body.latestVersion).toBe(resolveLatestAgentVersion());
    expect(body.serverUrl).toBe("https://shell.momken.com");
    expect(body.sourceTarballAvailable).toBe(true);
  });
});
