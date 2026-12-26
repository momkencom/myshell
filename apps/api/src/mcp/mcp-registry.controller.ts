import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import {
  listDiscoveredMcpTools,
  listMcpServers,
  registerMcpServer,
  setMcpServerStatus,
  setDiscoveredMcpToolPolicy,
  listMcpToolExecutions,
} from "@myshell/database";
import { validateStdioServerConfig } from "@myshell/security";
import { AdminSessionGuard, CurrentUid, CurrentUser, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";
import { validateServiceEndpointUrl } from "../proxy-security.js";
import { cancelRemoteMcpExecution, executeRemoteMcpTool, pingRemoteMcpServer, recoverInterruptedRemoteMcpExecutions, refreshRemoteMcpServer } from "./mcp-registry.service.js";


@UseGuards(LocalSessionGuard)
@Controller("v1/mcp/servers")
export class McpRegistryController {
  constructor(private readonly store: MyShellStore) {
    recoverInterruptedRemoteMcpExecutions();
  }

  private resolveCredential = async (uid: string, ref: string) =>
    ref.startsWith("vault:/")
      ? this.store.getDecryptedVaultSecretByPath(uid, ref)
      : this.store.getDecryptedVaultSecret(uid, ref);
  @Get()
  list(@CurrentUid() uid: string) {
    return { servers: listMcpServers(uid) };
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
        });
        return { server };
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
      });
      return { server };
    } catch (error) {
      throw new BadRequestException({ error: error instanceof Error ? error.message : "mcp-server-registration-failed" });
    }
  }

  @Post(":id/refresh")
  async refresh(@CurrentUid() uid: string, @Param("id") id: string) {
    try {
      return await refreshRemoteMcpServer(uid, id, this.resolveCredential);
    } catch (error) {
      const message = error instanceof Error ? error.message : "mcp-refresh-failed";
      if (message === "mcp-server-not-found") throw new NotFoundException({ error: message });
      throw new BadRequestException({ error: message });
    }
  }

  @Post(":id/ping")
  async ping(@CurrentUid() uid: string, @Param("id") id: string) {
    try {
      return await pingRemoteMcpServer(uid, id, this.resolveCredential);
    } catch (error) {
      const message = error instanceof Error ? error.message : "mcp-ping-failed";
      if (message === "mcp-server-not-found") throw new NotFoundException({ error: message });
      throw new BadRequestException({ error: message });
    }
  }


  @Get(":id/tools")
  tools(@CurrentUid() uid: string, @Param("id") id: string) {
    const servers = listMcpServers(uid);
    if (!servers.some((server) => server.id === id)) throw new NotFoundException({ error: "mcp-server-not-found" });
    return { tools: listDiscoveredMcpTools(uid, id) };
  }


  @Patch(":id/tools/:toolId/policy")
  @UseGuards(AdminSessionGuard)
  policy(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Param("toolId") toolId: string,
    @Body() body: { enabled?: boolean; risk?: string },
  ) {
    if (typeof body?.enabled !== "boolean") throw new BadRequestException({ error: "enabled-boolean-required" });
    const risk = body.risk;
    if (risk !== "unknown" && risk !== "read" && risk !== "write" && risk !== "destructive") {
      throw new BadRequestException({ error: "invalid-tool-risk" });
    }
    try {
      const tool = setDiscoveredMcpToolPolicy({ userUid: uid, serverId: id, toolId, enabled: body.enabled, risk });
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
    @Body() body: { arguments?: Record<string, unknown>; asynchronous?: boolean },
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
        asynchronous: body?.asynchronous === true,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "mcp-tool-execution-failed";
      if (message === "mcp-tool-not-found") throw new NotFoundException({ error: message });
      throw new BadRequestException({ error: message });
    }
  }

  @Delete(":id/executions/:executionId")
  cancelExecution(@CurrentUid() uid: string, @Param("id") id: string, @Param("executionId") executionId: string) {
    try {
      return cancelRemoteMcpExecution(uid, id, executionId);
    } catch (error) {
      const message = error instanceof Error ? error.message : "mcp-execution-cancel-failed";
      if (message === "mcp-server-not-found" || message === "mcp-execution-not-found") {
        throw new NotFoundException({ error: message });
      }
      throw new BadRequestException({ error: message });
    }
  }

  @Get(":id/executions")
  executions(@CurrentUid() uid: string, @Param("id") id: string) {
    const servers = listMcpServers(uid);
    if (!servers.some((server) => server.id === id)) throw new NotFoundException({ error: "mcp-server-not-found" });
    return { executions: listMcpToolExecutions(uid, id) };
  }

  @Delete(":id")
  disable(@CurrentUid() uid: string, @Param("id") id: string) {
    const changed = setMcpServerStatus(uid, id, "disabled");
    if (!changed) throw new NotFoundException({ error: "mcp-server-not-found" });
    return { disabled: true, id };
  }
}
