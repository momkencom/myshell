import type { DevicePolicyConfig, OperationRisk } from "@myshell/contracts";
import { evaluateDevicePolicy, redactSensitiveOutput } from "@myshell/security";
import { executePlaywrightOperation } from "./browser.js";
import { collectHostMetrics } from "./metrics.js";

export interface LocalAgentExecutionInput {
  toolName: string;
  toolGroup: string;
  risk: OperationRisk;
  url?: string;
  selector?: string;
  text?: string;
  sessionId?: string;
  fullPage?: boolean;
  approvalGranted?: boolean;
  source?: "mcp" | "internal";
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

/**
 * The Agent runtime is intentionally limited to browser automation and
 * read-only host metrics. Host file, shell, process, service, proxy and
 * environment administration are not part of the MyShell Agent surface.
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

  if (input.toolName !== "metrics.snapshot" && !supportedBrowserTools.has(input.toolName)) {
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
