import type { Metadata } from "next";
import { McpDocsContent } from "@/components/docs/mcp-docs-content";
import { getMcpToolsReferenceData } from "@/lib/mcp-tools-docs";

export const metadata: Metadata = {
  title: "MCP Documentation — MyShell",
  description:
    "Connect AI clients to MyShell's stateless /mcp Streamable HTTP endpoint. Scopes, trust levels, security guardrails, and manual external MCP connections.",
};

export default function McpDocumentationPage() {
  const { scopes, summary } = getMcpToolsReferenceData();
  return <McpDocsContent scopes={scopes} summary={summary} />;
}
