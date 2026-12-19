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

  it("registers and validates GitLab, Slack, Linear, Notion, Vercel, Cloudflare, and Sentry actions", () => {
    expect(getAppActions("gitlab").length).toBeGreaterThanOrEqual(4);
    expect(getAppActions("slack").length).toBeGreaterThanOrEqual(3);
    expect(getAppActions("linear").length).toBeGreaterThanOrEqual(3);
    expect(getAppActions("notion").length).toBeGreaterThanOrEqual(3);
    expect(getAppActions("vercel").length).toBeGreaterThanOrEqual(3);
    expect(getAppActions("cloudflare").length).toBeGreaterThanOrEqual(3);
    expect(getAppActions("sentry").length).toBeGreaterThanOrEqual(3);

    const notionPage = buildProviderActionRequest("notion", "notion.page.get", {
      pageId: "123e4567-e89b-12d3-a456-426614174000",
    });
    expect(notionPage.ok).toBe(true);
    if (notionPage.ok) {
      expect(notionPage.headers["Notion-Version"]).toBe("2022-06-28");
      expect(notionPage.path).toBe("/v1/pages/123e4567-e89b-12d3-a456-426614174000");
    }

    const linearIssues = buildProviderActionRequest("linear", "linear.issues.list", {});
    expect(linearIssues.ok).toBe(true);
    if (linearIssues.ok) {
      expect(linearIssues.method).toBe("POST");
      expect(linearIssues.path).toBe("/graphql");
    }

    const slackPost = buildProviderActionRequest("slack", "slack.chat.post", {
      channel: "C0123456789",
      text: "Hello from MyShell",
    });
    expect(slackPost.ok).toBe(true);
    if (slackPost.ok) {
      expect(slackPost.body).toEqual({ channel: "C0123456789", text: "Hello from MyShell" });
    }

    expect(
      buildProviderActionRequest("gitlab", "gitlab.issues.list", { projectId: "../admin" }),
    ).toEqual({ ok: false, error: "invalid-param:projectId" });

    expect(
      buildProviderActionRequest("cloudflare", "cloudflare.dns.list", {}),
    ).toEqual({ ok: false, error: "missing-param:zoneId" });

    expect(
      buildProviderActionRequest("sentry", "sentry.issues.list", { org: "acme", project: "a/b" }),
    ).toEqual({ ok: false, error: "invalid-param:project" });
  });

  it("registers and validates Discord, Grafana, PostgreSQL, Generic REST, and Custom MCP actions", () => {
    expect(getAppActions("discord").length).toBeGreaterThanOrEqual(4);
    expect(getAppActions("grafana").length).toBeGreaterThanOrEqual(3);
    expect(getAppActions("postgres").length).toBeGreaterThanOrEqual(2);
    expect(getAppActions("generic-rest").length).toBeGreaterThanOrEqual(2);
    expect(getAppActions("generic-mcp").length).toBeGreaterThanOrEqual(2);

    const discordMsg = buildProviderActionRequest("discord", "discord.channel.message.create", {
      channelId: "1234567890",
      content: "Deploy complete",
    });
    expect(discordMsg.ok).toBe(true);
    if (discordMsg.ok) {
      expect(discordMsg.path).toBe("/channels/1234567890/messages");
      expect(discordMsg.body).toEqual({ content: "Deploy complete" });
    }

    const pgTable = buildProviderActionRequest("postgres", "postgres.table.select", {
      table: "deployments",
    });
    expect(pgTable.ok).toBe(true);
    if (pgTable.ok) {
      expect(pgTable.path).toBe("/deployments?limit=25");
    }

    expect(
      buildProviderActionRequest("generic-rest", "generic-rest.get", { path: "https://evil.com/x" }),
    ).toEqual({ ok: false, error: "invalid-param:path" });

    expect(
      buildProviderActionRequest("generic-mcp", "generic-mcp.tools.list", {}),
    ).toMatchObject({ ok: true, method: "POST" });
  });
});
