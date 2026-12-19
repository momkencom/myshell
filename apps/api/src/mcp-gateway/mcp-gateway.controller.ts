import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import type {
  McpGatewayAuthMode,
  McpGatewayDefaultDecision,
  OperationRisk,
} from "@myshell/contracts";
import { CurrentUid, CurrentUser, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

const VALID_RISKS = new Set<OperationRisk>(["read", "write", "destructive", "privileged"]);
const VALID_AUTH_MODES = new Set<McpGatewayAuthMode>(["bearer", "oauth-or-bearer"]);
const VALID_DECISIONS = new Set<McpGatewayDefaultDecision>(["allow", "deny"]);

function normalizeStringArray(val: unknown, maxLen = 200): string[] | undefined {
  if (!Array.isArray(val) || val.length > maxLen) return undefined;
  const cleaned = val
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter((item) => item.length > 0 && item.length <= 128);
  return [...new Set(cleaned)];
}

function normalizeRiskArray(val: unknown): OperationRisk[] | undefined {
  if (!Array.isArray(val)) return undefined;
  const filtered = val.filter(
    (item): item is OperationRisk => typeof item === "string" && VALID_RISKS.has(item as OperationRisk),
  );
  return [...new Set(filtered)];
}

@Controller("v1/mcp-gateway")
@UseGuards(LocalSessionGuard)
export class McpGatewayController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get("gateways")
  async listGateways(@CurrentUid() uid: string) {
    return { gateways: await this.store.listMcpGateways(uid) };
  }

  @Post("gateways")
  async createGateway(
    @CurrentUid() uid: string,
    @Body()
    body: {
      slug?: string;
      name?: string;
      description?: string;
      enabled?: boolean;
      authMode?: McpGatewayAuthMode;
      defaultDecision?: McpGatewayDefaultDecision;
      maxRisk?: OperationRisk;
      requireApprovalFor?: OperationRisk[];
      rateLimitPerMin?: number;
      allowedTokenIds?: string[];
      includeBuiltInGroups?: string[];
      includeAppIds?: string[];
    },
  ) {
    if (!body?.name?.trim()) {
      throw new BadRequestException({ error: "gateway-name-required" });
    }
    const maxRisk =
      body.maxRisk && VALID_RISKS.has(body.maxRisk) ? body.maxRisk : "write";
    const authMode =
      body.authMode && VALID_AUTH_MODES.has(body.authMode) ? body.authMode : "oauth-or-bearer";
    const defaultDecision =
      body.defaultDecision && VALID_DECISIONS.has(body.defaultDecision)
        ? body.defaultDecision
        : "allow";

    const reqApproval = normalizeRiskArray(body.requireApprovalFor);
    const allowedTokens = normalizeStringArray(body.allowedTokenIds);
    const builtInGroups = normalizeStringArray(body.includeBuiltInGroups);
    const includeApps = normalizeStringArray(body.includeAppIds);

    const res = await this.store.createMcpGateway(uid, {
      ...(typeof body.slug === "string" ? { slug: body.slug } : {}),
      name: body.name,
      ...(typeof body.description === "string" ? { description: body.description } : {}),
      ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
      authMode,
      defaultDecision,
      maxRisk,
      ...(reqApproval ? { requireApprovalFor: reqApproval } : {}),
      ...(typeof body.rateLimitPerMin === "number" && Number.isFinite(body.rateLimitPerMin)
        ? { rateLimitPerMin: body.rateLimitPerMin }
        : {}),
      ...(allowedTokens ? { allowedTokenIds: allowedTokens } : {}),
      ...(builtInGroups ? { includeBuiltInGroups: builtInGroups } : {}),
      ...(includeApps ? { includeAppIds: includeApps } : {}),
    });

    if (res.error) throw new BadRequestException({ error: res.error });
    return { gateway: res.gateway };
  }

  @Patch("gateways/:id")
  async updateGateway(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body()
    body: {
      name?: string;
      description?: string;
      enabled?: boolean;
      authMode?: McpGatewayAuthMode;
      defaultDecision?: McpGatewayDefaultDecision;
      maxRisk?: OperationRisk;
      requireApprovalFor?: OperationRisk[];
      rateLimitPerMin?: number;
      allowedTokenIds?: string[];
      includeBuiltInGroups?: string[];
      includeAppIds?: string[];
    },
  ) {
    const patch: Parameters<MyShellStore["updateMcpGateway"]>[2] = {};
    if (typeof body?.name === "string" && body.name.trim()) patch.name = body.name;
    if (typeof body?.description === "string") patch.description = body.description;
    if (typeof body?.enabled === "boolean") patch.enabled = body.enabled;
    if (body?.authMode && VALID_AUTH_MODES.has(body.authMode)) patch.authMode = body.authMode;
    if (body?.defaultDecision && VALID_DECISIONS.has(body.defaultDecision)) {
      patch.defaultDecision = body.defaultDecision;
    }
    if (body?.maxRisk && VALID_RISKS.has(body.maxRisk)) patch.maxRisk = body.maxRisk;
    const reqApproval = normalizeRiskArray(body?.requireApprovalFor);
    if (reqApproval) patch.requireApprovalFor = reqApproval;
    if (typeof body?.rateLimitPerMin === "number" && Number.isFinite(body.rateLimitPerMin)) {
      patch.rateLimitPerMin = body.rateLimitPerMin;
    }
    const allowedTokens = normalizeStringArray(body?.allowedTokenIds);
    if (allowedTokens) patch.allowedTokenIds = allowedTokens;
    const groups = normalizeStringArray(body?.includeBuiltInGroups);
    if (groups) patch.includeBuiltInGroups = groups;
    const appIds = normalizeStringArray(body?.includeAppIds);
    if (appIds) patch.includeAppIds = appIds;

    const updated = await this.store.updateMcpGateway(uid, id, patch);
    if (!updated) throw new NotFoundException({ error: "gateway-not-found", id });
    return { gateway: updated };
  }

  @Delete("gateways/:id")
  async deleteGateway(@CurrentUid() uid: string, @Param("id") id: string) {
    const res = await this.store.deleteMcpGateway(uid, id);
    if (!res.deleted) {
      if (res.reason === "default-gateway-cannot-be-deleted") {
        throw new BadRequestException({ error: res.reason });
      }
      throw new NotFoundException({ error: res.reason ?? "gateway-not-found", id });
    }
    return { deleted: true, id };
  }

  @Post("gateways/:id/servers")
  async attachServer(
    @CurrentUid() uid: string,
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
    if (!body?.serviceId?.trim()) {
      throw new BadRequestException({ error: "service-id-required" });
    }
    const allowedTools = normalizeStringArray(body.allowedTools);
    const blockedTools = normalizeStringArray(body.blockedTools);
    const requireApprovalTools = normalizeStringArray(body.requireApprovalTools);

    const res = await this.store.attachMcpGatewayServer(uid, id, {
      serviceId: body.serviceId.trim(),
      ...(typeof body.toolPrefix === "string" && body.toolPrefix.trim()
        ? { toolPrefix: body.toolPrefix }
        : {}),
      ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
      ...(allowedTools ? { allowedTools } : {}),
      ...(blockedTools ? { blockedTools } : {}),
      ...(requireApprovalTools ? { requireApprovalTools } : {}),
      ...(body.maxRisk && VALID_RISKS.has(body.maxRisk) ? { maxRisk: body.maxRisk } : {}),
    });
    if (res.error === "gateway-not-found" || res.error === "service-not-found") {
      throw new NotFoundException({ error: res.error });
    }
    if (res.error) throw new BadRequestException({ error: res.error });
    return { binding: res.binding };
  }

  @Patch("gateways/:id/servers/:serverId")
  async updateServer(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Param("serverId") serverId: string,
    @Body()
    body: {
      toolPrefix?: string;
      enabled?: boolean;
      allowedTools?: string[];
      blockedTools?: string[];
      requireApprovalTools?: string[];
      maxRisk?: OperationRisk;
    },
  ) {
    const patch: Parameters<MyShellStore["updateMcpGatewayServer"]>[3] = {};
    if (typeof body?.toolPrefix === "string") patch.toolPrefix = body.toolPrefix;
    if (typeof body?.enabled === "boolean") patch.enabled = body.enabled;
    const allowed = normalizeStringArray(body?.allowedTools);
    if (allowed) patch.allowedTools = allowed;
    const blocked = normalizeStringArray(body?.blockedTools);
    if (blocked) patch.blockedTools = blocked;
    const reqApproval = normalizeStringArray(body?.requireApprovalTools);
    if (reqApproval) patch.requireApprovalTools = reqApproval;
    if (body?.maxRisk && VALID_RISKS.has(body.maxRisk)) patch.maxRisk = body.maxRisk;

    const res = await this.store.updateMcpGatewayServer(uid, id, serverId, patch);
    if (res.error === "gateway-server-not-found") {
      throw new NotFoundException({ error: res.error });
    }
    if (res.error) throw new BadRequestException({ error: res.error });
    return { binding: res.binding };
  }

  @Post("gateways/:id/servers/:serverId/sync")
  async syncServerTools(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Param("serverId") serverId: string,
  ) {
    const res = await this.store.syncMcpGatewayServerTools(uid, id, serverId);
    if (!res.ok && res.message === "gateway-server-not-found") {
      throw new NotFoundException({ error: res.message });
    }
    return res;
  }

  @Delete("gateways/:id/servers/:serverId")
  async detachServer(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Param("serverId") serverId: string,
  ) {
    const deleted = await this.store.detachMcpGatewayServer(uid, id, serverId);
    if (!deleted) throw new NotFoundException({ error: "gateway-server-not-found" });
    return { deleted: true, id: serverId };
  }

  @Get("logs")
  async listLogs(
    @CurrentUid() uid: string,
    @Query("gatewayId") gatewayId?: string,
    @Query("decision") decision?: string,
    @Query("status") status?: string,
    @Query("q") q?: string,
    @Query("limit") rawLimit?: string,
  ) {
    const limit = rawLimit && /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : 100;
    const logs = await this.store.listMcpGatewayLogs(uid, {
      ...(gatewayId ? { gatewayId } : {}),
      ...(decision ? { decision } : {}),
      ...(status ? { status } : {}),
      ...(q ? { q } : {}),
      limit,
    });
    return { logs };
  }

  @Post("gateways/:id/simulate")
  async simulateGatewayCall(
    @CurrentUid() uid: string,
    @CurrentUser() user: { uid: string; email: string },
    @Param("id") id: string,
    @Body()
    body: {
      toolName?: string;
      arguments?: Record<string, unknown>;
      tokenId?: string;
      executeLive?: boolean;
      approvalGranted?: boolean;
    },
  ) {
    if (!body?.toolName?.trim()) {
      throw new BadRequestException({ error: "tool-name-required" });
    }
    const existing = await this.store.getMcpGatewayById(uid, id);
    if (!existing) throw new NotFoundException({ error: "gateway-not-found", id });

    return this.store.simulateMcpGatewayCall(uid, id, {
      toolName: body.toolName.trim(),
      ...(body.arguments && typeof body.arguments === "object" && !Array.isArray(body.arguments)
        ? { arguments: body.arguments }
        : {}),
      actor: user.email || uid,
      ...(typeof body.tokenId === "string" && body.tokenId.trim()
        ? { tokenId: body.tokenId.trim() }
        : {}),
      ...(typeof body.executeLive === "boolean" ? { executeLive: body.executeLive } : {}),
      ...(typeof body.approvalGranted === "boolean"
        ? { approvalGranted: body.approvalGranted }
        : {}),
    });
  }
}
