import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { evaluateDevicePolicy, type DevicePolicy, type PolicyRequest } from "../../../packages/security/src/policy.js";

export const DEFAULT_DEVICE_POLICY: DevicePolicy = {
  mode: "read-only",
  shellEnabled: false,
  allowedPaths: [],
  blockedCommands: ["rm", "rmdir", "shutdown", "reboot", "mkfs", "dd"],
  requireApprovalFor: ["write", "destructive", "privileged"],
};

export function getMyShellStatus() {
  return {
    name: "MyShell",
    version: "0.1.0",
    phase: "foundation",
    hosting: "cloud",
    supportedPlatforms: ["linux", "windows", "darwin"] as const,
    executionEnabled: false,
    defaultDeviceMode: "read-only" as const,
  };
}

export function createMyShellMcpHandler() {
  return createMcpHandler(() => {
    const server = new McpServer(
      { name: "myshell", version: "0.1.0" },
      { instructions: "MyShell is a remote device management platform. This foundation build is read-only; it does not execute commands or access connected devices." },
    );

    server.registerTool(
      "myshell_status",
      {
        title: "MyShell status",
        description: "Returns the MyShell service version, supported platforms and currently enabled capabilities. This tool is read-only.",
        inputSchema: z.object({}).strict(),
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      async () => ({
        content: [{ type: "text", text: JSON.stringify(getMyShellStatus(), null, 2) }],
        structuredContent: getMyShellStatus(),
      }),
    );

    server.registerTool(
      "security_policy_preview",
      {
        title: "Preview device security policy",
        description: "Checks whether a proposed operation would be allowed by MyShell's default device policy. This is a preview only; it does not execute the operation or change policy.",
        inputSchema: z.object({
          risk: z.enum(["read", "write", "destructive", "privileged"]),
          command: z.string().max(512).optional(),
          path: z.string().max(2048).optional(),
        }).strict(),
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      async (input) => {
        const request: PolicyRequest = {
          risk: input.risk,
          ...(input.command === undefined ? {} : { command: input.command }),
          ...(input.path === undefined ? {} : { path: input.path }),
        };
        const decision = evaluateDevicePolicy(DEFAULT_DEVICE_POLICY, request);
        return {
          content: [{ type: "text", text: JSON.stringify(decision) }],
          structuredContent: decision,
        };
      },
    );

    return server;
  }, { responseMode: "json" });
}
