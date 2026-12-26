import type { DevicePluginRuntimePayload, DevicePolicyConfig, OperationRisk } from "@myshell/contracts";
import { evaluateDevicePolicy, redactSensitiveOutput } from "@myshell/security";
import {
  executeDeviceBackupCreate,
  executeDeviceBackupPrune,
  executeDeviceBackupVerify,
} from "./backup.js";
import { executePlaywrightOperation } from "./browser.js";
import { collectHostMetrics } from "./metrics.js";
import { executeDevicePluginOperation } from "./plugins.js";
import {
  executeAllowlistedCommand,
  executeConfinedFileOperation,
  executeOsUpdateScan,
} from "./files-and-commands.js";
import {
  installAgentSkill,
  listAgentSkills,
  loadAgentSkill,
  uninstallAgentSkill,
} from "./skills.js";
import {
  AgentTunnelManager,
  probeLoopbackTcpPort,
  type TunnelStreamOutboundFrame,
} from "./tunnel.js";

export interface LocalAgentExecutionInput {
  toolName: string;
  toolGroup: string;
  risk: OperationRisk;
  command?: string;
  path?: string;
  destination?: string;
  oldText?: string;
  newText?: string;
  query?: string;
  url?: string;
  selector?: string;
  text?: string;
  sessionId?: string;
  fullPage?: boolean;
  content?: string;
  pluginPayload?: DevicePluginRuntimePayload;
  approvalGranted?: boolean;
  source?: "mcp" | "console" | "internal";
  policy: DevicePolicyConfig;
  tunnelManager?: AgentTunnelManager;
  sendTunnelFrame?: (frame: TunnelStreamOutboundFrame) => void;
  agentFallbackKey?: string;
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

const SUPPORTED_PROXY_TOOLS = new Set([
  "proxy.probe",
  "proxy.http_request",
]);

const SUPPORTED_BACKUP_TOOLS = new Set([
  "backup.create",
  "backup.verify",
  "backup.prune",
]);

const SUPPORTED_TUNNEL_TOOLS = new Set([
  "tunnel.open",
  "tunnel.close",
  "tunnel.probe",
]);

const SUPPORTED_FILE_TOOLS = new Set([
  "files.list",
  "files.read",
  "files.search",
  "files.write",
  "files.edit",
  "files.mkdir",
  "files.rename",
  "files.delete",
]);

const SUPPORTED_SKILL_TOOLS = new Set([
  "skills.list",
  "skills.load",
  "skills.install",
  "skills.uninstall",
]);

const fallbackTunnelManager = new AgentTunnelManager();

/**
 * The Agent runtime supports browser automation, read-only host metrics,
 * proxy tunnel endpoints, confined encrypted backups, loopback port forwarding,
 * allowlist-gated commands, confined file ops, OS update scans,
 * ~/.agents/skills management, and policy-gated managed Device Plugins.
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
  const isProxyTool = SUPPORTED_PROXY_TOOLS.has(input.toolName);
  const isBackupTool = SUPPORTED_BACKUP_TOOLS.has(input.toolName);
  const isTunnelTool = SUPPORTED_TUNNEL_TOOLS.has(input.toolName);
  const isFileTool = SUPPORTED_FILE_TOOLS.has(input.toolName);
  const isSkillTool = SUPPORTED_SKILL_TOOLS.has(input.toolName);
  const isCommandTool = input.toolName === "command.exec";
  const isUpdatesTool = input.toolName === "system.updates";
  if (
    input.toolName !== "metrics.snapshot" &&
    input.toolName !== "agent.version" &&
    !supportedBrowserTools.has(input.toolName) &&
    !isPluginTool &&
    !isProxyTool &&
    !isBackupTool &&
    !isTunnelTool &&
    !isFileTool &&
    !isSkillTool &&
    !isCommandTool &&
    !isUpdatesTool
  ) {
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
    if (isCommandTool) {
      if (!input.command?.trim()) {
        return { allowed: false, reason: "command-required", redactedCount: 0, truncated: false };
      }
      return await executeAllowlistedCommand({
        command: input.command,
        risk: input.risk,
        policy: input.policy,
        ...(input.approvalGranted !== undefined ? { approvalGranted: input.approvalGranted } : {}),
        ...(input.path !== undefined ? { cwd: input.path } : {}),
      });
    }

    if (isFileTool) {
      return await executeConfinedFileOperation({
        toolName: input.toolName,
        risk: input.risk,
        policy: input.policy,
        ...(input.path !== undefined ? { path: input.path } : {}),
        ...(input.destination !== undefined ? { destination: input.destination } : {}),
        ...(input.content !== undefined ? { content: input.content } : {}),
        ...(input.oldText !== undefined ? { oldText: input.oldText } : {}),
        ...(input.newText !== undefined ? { newText: input.newText } : {}),
        ...(input.query !== undefined ? { query: input.query } : {}),
        ...(input.approvalGranted !== undefined ? { approvalGranted: input.approvalGranted } : {}),
      });
    }

    if (isUpdatesTool) {
      return await executeOsUpdateScan();
    }

    if (isSkillTool) {
      if (input.toolName === "skills.list") {
        return await listAgentSkills();
      }
      if (input.toolName === "skills.load") {
        const name = input.query?.trim() || input.path?.trim() || "";
        const file = input.destination?.trim();
        return await loadAgentSkill({
          name,
          ...(file ? { file } : {}),
        });
      }
      if (input.toolName === "skills.uninstall") {
        const name = input.query?.trim() || input.path?.trim() || "";
        return await uninstallAgentSkill({ name });
      }
      // skills.install
      let payload: {
        name?: string;
        description?: string;
        content?: string;
        files?: Record<string, string>;
        sourceUrl?: string;
        overwrite?: boolean;
      } = {};
      if (input.content) {
        try {
          payload = JSON.parse(input.content) as typeof payload;
        } catch {
          payload = { content: input.content };
        }
      }
      const installName = payload.name?.trim() || input.query?.trim() || "";
      const description = payload.description?.trim();
      const skillContent = typeof payload.content === "string" ? payload.content : input.text;
      const sourceUrl = payload.sourceUrl?.trim() || input.url?.trim();
      return await installAgentSkill({
        name: installName,
        ...(description ? { description } : {}),
        ...(skillContent !== undefined ? { content: skillContent } : {}),
        ...(payload.files ? { files: payload.files } : {}),
        ...(sourceUrl ? { sourceUrl } : {}),
        ...(payload.overwrite !== undefined ? { overwrite: payload.overwrite } : {}),
      });
    }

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

    if (input.toolName === "backup.create") {
      const res = await executeDeviceBackupCreate({
        policy: input.policy,
        ...(input.content !== undefined ? { rawContent: input.content } : {}),
        ...(input.path !== undefined ? { targetPath: input.path } : {}),
        ...(input.agentFallbackKey !== undefined ? { agentFallbackKey: input.agentFallbackKey } : {}),
      });
      return {
        ...res,
        redactedCount: 0,
        truncated: false,
      };
    }

    if (input.toolName === "backup.verify") {
      const res = await executeDeviceBackupVerify({
        ...(input.content !== undefined ? { rawContent: input.content } : {}),
        ...(input.agentFallbackKey !== undefined ? { agentFallbackKey: input.agentFallbackKey } : {}),
      });
      return {
        ...res,
        redactedCount: 0,
        truncated: false,
      };
    }

    if (input.toolName === "backup.prune") {
      const res = await executeDeviceBackupPrune({
        ...(input.content !== undefined ? { rawContent: input.content } : {}),
      });
      return {
        ...res,
        redactedCount: 0,
        truncated: false,
      };
    }

    if (isTunnelTool) {
      let payload: Record<string, unknown> = {};
      if (input.content) {
        try {
          payload = JSON.parse(input.content) as Record<string, unknown>;
        } catch {
          return { allowed: false, reason: "invalid-tunnel-payload", redactedCount: 0, truncated: false };
        }
      }
      const manager = input.tunnelManager ?? fallbackTunnelManager;
      if (input.toolName === "tunnel.probe") {
        const probe = await probeLoopbackTcpPort(payload["targetHost"] ?? "127.0.0.1", payload["targetPort"] ?? payload["remotePort"]);
        return {
          allowed: probe.ok,
          reason: probe.ok ? "permitted" : probe.error ?? "probe-failed",
          output: JSON.stringify(probe),
          redactedCount: 0,
          truncated: false,
        };
      }
      if (input.toolName === "tunnel.open") {
        const opened = manager.openTunnel({
          tunnelId: String(payload["tunnelId"] ?? ""),
          targetHost: payload["targetHost"] ?? "127.0.0.1",
          targetPort: payload["targetPort"] ?? payload["remotePort"],
          ttlMinutes: payload["ttlMinutes"],
        });
        if (!opened.ok) {
          return { allowed: false, reason: opened.reason, redactedCount: 0, truncated: false };
        }
        return {
          allowed: true,
          reason: "permitted",
          output: JSON.stringify(opened),
          redactedCount: 0,
          truncated: false,
        };
      }
      // tunnel.close
      const closed = manager.closeTunnel(String(payload["tunnelId"] ?? ""), input.sendTunnelFrame);
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify({ ok: true, closed, tunnelId: String(payload["tunnelId"] ?? "") }),
        redactedCount: 0,
        truncated: false,
      };
    }

    if (input.toolName === "agent.version") {
      return {
        allowed: true,
        reason: "permitted",
        output: JSON.stringify({
          agentVersion: "0.5.1",
          platform: process.platform,
          arch: process.arch,
          runtime: "node",
        }),
        redactedCount: 0,
        truncated: false,
      };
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

    if (input.toolName === "proxy.probe") {
      if (!input.url) {
        return { allowed: false, reason: "missing-probe-url", redactedCount: 0, truncated: false };
      }
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(input.url);
      } catch {
        return { allowed: false, reason: "invalid-probe-url", redactedCount: 0, truncated: false };
      }
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        return { allowed: false, reason: "unsupported-url-scheme", redactedCount: 0, truncated: false };
      }
      if (
        parsedUrl.hostname === "169.254.169.254" ||
        parsedUrl.hostname === "metadata.google.internal" ||
        parsedUrl.hostname.endsWith(".internal")
      ) {
        return { allowed: false, reason: "metadata-host-blocked", redactedCount: 0, truncated: false };
      }

      const startedAt = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6_000);
      try {
        let res: Response;
        try {
          res = await fetch(parsedUrl.toString(), {
            method: "HEAD",
            headers: { Accept: "application/json, */*" },
            signal: controller.signal,
          });
          if (res.status === 405) {
            res = await fetch(parsedUrl.toString(), {
              method: "GET",
              headers: { Accept: "application/json, */*" },
              signal: controller.signal,
            });
          }
          const latencyMs = Date.now() - startedAt;
          return {
            allowed: true,
            reason: "permitted",
            output: JSON.stringify({
              reachable: res.status < 500,
              httpStatus: res.status,
              latencyMs,
            }),
            redactedCount: 0,
            truncated: false,
          };
        } catch (fetchErr) {
          const latencyMs = Date.now() - startedAt;
          const msg = fetchErr instanceof Error ? fetchErr.message : "probe-failed";
          const isRefused = msg.includes("ECONNREFUSED") || msg.includes("fetch failed");
          return {
            allowed: true,
            reason: "permitted",
            output: JSON.stringify({
              reachable: false,
              httpStatus: null,
              latencyMs,
              error: isRefused ? "service-offline-on-device" : msg,
            }),
            redactedCount: 0,
            truncated: false,
          };
        }
      } finally {
        clearTimeout(timer);
      }
    }

    if (input.toolName === "proxy.http_request") {
      if (!input.url) {
        return { allowed: false, reason: "missing-request-url", redactedCount: 0, truncated: false };
      }
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(input.url);
      } catch {
        return { allowed: false, reason: "invalid-request-url", redactedCount: 0, truncated: false };
      }
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        return { allowed: false, reason: "unsupported-url-scheme", redactedCount: 0, truncated: false };
      }
      if (
        parsedUrl.hostname === "169.254.169.254" ||
        parsedUrl.hostname === "metadata.google.internal" ||
        parsedUrl.hostname.endsWith(".internal")
      ) {
        return { allowed: false, reason: "metadata-host-blocked", redactedCount: 0, truncated: false };
      }

      let method = "GET";
      let headers: Record<string, string> = {};
      let body: string | undefined;
      if (input.content) {
        try {
          const parsed = JSON.parse(input.content) as {
            method?: string;
            headers?: Record<string, string>;
            body?: string;
          };
          if (typeof parsed.method === "string") method = parsed.method.toUpperCase();
          if (parsed.headers && typeof parsed.headers === "object") headers = parsed.headers;
          if (parsed.body !== undefined) body = String(parsed.body);
        } catch {}
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      try {
        const res = await fetch(parsedUrl.toString(), {
          method,
          headers,
          ...(body && method !== "GET" && method !== "HEAD" ? { body } : {}),
          signal: controller.signal,
        });
        const text = (await res.text()).slice(0, 65_536);
        return {
          allowed: true,
          reason: "permitted",
          output: JSON.stringify({
            status: res.status,
            body: text,
          }),
          redactedCount: 0,
          truncated: false,
        };
      } catch (err) {
        return {
          allowed: false,
          reason: err instanceof Error ? err.message : "request-failed",
          redactedCount: 0,
          truncated: false,
        };
      } finally {
        clearTimeout(timer);
      }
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
