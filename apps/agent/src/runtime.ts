import type { DevicePluginRuntimePayload, DevicePolicyConfig, OperationRisk } from "@myshell/contracts";
import { evaluateDevicePolicy, redactSensitiveOutput } from "@myshell/security";
import { executePlaywrightOperation } from "./browser.js";
import { collectHostMetrics } from "./metrics.js";
import { executeDevicePluginOperation } from "./plugins.js";

export interface LocalAgentExecutionInput {
  toolName: string;
  toolGroup: string;
  risk: OperationRisk;
  url?: string;
  selector?: string;
  text?: string;
  sessionId?: string;
  fullPage?: boolean;
  pluginPayload?: DevicePluginRuntimePayload;
  approvalGranted?: boolean;
  source?: "mcp" | "console" | "internal";
  policy: DevicePolicyConfig;
}

export interface LocalAgentExecutionOutput {
  allowed: boolean;
  reason: string;
  output?: string;
  imageBase64?: string;
  imageMimeType?: string;
  redactedCount: number;
  truncated: boolean;
}

const SUPPORTED_PLUGIN_TOOLS = new Set([
  "plugin.install",
  "plugin.start",
  "plugin.stop",
  "plugin.restart",
  "plugin.health",
  "plugin.check-prereqs",
  "plugin.discover-local",
  "plugin.discover",
  "plugin.invoke",
  "plugin.logs",
  "plugin.uninstall",
]);

/**
 * The Agent runtime supports browser automation, read-only host metrics, and
 * policy-gated managed Device Plugins (local loopback HTTP / stdio MCP).
 */
export async function executeLocalOsOperation(
  input: LocalAgentExecutionInput,
): Promise<LocalAgentExecutionOutput> {
  const supportedBrowserTools = new Set([
    "browser.navigate",
    "browser.extract",
    "browser.screenshot",
    "browser.click",
    "browser.type",
  ]);

  const isPluginTool = SUPPORTED_PLUGIN_TOOLS.has(input.toolName);
  if (input.toolName !== "metrics.snapshot" && !supportedBrowserTools.has(input.toolName) && !isPluginTool) {
    return {
      allowed: false,
      reason: "unsupported-agent-tool",
      redactedCount: 0,
      truncated: false,
    };
  }

  const decision = evaluateDevicePolicy(input.policy, {
    risk: input.risk,
    ...(input.approvalGranted !== undefined ? { approvalGranted: input.approvalGranted } : {}),
  });
  if (!decision.allowed) {
    return {
      allowed: false,
      reason: decision.reason,
      redactedCount: 0,
      truncated: false,
    };
  }

  try {
    if (isPluginTool) {
      if (!input.pluginPayload) {
        return {
          allowed: false,
          reason: "plugin-payload-missing",
          redactedCount: 0,
          truncated: false,
        };
      }
      return await executeDevicePluginOperation(input.toolName, input.pluginPayload);
    }

    if (input.toolName === "metrics.snapshot") {
      const redacted = redactSensitiveOutput(JSON.stringify(await collectHostMetrics()));
      return {
        allowed: true,
        reason: "permitted",
        output: redacted.text,
        redactedCount: redacted.redactedCount,
        truncated: redacted.truncated,
      };
    }

    const result = await executePlaywrightOperation({
      toolName: input.toolName,
      policy: input.policy,
      ...(input.url !== undefined ? { url: input.url } : {}),
      ...(input.selector !== undefined ? { selector: input.selector } : {}),
      ...(input.text !== undefined ? { text: input.text } : {}),
      ...(input.sessionId !== undefined ? { sessionId: input.sessionId } : {}),
      ...(input.fullPage !== undefined ? { fullPage: input.fullPage } : {}),
    });
    return result;
  } catch (error) {
    return {
      allowed: false,
      reason: error instanceof Error ? error.message : "agent-execution-failed",
      redactedCount: 0,
      truncated: false,
    };
  }
}
