import type { Metadata } from "next";
import { McpToolsReference } from "@/components/docs/mcp-tools-reference";
import { getMcpToolsReferenceData } from "@/lib/mcp-tools-docs";

export const metadata: Metadata = {
  title: "MCP Tools Reference — MyShell",
  description:
    "Complete searchable reference for all 100 MyShell MCP tools exposed on /mcp, including scopes, risk levels, input schemas, and JSON-RPC examples.",
};

export default function McpToolsReferencePage() {
  const data = getMcpToolsReferenceData();
  return <McpToolsReference data={data} />;
}
