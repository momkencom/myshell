import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { filterAllowedMcpScopes } from "@myshell/security";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";

const DEFAULT_READ_ONLY_SCOPES = [
  "devices:read",
  "metrics:read",
  "jobs:read",
  "vault:metadata",
  "monitoring:read",
  "history:read",
];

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
    @Body() body: { name?: string; scopes?: unknown },
  ) {
    const rawName = typeof body?.name === "string" ? body.name.trim() : "";
    const name = rawName ? rawName.slice(0, 80) : "MCP Client";
    let scopes: string[];
    if (body?.scopes !== undefined) {
      scopes = filterAllowedMcpScopes(body.scopes);
      if (scopes.length === 0) {
        throw new BadRequestException({ error: "at-least-one-valid-scope-required" });
      }
    } else {
      scopes = [...DEFAULT_READ_ONLY_SCOPES];
    }
    return this.store.createMcpToken(uid, { name, scopes });
  }

  @Post(":id/revoke")
  async revokeToken(@CurrentUid() uid: string, @Param("id") id: string) {
    const token = await this.store.revokeMcpToken(uid, id);
    if (!token) throw new NotFoundException({ error: "token-not-found", id });
    return { token };
  }
}
