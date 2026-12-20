import type { AppManifestRecord } from "@myshell/contracts";

/**
 * First-party app & toolkit catalog. Integrations are metadata-driven and share
 * the same Proxy Hub connection, Vault authentication, and MCP gateway runtime.
 */
export const APP_MARKETPLACE: AppManifestRecord[] = [
  {
    id: "generic-mcp",
    name: "Custom MCP Server",
    publisher: "MyShell",
    category: "ai-tools",
    description: "Connect a Streamable HTTP Model Context Protocol server and discover its tools.",
    icon: "network",
    protocols: ["mcp"],
    authMethods: ["bearer-token", "none"],
    capabilities: ["tools.list", "tools.call"],
    featured: true,
    recommendedTransport: "direct-http",
  },
];

export function getAppManifest(appId: string): AppManifestRecord | undefined {
  return APP_MARKETPLACE.find((app) => app.id === appId);
}
