import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  deleteMcpServer,
  getMcpServer,
  getMcpServerHealthSummary,
  hasOAuthAccount,
  listAllMcpToolExecutions,
  listDiscoveredMcpTools,
  listMcpAuthOptions,
  listMcpServers,
  listMcpToolExecutions,
  registerMcpServer,
  setDiscoveredMcpToolPolicy,
  setMcpServerStatus,
  updateMcpServer,
  type McpAuthMode,
  type McpHeaderInput,
} from "@myshell/database";
import { validateStdioServerConfig } from "@myshell/security";
import { beginMcpOAuthAuthorization, configureMcpOAuth } from "./mcp-oauth.service.js";
import { AdminSessionGuard, CurrentUid, CurrentUser, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";
import { validateServiceEndpointUrl } from "../proxy-security.js";
import {
  buildMcpJsonExport,
  executeRemoteMcpTool,
  McpRateLimitError,
  parseMcpJsonConfig,
  pingAllMcpServers,
  pingRemoteMcpServer,
  refreshRemoteMcpServer,
} from "./mcp-registry.service.js";

const VALID_AUTH_MODES = new Set<McpAuthMode>(["none", "vault-bearer", "oauth-account", "custom-headers", "mixed"]);

@UseGuards(LocalSessionGuard)
@Controller("v1/mcp/servers")
export class McpRegistryController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Post(":serverId/oauth")
  configureOAuth(
    @CurrentUid() uid: string,
    @Param("serverId") serverId: string,
    @Body() body: {
      grantType?: "client_credentials" | "authorization_code";
      tokenEndpoint?: string;
      authorizationEndpoint?: string;
      redirectUri?: string;
      clientId?: string;
      clientSecret?: string;
      scopes?: string;
    },
  ) {
    if (!body?.grantType || !body.tokenEndpoint || !body.clientId?.trim() || (body.grantType === "client_credentials" && !body.clientSecret)) {
      throw new BadRequestException({ error: "mcp-oauth-configuration-required" });
    }
    try {
      return configureMcpOAuth({
        userUid: uid,
        serverId,
        grantType: body.grantType,
        tokenEndpoint: body.tokenEndpoint,
        clientId: body.clientId,
        ...(body.clientSecret ? { clientSecret: body.clientSecret } : {}),
        ...(body.authorizationEndpoint ? { authorizationEndpoint: body.authorizationEndpoint } : {}),
        ...(body.redirectUri ? { redirectUri: body.redirectUri } : {}),
        ...(body.scopes ? { scopes: body.scopes } : {}),
      });
    } catch (error) {
      throw new BadRequestException({ error: error instanceof Error ? error.message : "mcp-oauth-configure-failed" });
    }
  }

  @Post(":serverId/oauth/authorize")
  authorizeOAuth(@CurrentUid() uid: string, @Param("serverId") serverId: string) {
    try {
      return beginMcpOAuthAuthorization(uid, serverId);
    } catch (error) {
      throw new BadRequestException({ error: error instanceof Error ? error.message : "mcp-oauth-authorize-failed" });
    }
  }

  private resolveCredential = async (uid: string, ref: string) =>
    ref.startsWith("vault:/")
      ? this.store.getDecryptedVaultSecretByPath(uid, ref)
      : this.store.getDecryptedVaultSecret(uid, ref);

  private async autoDiscoverRegisteredServer(uid: string, serverId: string) {
    try {
      const result = await refreshRemoteMcpServer(uid, serverId, this.resolveCredential);
      return { ok: true as const, ...result };
    } catch (error) {
      // Registration is durable even when the upstream MCP server is temporarily
      // unavailable; the UI can retry discovery without losing the server config.
      return {
        ok: false as const,
        message: error instanceof Error ? error.message : "mcp-auto-discovery-failed",
      };
    }
  }

  @Get()
  list(
    @CurrentUid() uid: string,
    @Query("search") search?: string,
    @Query("transport") transport?: string,
    @Query("status") status?: string,
  ) {
    return { servers: listMcpServers(uid, { search, transport, status }) };
  }

  @Get("export")
  exportConfig(@CurrentUid() uid: string) {
    const servers = listMcpServers(uid);
    return buildMcpJsonExport(servers);
  }

  @Get("auth-options")
  authOptions(@CurrentUid() uid: string) {
    return listMcpAuthOptions(uid);
  }

  @Get("executions")
  allExecutions(
    @CurrentUid() uid: string,
    @Query("serverId") serverId?: string,
    @Query("toolId") toolId?: string,
    @Query("status") status?: string,
    @Query("search") search?: string,
    @Query("limit") limitRaw?: string,
    @Query("offset") offsetRaw?: string,
  ) {
    const limit = limitRaw ? Number(limitRaw) : 50;
    const offset = offsetRaw ? Number(offsetRaw) : 0;
    return {
      executions: listAllMcpToolExecutions(uid, {
        ...(serverId ? { serverId } : {}),
        ...(toolId ? { toolId } : {}),
        ...(status ? { status } : {}),
        ...(search ? { search } : {}),
        limit: Number.isFinite(limit) ? limit : 50,
        offset: Number.isFinite(offset) ? offset : 0,
      }),
    };
  }

  @Post("import-preview")
  importPreview(
    @CurrentUid() uid: string,
    @CurrentUser() user: { uid: string; isAdmin?: boolean },
    @Body() body: { config?: unknown },
  ) {
    if (!body || body.config === undefined) {
      throw new BadRequestException({ error: "mcp-json-config-required" });
    }
    try {
      const existing = listMcpServers(uid).map((s) => ({ id: s.id, name: s.name }));
      const candidates = parseMcpJsonConfig(body.config, existing, Boolean(user?.isAdmin));
      // Strip raw header values from preview response so secrets are never echoed back.
      const safeCandidates = candidates.map(({ headers: _raw, ...rest }) => rest);
      return { candidates: safeCandidates };
    } catch (error) {
      throw new BadRequestException({ error: error instanceof Error ? error.message : "mcp-json-parse-failed" });
    }
  }

  @Post("import")
  importConfig(
    @CurrentUid() uid: string,
    @CurrentUser() user: { uid: string; isAdmin?: boolean },
    @Body()
    body: {
      config?: unknown;
      actions?: Record<string, "create" | "update" | "skip">;
    },
  ) {
    if (!body || body.config === undefined) {
      throw new BadRequestException({ error: "mcp-json-config-required" });
    }
    let candidates;
    try {
      const existing = listMcpServers(uid).map((s) => ({ id: s.id, name: s.name }));
      candidates = parseMcpJsonConfig(body.config, existing, Boolean(user?.isAdmin));
    } catch (error) {
      throw new BadRequestException({ error: error instanceof Error ? error.message : "mcp-json-parse-failed" });
    }
    const actions = body.actions ?? {};
    const imported: Array<{ name: string; action: string; serverId?: string; error?: string }> = [];
    for (const candidate of candidates) {
      const chosen = actions[candidate.name] ?? (candidate.conflict === "exists" ? "skip" : "create");
      if (chosen === "skip") {
        imported.push({ name: candidate.name, action: "skipped" });
        continue;
      }
      if (!candidate.valid) {
        imported.push({ name: candidate.name, action: "error", error: candidate.error ?? "invalid-server-entry" });
        continue;
      }
      try {
        if (chosen === "update" && candidate.existingServerId) {
          const updated = updateMcpServer({
            userUid: uid,
            serverId: candidate.existingServerId,
            transport: candidate.transport,
            endpoint: candidate.endpoint ?? "",
            stdioCommand: candidate.stdioCommand ?? null,
            stdioArgs: candidate.stdioArgs ?? null,
            stdioCwd: candidate.stdioCwd ?? null,
            ...(candidate.headers && candidate.headers.length > 0
              ? { headers: candidate.headers.map((h) => ({ name: h.name, value: h.value })), replaceHeaders: false }
              : {}),
          });
          imported.push({ name: candidate.name, action: "updated", ...(updated ? { serverId: updated.id } : {}) });
        } else {
          const created = registerMcpServer({
            userUid: uid,
            name: candidate.name,
            transport: candidate.transport,
            endpoint: candidate.endpoint ?? "",
            ...(candidate.stdioCommand ? { stdioCommand: candidate.stdioCommand } : {}),
            ...(candidate.stdioArgs ? { stdioArgs: candidate.stdioArgs } : {}),
            ...(candidate.stdioCwd ? { stdioCwd: candidate.stdioCwd } : {}),
            ...(candidate.headers && candidate.headers.length > 0 ? { headers: candidate.headers } : {}),
          });
          imported.push({ name: candidate.name, action: "created", ...(created ? { serverId: created.id } : {}) });
        }
      } catch (error) {
        imported.push({
          name: candidate.name,
          action: "error",
          error: error instanceof Error ? error.message : "mcp-import-failed",
        });
      }
    }
    return { results: imported };
  }

  @Post("ping-all")
  async pingAll(@CurrentUid() uid: string) {
    const servers = listMcpServers(uid).map((s) => ({ id: s.id, enabled: s.enabled }));
    const results = await pingAllMcpServers(uid, servers, this.resolveCredential);
    return { results };
  }

  @Post()
  async register(
    @CurrentUid() uid: string,
    @CurrentUser() user: { uid: string; isAdmin?: boolean },
    @Body()
    body: {
      name?: string;
      transport?: string;
      endpoint?: string;
      stdioCommand?: string;
      stdioArgs?: string[];
      stdioCwd?: string;
      connectorId?: string;
      deviceId?: string;
      credentialRef?: string;
      authMode?: McpAuthMode;
      oauthAccountId?: string;
      headers?: Array<{ name: string; value: string }>;
      pingIntervalMinutes?: number;
      alertThresholdMs?: number;
    },
  ) {
    const name = body?.name?.trim();
    if (!name) throw new BadRequestException({ error: "mcp-server-name-required" });
    if (body.transport !== "streamable-http" && body.transport !== "sse" && body.transport !== "stdio") {
      throw new BadRequestException({ error: "unsupported-mcp-transport" });
    }
    if (body.deviceId && !(await this.store.getDevice(uid, body.deviceId))) {
      throw new BadRequestException({ error: "device-not-found-or-not-owned" });
    }
    if (body.oauthAccountId) {
      if (!hasOAuthAccount(uid, body.oauthAccountId)) {
        throw new BadRequestException({ error: "oauth-account-not-found" });
      }
    }
    if (body.authMode && !VALID_AUTH_MODES.has(body.authMode)) {
      throw new BadRequestException({ error: "invalid-auth-mode" });
    }
    const cleanHeaders = Array.isArray(body.headers)
      ? body.headers.filter((h) => h && typeof h.name === "string" && typeof h.value === "string" && h.name.trim() && h.value.trim())
      : undefined;

    if (body.transport === "stdio") {
      if (!user?.isAdmin) {
        throw new ForbiddenException({ error: "admin-required-for-stdio-mcp" });
      }
      const checked = validateStdioServerConfig({
        command: body.stdioCommand,
        args: body.stdioArgs,
        cwd: body.stdioCwd,
      });
      if (!checked.ok) throw new BadRequestException({ error: checked.error });
      try {
        const server = registerMcpServer({
          userUid: uid,
          name,
          transport: "stdio",
          endpoint: `stdio://${checked.config.command}`,
          stdioCommand: checked.config.command,
          stdioArgs: checked.config.args,
          ...(checked.config.cwd ? { stdioCwd: checked.config.cwd } : {}),
          ...(body.connectorId ? { connectorId: body.connectorId } : {}),
          ...(body.deviceId ? { deviceId: body.deviceId } : {}),
          ...(body.pingIntervalMinutes !== undefined ? { pingIntervalMinutes: body.pingIntervalMinutes } : {}),
          ...(body.alertThresholdMs !== undefined ? { alertThresholdMs: body.alertThresholdMs } : {}),
        });
        const discovery = server
          ? await this.autoDiscoverRegisteredServer(uid, server.id)
          : { ok: false as const, message: "mcp-server-registration-returned-empty" };
        return { server, discovery };
      } catch (error) {
        throw new BadRequestException({ error: error instanceof Error ? error.message : "mcp-server-registration-failed" });
      }
    }
    const validated = validateServiceEndpointUrl(body.endpoint ?? "", "direct-http");
    if (!validated.ok) throw new BadRequestException({ error: validated.error });
    if (validated.url.search || validated.url.hash) {
      throw new BadRequestException({ error: "mcp-endpoint-query-or-fragment-not-allowed" });
    }
    try {
      const server = registerMcpServer({
        userUid: uid,
        name,
        transport: body.transport,
        endpoint: validated.url.toString(),
        ...(body.connectorId ? { connectorId: body.connectorId } : {}),
        ...(body.deviceId ? { deviceId: body.deviceId } : {}),
        ...(body.credentialRef ? { credentialRef: body.credentialRef } : {}),
        ...(body.authMode ? { authMode: body.authMode } : {}),
        ...(body.oauthAccountId ? { oauthAccountId: body.oauthAccountId } : {}),
        ...(cleanHeaders && cleanHeaders.length > 0 ? { headers: cleanHeaders } : {}),
        ...(body.pingIntervalMinutes !== undefined ? { pingIntervalMinutes: body.pingIntervalMinutes } : {}),
        ...(body.alertThresholdMs !== undefined ? { alertThresholdMs: body.alertThresholdMs } : {}),
      });
      const discovery = server
        ? await this.autoDiscoverRegisteredServer(uid, server.id)
        : { ok: false as const, message: "mcp-server-registration-returned-empty" };
      return { server, discovery };
    } catch (error) {
      throw new BadRequestException({ error: error instanceof Error ? error.message : "mcp-server-registration-failed" });
    }
  }

  @Get(":id")
  getOne(@CurrentUid() uid: string, @Param("id") id: string) {
    const server = getMcpServer(uid, id);
    if (!server) throw new NotFoundException({ error: "mcp-server-not-found" });
    return { server };
  }

  @Patch(":id")
  async update(
    @CurrentUid() uid: string,
    @CurrentUser() user: { uid: string; isAdmin?: boolean },
    @Param("id") id: string,
    @Body()
    body: {
      name?: string;
      transport?: string;
      endpoint?: string;
      stdioCommand?: string | null;
      stdioArgs?: string[] | null;
      stdioCwd?: string | null;
      connectorId?: string | null;
      deviceId?: string | null;
      credentialRef?: string | null;
      authMode?: McpAuthMode;
      oauthAccountId?: string | null;
      headers?: McpHeaderInput[];
      replaceHeaders?: boolean;
      pingIntervalMinutes?: number;
      alertThresholdMs?: number;
      enabled?: boolean;
    },
  ) {
    const existing = getMcpServer(uid, id);
    if (!existing) throw new NotFoundException({ error: "mcp-server-not-found" });

    const nextTransport = (body.transport ?? existing.transport) as "streamable-http" | "sse" | "stdio";
    if (nextTransport !== "streamable-http" && nextTransport !== "sse" && nextTransport !== "stdio") {
      throw new BadRequestException({ error: "unsupported-mcp-transport" });
    }
    if (body.deviceId && !(await this.store.getDevice(uid, body.deviceId))) {
      throw new BadRequestException({ error: "device-not-found-or-not-owned" });
    }
    if (body.oauthAccountId) {
      if (!hasOAuthAccount(uid, body.oauthAccountId)) {
        throw new BadRequestException({ error: "oauth-account-not-found" });
      }
    }
    if (body.authMode && !VALID_AUTH_MODES.has(body.authMode)) {
      throw new BadRequestException({ error: "invalid-auth-mode" });
    }

    let endpointPatch: string | undefined;
    let stdioCommandPatch: string | null | undefined = body.stdioCommand;
    let stdioArgsPatch: string[] | null | undefined = body.stdioArgs;
    let stdioCwdPatch: string | null | undefined = body.stdioCwd;

    if (nextTransport === "stdio") {
      if (
        (body.transport === "stdio" && existing.transport !== "stdio") ||
        body.stdioCommand !== undefined ||
        body.stdioArgs !== undefined ||
        body.stdioCwd !== undefined
      ) {
        if (!user?.isAdmin) {
          throw new ForbiddenException({ error: "admin-required-for-stdio-mcp" });
        }
        const checked = validateStdioServerConfig({
          command: body.stdioCommand ?? existing.stdioCommand,
          args: body.stdioArgs ?? existing.stdioArgs ?? [],
          cwd: body.stdioCwd === undefined ? existing.stdioCwd ?? undefined : body.stdioCwd ?? undefined,
        });
        if (!checked.ok) throw new BadRequestException({ error: checked.error });
        stdioCommandPatch = checked.config.command;
        stdioArgsPatch = checked.config.args;
        stdioCwdPatch = checked.config.cwd ?? null;
        endpointPatch = `stdio://${checked.config.command}`;
      }
    } else if (body.endpoint !== undefined || (body.transport && body.transport !== existing.transport)) {
      const validated = validateServiceEndpointUrl(body.endpoint ?? existing.endpoint, "direct-http");
      if (!validated.ok) throw new BadRequestException({ error: validated.error });
      if (validated.url.search || validated.url.hash) {
        throw new BadRequestException({ error: "mcp-endpoint-query-or-fragment-not-allowed" });
      }
      endpointPatch = validated.url.toString();
    }

    try {
      const server = updateMcpServer({
        userUid: uid,
        serverId: id,
        ...(body.name !== undefined ? { name: body.name } : {}),
        transport: nextTransport,
        ...(endpointPatch !== undefined ? { endpoint: endpointPatch } : {}),
        ...(stdioCommandPatch !== undefined ? { stdioCommand: stdioCommandPatch } : {}),
        ...(stdioArgsPatch !== undefined ? { stdioArgs: stdioArgsPatch } : {}),
        ...(stdioCwdPatch !== undefined ? { stdioCwd: stdioCwdPatch } : {}),
        ...(body.connectorId !== undefined ? { connectorId: body.connectorId } : {}),
        ...(body.deviceId !== undefined ? { deviceId: body.deviceId } : {}),
        ...(body.credentialRef !== undefined ? { credentialRef: body.credentialRef } : {}),
        ...(body.authMode !== undefined ? { authMode: body.authMode } : {}),
        ...(body.oauthAccountId !== undefined ? { oauthAccountId: body.oauthAccountId } : {}),
        ...(body.headers !== undefined ? { headers: body.headers, replaceHeaders: Boolean(body.replaceHeaders) } : {}),
        ...(body.pingIntervalMinutes !== undefined ? { pingIntervalMinutes: body.pingIntervalMinutes } : {}),
        ...(body.alertThresholdMs !== undefined ? { alertThresholdMs: body.alertThresholdMs } : {}),
        ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
      });
      if (!server) throw new NotFoundException({ error: "mcp-server-not-found" });
      return { server };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      throw new BadRequestException({ error: error instanceof Error ? error.message : "mcp-server-update-failed" });
    }
  }

  @Get(":id/health")
  health(@CurrentUid() uid: string, @Param("id") id: string) {
    const summary = getMcpServerHealthSummary(uid, id);
    if (!summary) throw new NotFoundException({ error: "mcp-server-not-found" });
    return summary;
  }

  @Post(":id/refresh")
  async refresh(@CurrentUid() uid: string, @Param("id") id: string) {
    try {
      return await refreshRemoteMcpServer(uid, id, this.resolveCredential);
    } catch (error) {
      if (error instanceof McpRateLimitError) {
        throw new HttpException(
          {
            error: "RATE_LIMITED",
            retryAfterSeconds: error.retryAfterSeconds,
            resetAt: error.resetAt,
            message: error.message,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      const message = error instanceof Error ? error.message : "mcp-refresh-failed";
      if (message === "mcp-server-not-found") throw new NotFoundException({ error: message });
      throw new BadRequestException({ error: message });
    }
  }

  @Post(":id/ping")
  async ping(@CurrentUid() uid: string, @Param("id") id: string) {
    try {
      return await pingRemoteMcpServer(uid, id, this.resolveCredential, "manual");
    } catch (error) {
      const message = error instanceof Error ? error.message : "mcp-ping-failed";
      if (message === "mcp-server-not-found") throw new NotFoundException({ error: message });
      throw new BadRequestException({ error: message });
    }
  }

  @Get(":id/tools")
  tools(@CurrentUid() uid: string, @Param("id") id: string) {
    const server = getMcpServer(uid, id);
    if (!server) throw new NotFoundException({ error: "mcp-server-not-found" });
    return { tools: listDiscoveredMcpTools(uid, id) };
  }

  @Patch(":id/tools/:toolId/policy")
  @UseGuards(AdminSessionGuard)
  policy(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Param("toolId") toolId: string,
    @Body()
    body: {
      enabled?: boolean;
      risk?: string;
      permissions?: string[];
      executionTimeoutMs?: number;
    },
  ) {
    if (typeof body?.enabled !== "boolean") throw new BadRequestException({ error: "enabled-boolean-required" });
    const risk = body.risk;
    if (risk !== "unknown" && risk !== "read" && risk !== "write" && risk !== "destructive") {
      throw new BadRequestException({ error: "invalid-tool-risk" });
    }
    try {
      const tool = setDiscoveredMcpToolPolicy({
        userUid: uid,
        serverId: id,
        toolId,
        enabled: body.enabled,
        risk,
        ...(Array.isArray(body.permissions) ? { permissions: body.permissions } : {}),
        ...(typeof body.executionTimeoutMs === "number" ? { executionTimeoutMs: body.executionTimeoutMs } : {}),
      });
      if (!tool) throw new NotFoundException({ error: "mcp-tool-not-found" });
      return { tool };
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      throw new BadRequestException({ error: error instanceof Error ? error.message : "mcp-tool-policy-update-failed" });
    }
  }

  @Post(":id/tools/:toolId/call")
  async call(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Param("toolId") toolId: string,
    @Body() body: { arguments?: Record<string, unknown> },
  ) {
    const args = body?.arguments ?? {};
    if (!args || typeof args !== "object" || Array.isArray(args)) {
      throw new BadRequestException({ error: "mcp-tool-arguments-must-be-object" });
    }
    try {
      return await executeRemoteMcpTool(uid, id, toolId, args, this.resolveCredential, {
        approvalStore: this.store,
        ...(process.env["APP_URL"]?.trim() ? { approvalBaseUrl: process.env["APP_URL"].trim() } : {}),
        requestedBy: "dashboard",
      });
    } catch (error) {
      if (error instanceof McpRateLimitError) {
        throw new HttpException(
          {
            error: "RATE_LIMITED",
            retryAfterSeconds: error.retryAfterSeconds,
            resetAt: error.resetAt,
            message: error.message,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      const message = error instanceof Error ? error.message : "mcp-tool-execution-failed";
      if (message === "mcp-tool-not-found") throw new NotFoundException({ error: message });
      throw new BadRequestException({ error: message });
    }
  }

  @Get(":id/executions")
  executions(@CurrentUid() uid: string, @Param("id") id: string) {
    const server = getMcpServer(uid, id);
    if (!server) throw new NotFoundException({ error: "mcp-server-not-found" });
    return { executions: listMcpToolExecutions(uid, id) };
  }

  @Delete(":id")
  remove(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Query("permanent") permanent?: string,
  ) {
    if (permanent === "true" || permanent === "1") {
      const deleted = deleteMcpServer(uid, id);
      if (!deleted) throw new NotFoundException({ error: "mcp-server-not-found" });
      return { deleted: true, permanent: true, id };
    }
    const changed = setMcpServerStatus(uid, id, "disabled");
    if (!changed) throw new NotFoundException({ error: "mcp-server-not-found" });
    return { disabled: true, id };
  }
}
