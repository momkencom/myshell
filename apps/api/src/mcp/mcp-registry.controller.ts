import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import {
  listDiscoveredMcpTools,
  listMcpServers,
  registerMcpServer,
  setMcpServerStatus,
} from "@myshell/database";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { validateServiceEndpointUrl } from "../proxy-security.js";
import { refreshRemoteMcpServer } from "./mcp-registry.service.js";

@UseGuards(LocalSessionGuard)
@Controller("v1/mcp/servers")
export class McpRegistryController {
  @Get()
  list(@CurrentUid() uid: string) {
    return { servers: listMcpServers(uid) };
  }

  @Post()
  register(
    @CurrentUid() uid: string,
    @Body() body: { name?: string; transport?: string; endpoint?: string; connectorId?: string; deviceId?: string; credentialRef?: string },
  ) {
    const name = body?.name?.trim();
    if (!name) throw new BadRequestException({ error: "mcp-server-name-required" });
    if (body.transport !== "streamable-http" && body.transport !== "sse") {
      throw new BadRequestException({ error: "unsupported-mcp-transport" });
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
      return await refreshRemoteMcpServer(uid, id);
    } catch (error) {
      const message = error instanceof Error ? error.message : "mcp-refresh-failed";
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

  @Delete(":id")
  disable(@CurrentUid() uid: string, @Param("id") id: string) {
    const changed = setMcpServerStatus(uid, id, "disabled");
    if (!changed) throw new NotFoundException({ error: "mcp-server-not-found" });
    return { disabled: true, id };
  }
}
