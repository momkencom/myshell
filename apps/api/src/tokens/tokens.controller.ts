import {
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

@UseGuards(LocalSessionGuard)
@Controller("v1/tokens")
export class TokensController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get()
  async listTokens(@CurrentUid() uid: string) {
    return { tokens: await this.store.listMcpTokens(uid) };
  }

  @Post()
  async createToken(
    @CurrentUid() uid: string,
    @Body() body: { name?: string; scopes?: string[] },
  ) {
    return this.store.createMcpToken(uid, {
      name: body?.name ?? "MCP Client",
      scopes: Array.isArray(body?.scopes) ? body.scopes : ["devices:read", "files:read"],
    });
  }

  @Post(":id/revoke")
  async revokeToken(@CurrentUid() uid: string, @Param("id") id: string) {
    const token = await this.store.revokeMcpToken(uid, id);
    if (!token) throw new NotFoundException({ error: "token-not-found", id });
    return { token };
  }
}
