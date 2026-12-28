import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Request, Response } from "express";
import type {
  FirewallAction,
  FirewallDirection,
  FirewallStage,
  GatewayAuthMode,
  GatewayDefaultDecision,
  GatewayInjectionMode,
  GatewayRoutingMode,
  OperationRisk,
} from "@myshell/contracts";
import {
  computeGatewayAnalytics,
  createFirewallRule,
  createMcpGateway,
  deleteFirewallRule,
  deleteMcpGateway,
  getMcpGatewayById,
  listFirewallEvents,
  listFirewallRules,
  listMcpGatewayLogs,
  listMcpGateways,
  removeMcpGatewayServerBinding,
  updateFirewallRule,
  updateMcpGateway,
  upsertMcpGatewayServerBinding,
} from "@myshell/database";
import { isValidGatewaySlug, normalizeGatewaySlug } from "@myshell/security";
import { CurrentUser, LocalSessionGuard } from "../auth/local-session.guard.js";
import { resolveWorkspaceContext } from "../workspace/workspace-context.js";
import { runGatewayFirewall } from "./gateway-firewall.service.js";

const VALID_ROUTING_MODES = new Set<GatewayRoutingMode>(["full", "meta-tools"]);
const VALID_INJECTION_MODES = new Set<GatewayInjectionMode>(["sanitize", "warn", "block"]);
const VALID_AUTH_MODES = new Set<GatewayAuthMode>(["oauth-or-bearer", "bearer-only", "oauth-only"]);
const VALID_DECISIONS = new Set<GatewayDefaultDecision>(["allow", "ask", "block"]);
const VALID_RISKS = new Set<OperationRisk>(["read", "write", "destructive", "privileged"]);
const VALID_FW_STAGES = new Set<FirewallStage>(["deterministic", "ai"]);
const VALID_FW_DIRS = new Set<FirewallDirection>(["inbound", "outbound", "both"]);
const VALID_FW_ACTIONS = new Set<FirewallAction>(["allow", "ask", "block", "sanitize"]);

function csvCell(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  return `"${str.replace(/"/g, '""')}"`;
}

@UseGuards(LocalSessionGuard)
@Controller("v1/mcp/gateways")
export class GatewayController {
  @Get()
  list(@Req() req: Request, @CurrentUser() user: { uid: string; email: string }) {
    const ctx = resolveWorkspaceContext(req, user, "gateways:read");
    let gateways = listMcpGateways(ctx.targetUid);
    if (ctx.isDelegated && ctx.allowedGatewayIds.length > 0) {
      const allowed = new Set(ctx.allowedGatewayIds);
      gateways = gateways.filter((g) => allowed.has(g.id));
    }
    return { gateways, workspaceRole: ctx.role, targetUid: ctx.targetUid };
  }

  @Post()
  create(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Body()
    body: {
      slug?: string;
      name?: string;
      description?: string;
      enabled?: boolean;
      authMode?: GatewayAuthMode;
      defaultDecision?: GatewayDefaultDecision;
      maxRisk?: OperationRisk;
      requireApprovalFor?: OperationRisk[];
      rateLimitPerMin?: number;
      allowedTokenIds?: string[];
      includeBuiltInGroups?: string[];
      includeAppIds?: string[];
      routingMode?: GatewayRoutingMode;
      aiFirewallEnabled?: boolean;
      injectionMode?: GatewayInjectionMode;
      toolRouterConfig?: Record<string, unknown>;
    },
  ) {
    const ctx = resolveWorkspaceContext(req, user, "gateways:write");
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!name) throw new BadRequestException({ error: "gateway-name-required" });

    const candidateSlug = normalizeGatewaySlug(body?.slug || name);
    if (!isValidGatewaySlug(candidateSlug)) {
      throw new BadRequestException({ error: "invalid-gateway-slug" });
    }
    try {
      const gateway = createMcpGateway(ctx.targetUid, {
        slug: candidateSlug,
        name: name.slice(0, 80),
        description: typeof body?.description === "string" ? body.description.slice(0, 400) : "",
        enabled: body?.enabled ?? true,
        authMode:
          body?.authMode && VALID_AUTH_MODES.has(body.authMode) ? body.authMode : "oauth-or-bearer",
        defaultDecision:
          body?.defaultDecision && VALID_DECISIONS.has(body.defaultDecision)
            ? body.defaultDecision
            : "allow",
        maxRisk: body?.maxRisk && VALID_RISKS.has(body.maxRisk) ? body.maxRisk : "write",
        requireApprovalFor: Array.isArray(body?.requireApprovalFor)
          ? body.requireApprovalFor.filter((r): r is OperationRisk => VALID_RISKS.has(r))
          : ["destructive", "privileged"],
        ...(typeof body?.rateLimitPerMin === "number" ? { rateLimitPerMin: body.rateLimitPerMin } : {}),
        allowedTokenIds: Array.isArray(body?.allowedTokenIds)
          ? body.allowedTokenIds.filter((v): v is string => typeof v === "string")
          : [],
        includeBuiltInGroups: Array.isArray(body?.includeBuiltInGroups)
          ? body.includeBuiltInGroups.filter((v): v is string => typeof v === "string")
          : [],
        includeAppIds: Array.isArray(body?.includeAppIds)
          ? body.includeAppIds.filter((v): v is string => typeof v === "string")
          : [],
        routingMode:
          body?.routingMode && VALID_ROUTING_MODES.has(body.routingMode) ? body.routingMode : "full",
        aiFirewallEnabled: Boolean(body?.aiFirewallEnabled),
        injectionMode:
          body?.injectionMode && VALID_INJECTION_MODES.has(body.injectionMode)
            ? body.injectionMode
            : "sanitize",
        toolRouterConfig:
          body?.toolRouterConfig && typeof body.toolRouterConfig === "object"
            ? body.toolRouterConfig
            : {},
      });
      return { gateway };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "gateway-create-failed";
      throw new BadRequestException({ error: msg.includes("UNIQUE") ? "gateway-slug-already-exists" : msg });
    }
  }

  @Get("analytics")
  analytics(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Query("windowHours") windowHoursRaw?: string,
    @Query("gatewayId") gatewayId?: string,
  ) {
    const ctx = resolveWorkspaceContext(req, user, "analytics:read", gatewayId);
    const windowHours = windowHoursRaw ? Number(windowHoursRaw) : 24;
    return computeGatewayAnalytics(
      ctx.targetUid,
      Number.isFinite(windowHours) ? windowHours : 24,
      gatewayId || undefined,
    );
  }

  @Get("logs")
  logs(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Res({ passthrough: true }) res: Response,
    @Query("gatewayId") gatewayId?: string,
    @Query("status") status?: string,
    @Query("search") search?: string,
    @Query("limit") limitRaw?: string,
    @Query("format") format?: string,
  ) {
    const ctx = resolveWorkspaceContext(req, user, "audit:read", gatewayId);
    const limit = limitRaw ? Number(limitRaw) : 100;
    let items = listMcpGatewayLogs(ctx.targetUid, {
      ...(gatewayId ? { gatewayId } : {}),
      ...(status ? { status } : {}),
      ...(search ? { search } : {}),
      limit: Number.isFinite(limit) ? limit : 100,
    });
    if (ctx.isDelegated && ctx.allowedGatewayIds.length > 0) {
      const allowed = new Set(ctx.allowedGatewayIds);
      items = items.filter((l) => allowed.has(l.gatewayId));
    }

    if (format === "csv") {
      const header = [
        "id",
        "createdAt",
        "gatewaySlug",
        "toolName",
        "rpcMethod",
        "decision",
        "status",
        "httpStatus",
        "latencyMs",
        "redactedCount",
        "policyReason",
      ].join(",");
      const rows = items.map((l) =>
        [
          csvCell(l.id),
          csvCell(l.createdAt),
          csvCell(l.gatewaySlug),
          csvCell(l.toolName),
          csvCell(l.rpcMethod),
          csvCell(l.decision),
          csvCell(l.status),
          csvCell(l.httpStatus),
          csvCell(l.latencyMs),
          csvCell(l.redactedCount),
          csvCell(l.policyReason),
        ].join(","),
      );
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="myshell-gateway-logs.csv"');
      return [header, ...rows].join("\n");
    }

    return { logs: items };
  }

  @Get("firewall/rules")
  listRules(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Query("gatewayId") gatewayId?: string,
  ) {
    const ctx = resolveWorkspaceContext(req, user, "firewall:read", gatewayId);
    return { rules: listFirewallRules(ctx.targetUid, gatewayId || undefined) };
  }

  @Post("firewall/rules")
  createRule(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Body()
    body: {
      gatewayId?: string;
      name?: string;
      priority?: number;
      enabled?: boolean;
      stage?: FirewallStage;
      direction?: FirewallDirection;
      action?: FirewallAction;
      toolPattern?: string;
      argRules?: Record<string, unknown>;
      regexPattern?: string;
      naturalLanguagePolicy?: string;
    },
  ) {
    const ctx = resolveWorkspaceContext(req, user, "firewall:write", body?.gatewayId);
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!name) throw new BadRequestException({ error: "firewall-rule-name-required" });
    if (body?.regexPattern) {
      try {
        new RegExp(body.regexPattern, "i");
      } catch {
        throw new BadRequestException({ error: "invalid-regex-pattern" });
      }
    }
    const rule = createFirewallRule(ctx.targetUid, {
      ...(body.gatewayId ? { gatewayId: body.gatewayId } : {}),
      name: name.slice(0, 120),
      ...(typeof body.priority === "number" ? { priority: body.priority } : {}),
      ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
      stage: body.stage && VALID_FW_STAGES.has(body.stage) ? body.stage : "deterministic",
      direction: body.direction && VALID_FW_DIRS.has(body.direction) ? body.direction : "both",
      action: body.action && VALID_FW_ACTIONS.has(body.action) ? body.action : "block",
      toolPattern: typeof body.toolPattern === "string" && body.toolPattern.trim() ? body.toolPattern.trim() : "*",
      ...(body.argRules && typeof body.argRules === "object" ? { argRules: body.argRules } : {}),
      ...(typeof body.regexPattern === "string" && body.regexPattern.trim()
        ? { regexPattern: body.regexPattern.trim() }
        : {}),
      ...(typeof body.naturalLanguagePolicy === "string" && body.naturalLanguagePolicy.trim()
        ? { naturalLanguagePolicy: body.naturalLanguagePolicy.trim() }
        : {}),
    });
    return { rule };
  }

  @Patch("firewall/rules/:ruleId")
  updateRule(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Param("ruleId") ruleId: string,
    @Body()
    body: Partial<{
      gatewayId: string | null;
      name: string;
      priority: number;
      enabled: boolean;
      stage: FirewallStage;
      direction: FirewallDirection;
      action: FirewallAction;
      toolPattern: string;
      argRules: Record<string, unknown>;
      regexPattern: string | null;
      naturalLanguagePolicy: string | null;
    }>,
  ) {
    const ctx = resolveWorkspaceContext(req, user, "firewall:write");
    if (body?.regexPattern) {
      try {
        new RegExp(body.regexPattern, "i");
      } catch {
        throw new BadRequestException({ error: "invalid-regex-pattern" });
      }
    }
    const updated = updateFirewallRule(ctx.targetUid, ruleId, body);
    if (!updated) throw new NotFoundException({ error: "firewall-rule-not-found" });
    return { rule: updated };
  }

  @Delete("firewall/rules/:ruleId")
  deleteRule(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Param("ruleId") ruleId: string,
  ) {
    const ctx = resolveWorkspaceContext(req, user, "firewall:write");
    const deleted = deleteFirewallRule(ctx.targetUid, ruleId);
    if (!deleted) throw new NotFoundException({ error: "firewall-rule-not-found" });
    return { deleted: true, id: ruleId };
  }

  @Get("firewall/events")
  listEvents(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Query("gatewayId") gatewayId?: string,
    @Query("limit") limitRaw?: string,
  ) {
    const ctx = resolveWorkspaceContext(req, user, "firewall:read", gatewayId);
    const limit = limitRaw ? Number(limitRaw) : 100;
    return {
      events: listFirewallEvents(ctx.targetUid, {
        ...(gatewayId ? { gatewayId } : {}),
        limit: Number.isFinite(limit) ? limit : 100,
      }),
      aiAvailable: Boolean(process.env["GEMINI_API_KEY"]?.trim()),
    };
  }

  @Post("firewall/simulate")
  async simulate(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Body()
    body: {
      gatewayId?: string;
      toolName?: string;
      direction?: "inbound" | "outbound";
      args?: Record<string, unknown>;
      payloadText?: string;
      injectionMode?: GatewayInjectionMode;
      useAi?: boolean;
    },
  ) {
    const ctx = resolveWorkspaceContext(req, user, "firewall:read", body?.gatewayId);
    const toolName = typeof body?.toolName === "string" && body.toolName.trim()
      ? body.toolName.trim()
      : "myshell.command_exec";
    const direction = body?.direction === "outbound" ? "outbound" : "inbound";
    const gateway = body?.gatewayId ? getMcpGatewayById(ctx.targetUid, body.gatewayId) : null;

    const simulation = await runGatewayFirewall({
      userUid: ctx.targetUid,
      gateway,
      toolName,
      direction,
      ...(body?.args && typeof body.args === "object" ? { args: body.args } : {}),
      ...(typeof body?.payloadText === "string" ? { payloadText: body.payloadText } : {}),
      ...(body?.injectionMode && VALID_INJECTION_MODES.has(body.injectionMode)
        ? { injectionModeOverride: body.injectionMode }
        : {}),
      recordEvent: false,
      skipAi: body?.useAi === false,
    });
    return { simulation };
  }

  @Get(":id")
  getOne(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Param("id") id: string,
  ) {
    const ctx = resolveWorkspaceContext(req, user, "gateways:read", id);
    const gateway = getMcpGatewayById(ctx.targetUid, id);
    if (!gateway) throw new NotFoundException({ error: "gateway-not-found" });
    return { gateway };
  }

  @Patch(":id")
  update(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Param("id") id: string,
    @Body()
    body: Partial<{
      slug: string;
      name: string;
      description: string;
      enabled: boolean;
      authMode: GatewayAuthMode;
      defaultDecision: GatewayDefaultDecision;
      maxRisk: OperationRisk;
      requireApprovalFor: OperationRisk[];
      rateLimitPerMin: number;
      allowedTokenIds: string[];
      includeBuiltInGroups: string[];
      includeAppIds: string[];
      routingMode: GatewayRoutingMode;
      aiFirewallEnabled: boolean;
      injectionMode: GatewayInjectionMode;
      toolRouterConfig: Record<string, unknown>;
    }>,
  ) {
    const ctx = resolveWorkspaceContext(req, user, "gateways:write", id);
    const patch: Parameters<typeof updateMcpGateway>[2] = {};
    if (typeof body.slug === "string") {
      const clean = normalizeGatewaySlug(body.slug);
      if (!isValidGatewaySlug(clean)) throw new BadRequestException({ error: "invalid-gateway-slug" });
      patch.slug = clean;
    }
    if (typeof body.name === "string" && body.name.trim()) patch.name = body.name.trim().slice(0, 80);
    if (typeof body.description === "string") patch.description = body.description.slice(0, 400);
    if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
    if (body.authMode && VALID_AUTH_MODES.has(body.authMode)) patch.authMode = body.authMode;
    if (body.defaultDecision && VALID_DECISIONS.has(body.defaultDecision)) {
      patch.defaultDecision = body.defaultDecision;
    }
    if (body.maxRisk && VALID_RISKS.has(body.maxRisk)) patch.maxRisk = body.maxRisk;
    if (Array.isArray(body.requireApprovalFor)) {
      patch.requireApprovalFor = body.requireApprovalFor.filter((r): r is OperationRisk =>
        VALID_RISKS.has(r),
      );
    }
    if (typeof body.rateLimitPerMin === "number") patch.rateLimitPerMin = body.rateLimitPerMin;
    if (Array.isArray(body.allowedTokenIds)) {
      patch.allowedTokenIds = body.allowedTokenIds.filter((v): v is string => typeof v === "string");
    }
    if (Array.isArray(body.includeBuiltInGroups)) {
      patch.includeBuiltInGroups = body.includeBuiltInGroups.filter(
        (v): v is string => typeof v === "string",
      );
    }
    if (Array.isArray(body.includeAppIds)) {
      patch.includeAppIds = body.includeAppIds.filter((v): v is string => typeof v === "string");
    }
    if (body.routingMode && VALID_ROUTING_MODES.has(body.routingMode)) {
      patch.routingMode = body.routingMode;
    }
    if (typeof body.aiFirewallEnabled === "boolean") patch.aiFirewallEnabled = body.aiFirewallEnabled;
    if (body.injectionMode && VALID_INJECTION_MODES.has(body.injectionMode)) {
      patch.injectionMode = body.injectionMode;
    }
    if (body.toolRouterConfig && typeof body.toolRouterConfig === "object") {
      patch.toolRouterConfig = body.toolRouterConfig;
    }

    const updated = updateMcpGateway(ctx.targetUid, id, patch);
    if (!updated) throw new NotFoundException({ error: "gateway-not-found" });
    return { gateway: updated };
  }

  @Delete(":id")
  remove(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Param("id") id: string,
  ) {
    const ctx = resolveWorkspaceContext(req, user, "gateways:write", id);
    const deleted = deleteMcpGateway(ctx.targetUid, id);
    if (!deleted) throw new NotFoundException({ error: "gateway-not-found" });
    return { deleted: true, id };
  }

  @Post(":id/servers")
  upsertServer(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Param("id") id: string,
    @Body()
    body: {
      serviceId?: string;
      toolPrefix?: string;
      enabled?: boolean;
      allowedTools?: string[];
      blockedTools?: string[];
      requireApprovalTools?: string[];
      maxRisk?: OperationRisk;
    },
  ) {
    const ctx = resolveWorkspaceContext(req, user, "gateways:write", id);
    if (!body?.serviceId?.trim()) throw new BadRequestException({ error: "service-id-required" });
    const toolPrefix = normalizeGatewaySlug(body?.toolPrefix || "svc").replace(/-/g, "_");
    const binding = upsertMcpGatewayServerBinding(ctx.targetUid, id, {
      serviceId: body.serviceId.trim(),
      toolPrefix: toolPrefix || "svc",
      ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
      ...(Array.isArray(body.allowedTools) ? { allowedTools: body.allowedTools } : {}),
      ...(Array.isArray(body.blockedTools) ? { blockedTools: body.blockedTools } : {}),
      ...(Array.isArray(body.requireApprovalTools)
        ? { requireApprovalTools: body.requireApprovalTools }
        : {}),
      ...(body.maxRisk && VALID_RISKS.has(body.maxRisk) ? { maxRisk: body.maxRisk } : {}),
    });
    if (!binding) throw new NotFoundException({ error: "gateway-or-service-not-found" });
    return { binding };
  }

  @Delete(":id/servers/:serviceId")
  removeServer(
    @Req() req: Request,
    @CurrentUser() user: { uid: string; email: string },
    @Param("id") id: string,
    @Param("serviceId") serviceId: string,
  ) {
    const ctx = resolveWorkspaceContext(req, user, "gateways:write", id);
    const deleted = removeMcpGatewayServerBinding(ctx.targetUid, id, serviceId);
    if (!deleted) throw new NotFoundException({ error: "binding-not-found" });
    return { deleted: true };
  }
}
