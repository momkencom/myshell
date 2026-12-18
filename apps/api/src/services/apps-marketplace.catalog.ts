import type { AppManifestRecord } from "@myshell/contracts";

/**
 * First-party app catalog. Provider integrations are metadata-driven and share
 * the same connection/authentication/runtime infrastructure.
 */
export const APP_MARKETPLACE: AppManifestRecord[] = [
  {
    id: "github",
    name: "GitHub",
    publisher: "MyShell",
    category: "development",
    description: "Repositories, issues, pull requests, branches, and workflows.",
    icon: "github",
    protocols: ["rest", "mcp"],
    authMethods: ["bearer-token"],
    plannedAuthMethods: ["oauth2"],
    capabilities: ["repositories.read", "issues.read", "issues.write", "pull-requests.read", "pull-requests.write"],
    featured: true,
  },
  {
    id: "coolify",
    name: "Coolify",
    publisher: "MyShell",
    category: "devops",
    description: "Manage projects, applications, deployments, and servers.",
    icon: "cloud",
    protocols: ["rest", "mcp"],
    authMethods: ["api-key", "bearer-token"],
    capabilities: ["projects.read", "applications.read", "deployments.read", "deployments.write", "servers.read"],
    featured: true,
  },
  {
    id: "docker",
    name: "Docker",
    publisher: "MyShell",
    category: "devops",
    description: "Inspect containers, images, networks, and volumes.",
    icon: "container",
    protocols: ["rest", "mcp"],
    authMethods: ["api-key", "bearer-token"],
    capabilities: ["containers.read", "containers.write", "images.read", "networks.read", "volumes.read"],
    featured: true,
  },
  {
    id: "gitlab",
    name: "GitLab",
    publisher: "MyShell",
    category: "development",
    description: "Projects, merge requests, issues, and pipelines.",
    icon: "gitlab",
    protocols: ["rest", "mcp"],
    authMethods: ["bearer-token"],
    plannedAuthMethods: ["oauth2"],
    capabilities: ["projects.read", "issues.read", "issues.write", "merge-requests.read", "pipelines.read"],
    featured: false,
  },
  {
    id: "slack",
    name: "Slack",
    publisher: "MyShell",
    category: "communication",
    description: "Workspaces, channels, messages, and notifications.",
    icon: "slack",
    protocols: ["rest"],
    authMethods: ["bearer-token"],
    plannedAuthMethods: ["oauth2"],
    capabilities: ["channels.read", "messages.read", "messages.write"],
    featured: false,
  },
  {
    id: "generic-rest",
    name: "Generic REST API",
    publisher: "MyShell",
    category: "developer-tools",
    description: "Connect any HTTP API using a configurable endpoint and credentials.",
    icon: "braces",
    protocols: ["rest"],
    authMethods: ["api-key", "bearer-token", "basic", "none"],
    capabilities: ["http.request"],
    featured: false,
  },
  {
    id: "generic-mcp",
    name: "MCP Server",
    publisher: "MyShell",
    category: "ai-tools",
    description: "Connect any Model Context Protocol server and selectively expose its tools.",
    icon: "network",
    protocols: ["mcp"],
    authMethods: ["api-key", "bearer-token", "none"],
    capabilities: ["tools.list", "tools.call"],
    featured: true,
  },
];

export function getAppManifest(appId: string): AppManifestRecord | undefined {
  return APP_MARKETPLACE.find((app) => app.id === appId);
}
