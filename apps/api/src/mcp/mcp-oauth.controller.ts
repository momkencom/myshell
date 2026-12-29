import { BadRequestException, Controller, Get, Query } from "@nestjs/common";
import { completeMcpOAuthAuthorization } from "./mcp-oauth.service.js";

@Controller("v1/mcp/oauth")
export class McpOAuthCallbackController {
  @Get("callback")
  async callback(
    @Query("serverId") serverId?: string,
    @Query("code") code?: string,
    @Query("state") state?: string,
    @Query("error") providerError?: string,
  ) {
    if (providerError) throw new BadRequestException({ error: "mcp-oauth-provider-denied" });
    if (!serverId || !code || !state) throw new BadRequestException({ error: "mcp-oauth-callback-parameters-required" });
    try {
      return await completeMcpOAuthAuthorization(serverId, code, state);
    } catch (error) {
      throw new BadRequestException({ error: error instanceof Error ? error.message : "mcp-oauth-callback-failed" });
    }
  }
}
