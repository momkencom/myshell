import { describe, expect, it } from "vitest";
import type { EnvVariableRecord } from "@myshell/contracts";
import {
  buildAuthHeadersForService,
  filterAiReadableEnv,
  planTwoWayEnvSync,
  validateServiceEndpointUrl,
  resolveServiceTargetUrl,
  readResponseTextLimited,
} from "./proxy-security.js";
import { resolveConsoleToolSpec } from "./device-console-tools.js";

describe("proxy-security and runtime console specs", () => {
  it("enforces SSRF guards per transport while blocking cloud metadata endpoints", () => {
    expect(validateServiceEndpointUrl("http://169.254.169.254/latest/meta-data", "device-tunnel")).toEqual({
      ok: false,
      error: "metadata-host-blocked",
    });
    expect(validateServiceEndpointUrl("http://metadata.google.internal", "direct-http")).toEqual({
      ok: false,
      error: "metadata-host-blocked",
    });
    expect(validateServiceEndpointUrl("ftp://files.example.com", "direct-http")).toEqual({
      ok: false,
      error: "unsupported-url-scheme",
    });
    expect(validateServiceEndpointUrl("http://127.0.0.1:8000", "direct-http")).toEqual({
      ok: false,
      error: "private-host-requires-device-tunnel",
    });
    expect(validateServiceEndpointUrl("http://192.168.1.40:9000", "direct-http")).toEqual({
      ok: false,
      error: "private-host-requires-device-tunnel",
    });

    const tunneledLocal = validateServiceEndpointUrl("http://127.0.0.1:8000/api/v1", "device-tunnel");
    expect(tunneledLocal.ok).toBe(true);

    const directPublic = validateServiceEndpointUrl("https://api.coolify.example.com", "direct-http");
    expect(directPublic.ok).toBe(true);
  });


  it("rejects IPv6 literals for direct HTTP until destinations can be pinned", () => {
    expect(validateServiceEndpointUrl("http://[::1]:8080", "direct-http")).toEqual({
      ok: false,
      error: "ipv6-direct-host-not-supported",
    });
    expect(validateServiceEndpointUrl("https://[fd00::1]", "direct-http")).toEqual({
      ok: false,
      error: "ipv6-direct-host-not-supported",
    });
    expect(validateServiceEndpointUrl("http://[fe80::1]", "direct-http")).toEqual({
      ok: false,
      error: "ipv6-direct-host-not-supported",
    });
    expect(validateServiceEndpointUrl("http://[::1]:8080", "device-tunnel").ok).toBe(true);
  });

  it("bounds upstream response reads and cancels oversized bodies", async () => {
    const result = await readResponseTextLimited(new Response("x".repeat(128)), 32);
    expect(result).toEqual({ text: "x".repeat(32), truncated: true });
    const complete = await readResponseTextLimited(new Response("small"), 32);
    expect(complete).toEqual({ text: "small", truncated: false });
  });

  it("keeps service request paths on the configured origin", () => {
    const base = new URL("https://api.example.com/v1/");
    expect(resolveServiceTargetUrl(base, "health")).toEqual({
      ok: true,
      url: new URL("https://api.example.com/v1/health"),
    });
    expect(resolveServiceTargetUrl(base, "/health")).toEqual({
      ok: true,
      url: new URL("https://api.example.com/health"),
    });
    expect(resolveServiceTargetUrl(base, "//attacker.example/collect")).toEqual({
      ok: false,
      error: "cross-origin-service-path-blocked",
    });
    expect(resolveServiceTargetUrl(base, "\\\\attacker.example\\collect")).toEqual({
      ok: false,
      error: "invalid-service-path",
    });
  });

  it("rejects endpoint URLs containing embedded credentials", () => {
    expect(validateServiceEndpointUrl("https://user:pass@api.example.com", "direct-http")).toEqual({
      ok: false,
      error: "endpoint-credentials-not-allowed",
    });
  });

  it("constructs auth headers cleanly for bearer, api-key, basic, and none", () => {
    expect(buildAuthHeadersForService("none", "abc")).toEqual({});
    expect(buildAuthHeadersForService("bearer", "tok123")).toEqual({
      Authorization: "Bearer tok123",
    });
    expect(buildAuthHeadersForService("api-key", "k999", "X-Coolify-Token")).toEqual({
      "X-Coolify-Token": "k999",
    });
    expect(buildAuthHeadersForService("api-key", "k999", "Invalid Header!\r\n")).toEqual({
      "X-API-Key": "k999",
    });
    expect(buildAuthHeadersForService("basic", "admin:pass")).toEqual({
      Authorization: `Basic ${Buffer.from("admin:pass", "utf8").toString("base64")}`,
    });
  });

  it("plans two-way env sync merges, pushes, pulls, and conflicts accurately", () => {
    const cloudEntries = [
      {
        id: "e1",
        key: "COOLIFY_URL",
        value: "http://127.0.0.1:8000",
        isSecret: false,
        syncDirection: "two-way" as const,
        syncStatus: "pending-push",
      },
      {
        id: "e2",
        key: "EXISTING_SAME",
        value: "42",
        isSecret: false,
        syncDirection: "two-way" as const,
        syncStatus: "synced",
      },
      {
        id: "e3",
        key: "CONFLICT_VAR",
        value: "cloud-val",
        isSecret: false,
        syncDirection: "two-way" as const,
        syncStatus: "synced",
      },
    ];
    const deviceEntries = [
      { key: "EXISTING_SAME", value: "42" },
      { key: "CONFLICT_VAR", value: "device-val" },
      { key: "NEW_FROM_DEVICE", value: "hello" },
    ];

    const plan = planTwoWayEnvSync(cloudEntries, deviceEntries, "two-way");
    expect(plan.toPush.map((p) => p.key)).toEqual(["COOLIFY_URL", "CONFLICT_VAR"]);
    expect(plan.toUpsertFromDevice).toEqual([{ key: "NEW_FROM_DEVICE", value: "hello" }]);
    expect(plan.conflicts).toEqual([
      { key: "CONFLICT_VAR", cloudValue: "cloud-val", deviceValue: "device-val" },
    ]);

    const pullPlan = planTwoWayEnvSync(cloudEntries, deviceEntries, "pull");
    expect(pullPlan.toPush).toEqual([]);
    expect(pullPlan.toUpsertFromDevice.map((x) => x.key).sort()).toEqual([
      "CONFLICT_VAR",
      "NEW_FROM_DEVICE",
    ]);
  });

  it("filters AI-readable env vars and redacts secret entries", () => {
    const vars: EnvVariableRecord[] = [
      {
        id: "1",
        key: "PUBLIC_URL",
        value: "https://app.internal",
        isSecret: false,
        scope: "ai-readable",
        syncDirection: "two-way",
        syncStatus: "synced",
        updatedAt: "2026-12-17T00:00:00.000Z",
      },
      {
        id: "2",
        key: "AI_SECRET_TOKEN",
        value: "••••••••",
        isSecret: true,
        scope: "ai-readable",
        syncDirection: "push-only",
        syncStatus: "synced",
        updatedAt: "2026-12-17T00:00:00.000Z",
      },
      {
        id: "3",
        key: "DEVICE_ONLY_VAR",
        value: "private",
        isSecret: false,
        scope: "device",
        targetId: "dev-1",
        syncDirection: "two-way",
        syncStatus: "synced",
        updatedAt: "2026-12-17T00:00:00.000Z",
      },
    ];

    expect(filterAiReadableEnv(vars)).toEqual([
      { key: "PUBLIC_URL", value: "https://app.internal", scope: "ai-readable", isSecret: false },
      { key: "AI_SECRET_TOKEN", value: "[SECRET_REDACTED]", scope: "ai-readable", isSecret: true },
    ]);
  });

  it("resolves new runtime console specs for docker, nginx, systemctl, env, and proxy", () => {
    expect(resolveConsoleToolSpec("docker.ps")?.risk).toBe("read");
    expect(resolveConsoleToolSpec("docker.action")?.risk).toBe("write");
    expect(resolveConsoleToolSpec("nginx.test")?.risk).toBe("read");
    expect(resolveConsoleToolSpec("nginx.reload")?.risk).toBe("write");
    expect(resolveConsoleToolSpec("systemctl.status")?.risk).toBe("read");
    expect(resolveConsoleToolSpec("systemctl.action")?.risk).toBe("privileged");
    expect(resolveConsoleToolSpec("env.sync_pull")?.risk).toBe("read");
    expect(resolveConsoleToolSpec("env.sync_push")?.risk).toBe("write");
    expect(resolveConsoleToolSpec("proxy.http_request")?.risk).toBe("read");
  });
});
