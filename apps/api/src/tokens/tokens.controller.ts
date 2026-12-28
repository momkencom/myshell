import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import type { McpTokenPresetRecord, TrustLevel } from "@myshell/contracts";
import { filterAllowedMcpScopes, isValidTrustLevel, MCP_SUITE_SCOPES } from "@myshell/security";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";
import { resetMcpTokenRateLimit } from "../mcp/mcp-http.handler.js";

const DEFAULT_READ_ONLY_SCOPES = [
  "devices:read",
  "metrics:read",
  "jobs:read",
  "vault:metadata",
  "monitoring:read",
  "history:read",
  "toolkit:read",
];

export const MCP_TOKEN_PRESETS: McpTokenPresetRecord[] = [
  {
    id: "read-only",
    label: "Read-Only Monitoring",
    labelAr: "مراقبة وقراءة فقط",
    description: "Inspect devices, metrics, jobs, alerts, uptime checks, and audit history with no write access.",
    descriptionAr: "فحص الأجهزة والمقاييس والمهام والتنبيهات وفحوصات التوفر دون صلاحيات تعديل.",
    scopes: filterAllowedMcpScopes(DEFAULT_READ_ONLY_SCOPES),
    defaultExpiryDays: 90,
    defaultRateLimitPerMin: 180,
  },
  {
    id: "database-inspector",
    label: "Database Inspector",
    labelAr: "فاحص قواعد البيانات",
    description: "List read-only SQLite, Postgres, and MySQL connections, inspect schemas, and run SELECT queries.",
    descriptionAr: "عرض اتصالات قواعد البيانات وفحص المخططات وتنفيذ استعلامات SELECT للقراءة فقط.",
    scopes: filterAllowedMcpScopes(["devices:read", "db:read", "history:read"]),
    defaultExpiryDays: 30,
    defaultRateLimitPerMin: 90,
  },
  {
    id: "ops-and-files",
    label: "Ops & Confined Files",
    labelAr: "العمليات والملفات المقيدة",
    description: "Read/edit confined files, run allowlisted commands, inspect logs, and request owner approvals.",
    descriptionAr: "قراءة وتعديل الملفات المقيدة وتنفيذ الأوامر المسموحة وفحص السجلات وطلب الموافقات.",
    scopes: filterAllowedMcpScopes([
      "devices:read",
      "metrics:read",
      "files:read",
      "files:write",
      "commands:exec",
      "jobs:read",
      "jobs:control",
      "monitoring:read",
      "history:read",
      "toolkit:read",
      "approvals:request",
    ]),
    defaultExpiryDays: 30,
    defaultRateLimitPerMin: 180,
  },
  {
    id: "backups-tunnels",
    label: "Backups & Tunnels",
    labelAr: "النسخ الاحتياطي والأنفاق",
    description: "Verify and run automated encrypted backups and manage ephemeral loopback port forwards.",
    descriptionAr: "التحقق من النسخ الاحتياطية وتشغيلها وإدارة أنفاق إعادة التوجيه المؤقتة.",
    scopes: filterAllowedMcpScopes([
      "devices:read",
      "backups:read",
      "backups:control",
      "tunnels:control",
      "history:read",
      "approvals:request",
    ]),
    defaultExpiryDays: 30,
    defaultRateLimitPerMin: 90,
  },
  {
    id: "full-access-cli",
    label: "Full-Access CLI & Tools",
    labelAr: "وصول كامل لسطر الأوامر والأدوات",
    description: "Run command_exec, device_exec, interactive sessions, background jobs, and confined files with Full-Access CLI tooling.",
    descriptionAr: "تشغيل command_exec والأوامر والجلسات التفاعلية والمهام والملفات المقيدة عبر واجهة CLI الكاملة.",
    scopes: filterAllowedMcpScopes([
      "devices:read",
      "metrics:read",
      "commands:exec",
      "files:read",
      "files:write",
      "sessions:control",
      "jobs:read",
      "jobs:control",
      "monitoring:read",
      "history:read",
      "tunnels:control",
      "backups:read",
      "db:read",
      "toolkit:read",
      "approvals:request",
    ]),
    defaultExpiryDays: 14,
    defaultRateLimitPerMin: 360,
  },
  {
    id: "full-suite",
    label: "Full Suite",
    labelAr: "الحزمة الكاملة",
    description: "All available MyShell MCP scopes with approval gates enforced by device trust policy.",
    descriptionAr: "جميع صلاحيات MCP المتاحة مع تطبيق بوابات الموافقة وفق سياسة الجهاز.",
    scopes: [...MCP_SUITE_SCOPES],
    defaultExpiryDays: 7,
    defaultRateLimitPerMin: 360,
  },
];

@UseGuards(LocalSessionGuard)
@Controller("v1/tokens")
export class TokensController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get()
  async listTokens(@CurrentUid() uid: string) {
    return { tokens: await this.store.listMcpTokens(uid) };
  }

  @Get("presets")
  getPresets() {
    return { presets: MCP_TOKEN_PRESETS };
  }

  @Post()
  async createToken(
    @CurrentUid() uid: string,
    @Body()
    body: {
      name?: string;
      scopes?: unknown;
      preset?: string;
      expiresInDays?: number | null;
      rateLimitPerMin?: number;
      trustLevel?: TrustLevel | null;
    },
  ) {
    const rawName = typeof body?.name === "string" ? body.name.trim() : "";
    const name = rawName ? rawName.slice(0, 80) : "MCP Client";
    const preset = typeof body?.preset === "string"
      ? MCP_TOKEN_PRESETS.find((item) => item.id === body.preset)
      : undefined;

    let scopes: string[];
    if (body?.scopes !== undefined) {
      scopes = filterAllowedMcpScopes(body.scopes);
      if (scopes.length === 0) {
        throw new BadRequestException({ error: "at-least-one-valid-scope-required" });
      }
    } else if (preset) {
      scopes = [...preset.scopes];
    } else {
      scopes = [...DEFAULT_READ_ONLY_SCOPES];
    }

    let expiresAt: string | undefined;
    const requestedDays = body?.expiresInDays === undefined ? preset?.defaultExpiryDays ?? null : body.expiresInDays;
    if (requestedDays !== null && requestedDays !== undefined) {
      const days = Number(requestedDays);
      if (!Number.isFinite(days) || days < 1 || days > 365) {
        throw new BadRequestException({ error: "expires-in-days-out-of-range" });
      }
      expiresAt = new Date(Date.now() + Math.floor(days) * 24 * 60 * 60 * 1000).toISOString();
    }

    const rawRate = body?.rateLimitPerMin === undefined ? preset?.defaultRateLimitPerMin ?? 180 : Number(body.rateLimitPerMin);
    if (!Number.isFinite(rawRate) || rawRate < 5 || rawRate > 3000) {
      throw new BadRequestException({ error: "rate-limit-out-of-range" });
    }
    const rateLimitPerMin = Math.floor(rawRate);

    const rawTrust = body?.trustLevel;
    if (rawTrust !== undefined && rawTrust !== null && !isValidTrustLevel(rawTrust)) {
      throw new BadRequestException({ error: "invalid-trust-level" });
    }

    return this.store.createMcpToken(uid, {
      name,
      scopes,
      rateLimitPerMin,
      ...(rawTrust !== undefined ? { trustLevel: rawTrust } : {}),
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    });
  }

  @Patch(":id/trust")
  async updateTokenTrust(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body: { trustLevel?: TrustLevel | null },
  ) {
    const raw = body?.trustLevel;
    if (raw !== null && raw !== undefined && !isValidTrustLevel(raw)) {
      throw new BadRequestException({ error: "invalid-trust-level" });
    }
    const token = await this.store.updateMcpTokenTrustLevel(
      uid,
      id,
      raw === undefined ? null : raw,
    );
    if (!token) throw new NotFoundException({ error: "token-not-found", id });
    return { token };
  }

  @Patch(":id/rate-limit")
  async updateTokenRateLimit(
    @CurrentUid() uid: string,
    @Param("id") id: string,
    @Body() body: { rateLimitPerMin?: number },
  ) {
    const rawRate = Number(body?.rateLimitPerMin);
    if (!Number.isFinite(rawRate) || rawRate < 5 || rawRate > 3000) {
      throw new BadRequestException({ error: "rate-limit-out-of-range", min: 5, max: 3000 });
    }
    const rateLimitPerMin = Math.floor(rawRate);
    const token = await this.store.updateMcpTokenRateLimit(uid, id, rateLimitPerMin);
    if (!token) throw new NotFoundException({ error: "token-not-found", id });
    // Clear the active sliding-window bucket so the raised limit takes effect immediately.
    resetMcpTokenRateLimit(token.id);
    if (token.prefix) {
      resetMcpTokenRateLimit(`${uid}:${token.prefix}`);
    }
    return { token, bucketReset: true };
  }

  @Post(":id/revoke")
  async revokeToken(@CurrentUid() uid: string, @Param("id") id: string) {
    const token = await this.store.revokeMcpToken(uid, id);
    if (!token) throw new NotFoundException({ error: "token-not-found", id });
    return { token };
  }
}
