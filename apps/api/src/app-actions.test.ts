import { describe, expect, it } from "vitest";
import { buildProviderActionRequest, getAppActions } from "./services/app-actions.js";

describe("app provider actions", () => {
  it("registers real actions for GitHub, Coolify, and Docker", () => {
    expect(getAppActions("github").map((a) => a.id)).toContain("github.repos.list");
    expect(getAppActions("github").map((a) => a.id)).toContain("github.issues.create");
    expect(getAppActions("coolify").map((a) => a.id)).toContain("coolify.deploy.trigger");
    expect(getAppActions("docker").map((a) => a.id)).toContain("docker.containers.list");
    expect(getAppActions("docker").map((a) => a.id)).toContain("docker.container.restart");
  });

  it("builds valid GitHub issue create requests with safe headers", () => {
    const req = buildProviderActionRequest("github", "github.issues.create", {
      owner: "myshell-org",
      repo: "agent-core",
      title: "High memory warning",
      body: "Observed 91% RAM usage on node-01",
    });
    expect(req.ok).toBe(true);
    if (!req.ok) return;
    expect(req.method).toBe("POST");
    expect(req.path).toBe("/repos/myshell-org/agent-core/issues");
    expect(req.headers["Accept"]).toBe("application/vnd.github+json");
    expect(req.headers["X-GitHub-Api-Version"]).toBe("2022-11-28");
    expect(req.body).toEqual({
      title: "High memory warning",
      body: "Observed 91% RAM usage on node-01",
    });
  });

  it("rejects path traversal and missing params on GitHub, Coolify, and Docker", () => {
    expect(
      buildProviderActionRequest("github", "github.issues.list", {
        owner: "../etc",
        repo: "passwd",
      }),
    ).toEqual({ ok: false, error: "invalid-param:owner" });

    expect(
      buildProviderActionRequest("coolify", "coolify.deploy.trigger", {}),
    ).toEqual({ ok: false, error: "missing-param:uuid" });

    expect(
      buildProviderActionRequest("docker", "docker.container.logs", {
        id: "nginx\r\nX-Injected: 1",
      }),
    ).toEqual({ ok: false, error: "invalid-param:id" });
  });

  it("builds Coolify deploy and Docker restart paths cleanly", () => {
    const deploy = buildProviderActionRequest("coolify", "coolify.deploy.trigger", {
      uuid: "app-uuid-42",
      force: "true",
    });
    expect(deploy.ok).toBe(true);
    if (deploy.ok) {
      expect(deploy.method).toBe("POST");
      expect(deploy.path).toBe("/api/v1/deploy?uuid=app-uuid-42&force=true");
    }

    const restart = buildProviderActionRequest("docker", "docker.container.restart", {
      id: "web_proxy-01",
    });
    expect(restart.ok).toBe(true);
    if (restart.ok) {
      expect(restart.method).toBe("POST");
      expect(restart.path).toBe("/containers/web_proxy-01/restart");
      expect(restart.action.risk).toBe("write");
    }
  });
});
