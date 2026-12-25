import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import type {
  DeviceDiscoveryIngestPayload,
  DiscoveredAssetKind,
  DiscoveredAssetStatus,
} from "@myshell/contracts";
import {
  getDiscoveredAsset,
  listDeviceTaskRuns,
  listDiscoveredAssets,
  recordDeviceTaskRuns,
  registerMcpServer,
  reviewDiscoveredAsset,
  upsertDiscoveredAssets,
} from "@myshell/database";
import { validateStdioServerConfig } from "@myshell/security";
import { CurrentUid, CurrentUser, LocalSessionGuard } from "../auth/local-session.guard.js";
import { validateServiceEndpointUrl } from "../proxy-security.js";
import { MyShellStore } from "../store/myshell.store.js";

const VALID_KINDS = new Set<DiscoveredAssetKind>(["mcp_http", "mcp_stdio", "skill", "cli"]);
const VALID_STATUSES = new Set<DiscoveredAssetStatus>(["pending", "approved", "rejected", "disabled"]);

@Controller()
export class DiscoveryController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Post("v1/agents/discovery")
  async ingestFromAgent(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: DeviceDiscoveryIngestPayload,
  ) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization ?? "");
    const rawToken = match?.[1]?.trim();
    if (!rawToken) throw new UnauthorizedException({ error: "agent-token-required" });
    const verified = await this.store.verifyAgentToken(rawToken);
    if (!verified) throw new UnauthorizedException({ error: "invalid-agent-token" });

    const assetsRaw = Array.isArray(body?.assets) ? body.assets : [];
    const safeAssets = assetsRaw
      .filter(
        (item): item is NonNullable<DeviceDiscoveryIngestPayload["assets"]>[number] =>
          Boolean(item) &&
          typeof item.assetKey === "string" &&
          typeof item.name === "string" &&
          typeof item.sourcePath === "string" &&
          typeof item.sourceLabel === "string" &&
          VALID_KINDS.has(item.kind),
      )
      .slice(0, 500);

    const result = upsertDiscoveredAssets(
      verified.userUid,
      verified.deviceId,
      safeAssets,
      typeof body?.scannedAt === "string" ? body.scannedAt : new Date().toISOString(),
    );
    const taskRunsRecorded = Array.isArray(body?.taskRuns)
      ? recordDeviceTaskRuns(verified.userUid, verified.deviceId, body.taskRuns)
      : 0;

    return {
      ok: true,
      deviceId: verified.deviceId,
      created: result.created,
      updated: result.updated,
      taskRunsRecorded,
      pendingCount: result.assets.filter((a) => a.status === "pending").length,
    };
  }

  @UseGuards(LocalSessionGuard)
  @Get("v1/discovery/assets")
  listAssets(
    @CurrentUid() uid: string,
    @Query("deviceId") deviceId?: string,
    @Query("kind") kind?: string,
    @Query("status") status?: string,
  ) {
    const assets = listDiscoveredAssets(uid, {
      ...(deviceId ? { deviceId } : {}),
      ...(kind && VALID_KINDS.has(kind as DiscoveredAssetKind) ? { kind: kind as DiscoveredAssetKind } : {}),
      ...(status && VALID_STATUSES.has(status as DiscoveredAssetStatus)
        ? { status: status as DiscoveredAssetStatus }
        : {}),
    });
    const summary = {
      total: assets.length,
      pending: assets.filter((a) => a.status === "pending").length,
      approved: assets.filter((a) => a.status === "approved").length,
      rejected: assets.filter((a) => a.status === "rejected").length,
      mcpHttp: assets.filter((a) => a.kind === "mcp_http").length,
      mcpStdio: assets.filter((a) => a.kind === "mcp_stdio").length,
      skills: assets.filter((a) => a.kind === "skill").length,
      clis: assets.filter((a) => a.kind === "cli").length,
    };
    return { assets, summary };
  }

  @UseGuards(LocalSessionGuard)
  @Post("v1/discovery/assets/:id/review")
  async reviewAsset(
    @CurrentUid() uid: string,
    @CurrentUser() user: { uid: string; email?: string; isAdmin?: boolean },
    @Param("id") id: string,
    @Body() body: { status?: string; registerInGateway?: boolean },
  ) {
    const nextStatus = body?.status as DiscoveredAssetStatus;
    if (nextStatus !== "approved" && nextStatus !== "rejected" && nextStatus !== "disabled") {
      throw new BadRequestException({ error: "invalid-review-status" });
    }
    const existing = getDiscoveredAsset(uid, id);
    if (!existing) throw new NotFoundException({ error: "discovered-asset-not-found" });

    let linkedServerId: string | null | undefined = existing.linkedServerId;
    if (nextStatus === "approved" && body?.registerInGateway !== false && !existing.linkedServerId) {
      if (existing.kind === "mcp_http" && existing.endpointUrl) {
        const check = validateServiceEndpointUrl(existing.endpointUrl, "direct-http");
        if (check.ok && !check.url.search && !check.url.hash) {
          try {
            const srv = registerMcpServer({
              userUid: uid,
              name: `${existing.name}-${existing.deviceId.slice(-6)}`,
              transport: existing.transport === "sse" ? "sse" : "streamable-http",
              endpoint: check.url.toString(),
              deviceId: existing.deviceId,
            });
            linkedServerId = srv?.id ?? null;
          } catch {
            // Keep approval even if server name already exists in registry.
          }
        }
      } else if (existing.kind === "mcp_stdio" && existing.command && user?.isAdmin) {
        const checked = validateStdioServerConfig({
          command: existing.command,
          args: existing.args ?? [],
        });
        if (checked.ok) {
          try {
            const srv = registerMcpServer({
              userUid: uid,
              name: `${existing.name}-${existing.deviceId.slice(-6)}`,
              transport: "stdio",
              endpoint: `stdio://${checked.config.command}`,
              stdioCommand: checked.config.command,
              stdioArgs: checked.config.args,
              deviceId: existing.deviceId,
            });
            linkedServerId = srv?.id ?? null;
          } catch {
            // Keep approval even if already registered.
          }
        }
      }
    }

    const updated = reviewDiscoveredAsset({
      userUid: uid,
      assetId: id,
      status: nextStatus,
      reviewedBy: user?.email || uid,
      ...(linkedServerId !== undefined ? { linkedServerId } : {}),
    });
    if (!updated) throw new NotFoundException({ error: "discovered-asset-not-found" });

    await this.store.appendAudit(uid, {
      deviceId: existing.deviceId,
      deviceName: existing.name,
      toolGroup: "discovery",
      action: `discovery.${nextStatus}`,
      risk: "write",
      decision: "permitted",
      reason: `owner-reviewed-${existing.kind}`,
      actor: user?.email || uid,
      lifecycleState: "completed",
    });

    return { asset: updated };
  }

  @UseGuards(LocalSessionGuard)
  @Get("v1/discovery/task-runs")
  listTaskRuns(
    @CurrentUid() uid: string,
    @Query("deviceId") deviceId?: string,
    @Query("limit") limit?: string,
  ) {
    const parsedLimit = Math.max(1, Math.min(200, Number.parseInt(limit ?? "50", 10) || 50));
    return {
      taskRuns: listDeviceTaskRuns(uid, deviceId || undefined, parsedLimit),
    };
  }

  @UseGuards(LocalSessionGuard)
  @Post("v1/discovery/devices/:id/scan")
  async triggerScan(@CurrentUid() uid: string, @Param("id") deviceId: string) {
    const device = await this.store.getDevice(uid, deviceId);
    if (!device) throw new NotFoundException({ error: "device-not-found" });
    if (device.status === "revoked") {
      throw new BadRequestException({ error: "device-revoked" });
    }
    const execRes = await this.store.dispatchMcpToolCall(uid, {
      deviceId,
      toolName: "plugin.discover-local",
      toolGroup: "plugins",
      risk: "read",
      actor: uid,
      approvalGranted: true,
      source: "console",
    });
    if (!execRes.allowed || !execRes.output) {
      throw new BadRequestException({ error: execRes.reason || "device-agent-offline" });
    }
    let parsed: { scannedAt?: string; assets?: DeviceDiscoveryIngestPayload["assets"] };
    try {
      parsed = JSON.parse(execRes.output) as typeof parsed;
    } catch {
      throw new BadRequestException({ error: "invalid-discovery-response" });
    }
    const assets = Array.isArray(parsed.assets)
      ? parsed.assets.filter((item) => item && VALID_KINDS.has(item.kind))
      : [];
    const saved = upsertDiscoveredAssets(
      uid,
      deviceId,
      assets,
      parsed.scannedAt || new Date().toISOString(),
    );
    return {
      ok: true,
      scannedAt: parsed.scannedAt || new Date().toISOString(),
      created: saved.created,
      updated: saved.updated,
      assets: saved.assets,
    };
  }
}
