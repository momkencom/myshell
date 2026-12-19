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
  ServiceAuthType,
  ServiceConnectionKind,
  ServiceTransport,
} from "@myshell/contracts";
import { CurrentUid, CurrentUser, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";
import { getUnifiedAppManifest } from "./dynamic-marketplace.js";
import { importOpenApiSpec } from "./openapi-importer.js";

const VALID_KINDS = new Set<ServiceConnectionKind>([
  "coolify",
  "docker",
  "database",
  "nginx",
  "api",
  "mcp",
  "other",
]);
const VALID_TRANSPORTS = new Set<ServiceTransport>(["device-tunnel", "direct-http"]);
const VALID_AUTH_TYPES = new Set<ServiceAuthType>(["none", "bearer", "api-key", "basic"]);

function isMcpEndpoint(kind: ServiceConnectionKind, endpointUrl: string): boolean {
  if (kind === "mcp") return true;
  try {
    return /\/mcp(?:\/|$)/i.test(new URL(endpointUrl).pathname);
  } catch {
    return false;
  }
}

function normalizeAllowedTools(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > 200) return undefined;
  const names = value.map((entry) => typeof entry === "string" ? entry.trim() : "");
  if (names.some((name) => !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/.test(name))) return undefined;
  return [...new Set(names)];
}

@Controller("v1/services")
@UseGuards(LocalSessionGuard)
export class ServicesController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get()
  async listServices(
    @CurrentUid() uid: string,
    @Query("deviceId") deviceId?: string,
    @Query("kind") kind?: string,
    @Query("appId") appId?: string,
  ) {
    const filters: { deviceId?: string; kind?: string; appId?: string } = {};
    if (deviceId) filters.deviceId = deviceId;
    if (kind) filters.kind = kind;
    if (appId) filters.appId = appId;
    return { connections: await this.store.listServiceConnections(uid, filters) };
  }

  @Post()
  async createService(
    @CurrentUid() uid: string,
    @Body()
    body: {
      name?: string;
      kind?: ServiceConnectionKind;
      appId?: string;
      deviceId?: string;
      transport?: ServiceTransport;
      endpointUrl?: string;
      host?: string;
      port?: number;
      authType?: ServiceAuthType;
      authHeaderName?: string;
      vaultSecretId?: string;
      token?: string;
      aiEnabled?: boolean;
      allowedTools?: string[];
      description?: string;
    },
  ) {
    if (!body?.name?.trim()) {
      throw new BadRequestException({ error: "service-name-required" });
    }
    if (!body?.endpointUrl?.trim()) {
      throw new BadRequestException({ error: "endpoint-url-required" });
    }
    const kind: ServiceConnectionKind =
      body.kind && VALID_KINDS.has(body.kind) ? body.kind : "api";
    const transport: ServiceTransport =
      body.transport && VALID_TRANSPORTS.has(body.transport) ? body.transport : "direct-http";
    const authType: ServiceAuthType =
      body.authType && VALID_AUTH_TYPES.has(body.authType) ? body.authType : "bearer";

    const allowedTools = normalizeAllowedTools(body.allowedTools ?? []);
    if (!allowedTools) throw new BadRequestException({ error: "invalid-allowed-tools" });
    const res = await this.store.createServiceConnection(uid, {
      name: body.name,
      kind,
      ...(typeof body.appId === "string" && getUnifiedAppManifest(body.appId) ? { appId: body.appId } : {}),
      transport,
      endpointUrl: body.endpointUrl,
      authType,
      aiEnabled: body.aiEnabled ?? true,
      allowedTools,
      ...(typeof body.deviceId === "string" && body.deviceId.trim() ? { deviceId: body.deviceId } : {}),
      ...(typeof body.host === "string" && body.host.trim() ? { host: body.host } : {}),
      ...(typeof body.port === "number" && Number.isFinite(body.port) ? { port: body.port } : {}),
      ...(typeof body.authHeaderName === "string" && body.authHeaderName.trim()
        ? { authHeaderName: body.authHeaderName }
        : {}),
      ...(typeof body.vaultSecretId === "string" && body.vaultSecretId.trim()
        ? { vaultSecretId: body.vaultSecretId }
        : {}),
      ...(typeof body.token === "string" && body.token.trim() ? { plaintextToken: body.token } : {}),
      ...(typeof body.description === "string" && body.description.trim()
        ? { description: body.description }
        : {}),
    });

    if (res.error) {
      throw new BadRequestException({ error: res.error });
    }
    return { connection: res.connection };
  }

  @Post("import-openapi")
  async importOpenApi(
    @Body() body: { url?: string; spec?: string | Record<string, unknown> },
  ) {
    try {
      const result = await importOpenApiSpec({
        ...(typeof body?.url === "string" ? { url: body.url } : {}),
        ...(body?.spec !== undefined ? { spec: body.spec } : {}),
      });
      return { ok: true, spec: result };
    } catch (error) {
      const code = error instanceof Error ? error.message : "openapi-import-failed";
      throw new BadRequestException({ error: code });
    }
  }

  @Patch(":id")
  async updateService(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body()
    body: {
      name?: string;
      kind?: ServiceConnectionKind;
      appId?: string | null;
      deviceId?: string | null;
      transport?: ServiceTransport;
      endpointUrl?: string;
      host?: string | null;
      port?: number | null;
      authType?: ServiceAuthType;
      authHeaderName?: string | null;
      vaultSecretId?: string | null;
      token?: string;
      aiEnabled?: boolean;
      allowedTools?: string[];
      description?: string | null;
    },
  ) {
    const patch: Parameters<MyShellStore["updateServiceConnection"]>[2] = {};
    if (typeof body.name === "string") patch.name = body.name;
    if (body.kind && VALID_KINDS.has(body.kind)) patch.kind = body.kind;
    if (body.appId !== undefined) {
      if (body.appId !== null && (typeof body.appId !== "string" || !getUnifiedAppManifest(body.appId))) {
        throw new BadRequestException({ error: "app-not-found" });
      }
      patch.appId = body.appId;
    }
    if (body.deviceId !== undefined) patch.deviceId = body.deviceId;
    if (body.transport && VALID_TRANSPORTS.has(body.transport)) patch.transport = body.transport;
    if (typeof body.endpointUrl === "string") patch.endpointUrl = body.endpointUrl;
    if (body.host !== undefined) patch.host = body.host;
    if (body.port !== undefined) patch.port = body.port;
    if (body.authType && VALID_AUTH_TYPES.has(body.authType)) patch.authType = body.authType;
    if (body.authHeaderName !== undefined) patch.authHeaderName = body.authHeaderName;
    if (body.vaultSecretId !== undefined) patch.vaultSecretId = body.vaultSecretId;
    if (typeof body.token === "string" && body.token.trim()) patch.plaintextToken = body.token;
    if (typeof body.aiEnabled === "boolean") patch.aiEnabled = body.aiEnabled;
    if (body.allowedTools !== undefined) {
      const allowedTools = normalizeAllowedTools(body.allowedTools);
      if (!allowedTools) throw new BadRequestException({ error: "invalid-allowed-tools" });
      patch.allowedTools = allowedTools;
    }
    if (body.description !== undefined) patch.description = body.description;

    const res = await this.store.updateServiceConnection(uid, id, patch);
    if (res.error === "service-not-found") {
      throw new NotFoundException({ error: res.error, id });
    }
    if (res.error) {
      throw new BadRequestException({ error: res.error });
    }
    return { connection: res.connection };
  }

  @Post(":id/discover-tools")
  async discoverMcpTools(@CurrentUid() uid: string, @Param("id") id: string) {
    const existing = await this.store.getServiceConnection(uid, id);
    if (!existing) throw new NotFoundException({ error: "service-not-found", id });
    if (!isMcpEndpoint(existing.kind, existing.endpointUrl)) {
      throw new BadRequestException({ error: "service-is-not-mcp", id });
    }
    return this.store.discoverMcpTools(uid, id);
  }

  @Post(":id/test")
  async testService(@CurrentUid() uid: string, @Param("id") id: string) {
    const existing = await this.store.getServiceConnection(uid, id);
    if (!existing) throw new NotFoundException({ error: "service-not-found", id });
    return this.store.testServiceConnection(uid, id);
  }

  @Post(":id/invoke")
  async invokeService(
    @CurrentUid() uid: string,
    @CurrentUser() user: { uid: string; email: string },
    @Param("id") id: string,
    @Body()
    body: {
      method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
      path?: string;
      mcpToolName?: string;
      mcpArguments?: Record<string, unknown>;
      body?: unknown;
    },
  ) {
    const existing = await this.store.getServiceConnection(uid, id);
    if (!existing) throw new NotFoundException({ error: "service-not-found", id });
    return this.store.invokeServiceConnection(uid, id, {
      actor: user.email || uid,
      ...(body?.method ? { method: body.method } : {}),
      ...(typeof body?.path === "string" ? { path: body.path } : {}),
      ...(typeof body?.mcpToolName === "string" ? { mcpToolName: body.mcpToolName } : {}),
      ...(body?.mcpArguments && typeof body.mcpArguments === "object"
        ? { mcpArguments: body.mcpArguments }
        : {}),
      ...(body?.body !== undefined ? { body: body.body } : {}),
    });
  }

  @Delete(":id")
  async deleteService(@CurrentUid() uid: string, @Param("id") id: string) {
    const deleted = await this.store.deleteServiceConnection(uid, id);
    if (!deleted) throw new NotFoundException({ error: "service-not-found", id });
    return { deleted: true, id };
  }
}
