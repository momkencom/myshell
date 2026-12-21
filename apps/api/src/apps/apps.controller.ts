import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { AppProtocol, OperationRisk } from "@myshell/contracts";
import type { Response } from "express";
import { CurrentUid, CurrentUser, LocalSessionGuard } from "../auth/local-session.guard.js";
import {
  buildProviderAuthorizeUrl,
  createAppOAuthState,
  getOAuthProviderConfig,
  getOAuthProviderCredentials,
  getOAuthRedirectUri,
  listOAuthProviderStatuses,
  OAUTH_CALLBACK_PATH,
  OAUTH_STATE_COOKIE_NAME,
} from "../services/app-oauth.js";
import { buildGitHubAppInstallUrl } from "../services/github-app.js";
import { importOpenApiSpec } from "../services/openapi-importer.js";
import { MyShellStore } from "../store/myshell.store.js";

@Controller("v1/apps")
@UseGuards(LocalSessionGuard)
export class AppsController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get("oauth/providers")
  oauthProviders() {
    return {
      redirectUri: getOAuthRedirectUri(),
      providers: listOAuthProviderStatuses(),
    };
  }

  @Get("oauth/:appId/url")
  async oauthAuthorizeUrl(
    @CurrentUid() uid: string,
    @Param("appId") appId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const provider = getOAuthProviderConfig(appId);
    if (!provider) {
      throw new NotFoundException({ error: "oauth-provider-not-supported", appId });
    }
    const redirectUri = getOAuthRedirectUri();
    const creds = getOAuthProviderCredentials(provider);
    if (!creds) {
      throw new BadRequestException({
        error: "oauth-provider-not-configured",
        appId,
        clientIdEnvVar: provider.clientIdEnvVar,
        clientSecretEnvVar: provider.clientSecretEnvVar,
        redirectUri,
        setupUrl: provider.setupUrl,
      });
    }

    const { state, nonce, codeChallenge } = createAppOAuthState({
      userUid: uid,
      appId: provider.appId,
      usePkce: Boolean(provider.usePkce),
    });

    // Unpartitioned SameSite=None; Secure; HttpOnly cookie so the popup callback
    // and cross-origin iframe share the exact same CSRF nonce cookie jar.
    res.cookie(OAUTH_STATE_COOKIE_NAME, nonce, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      path: OAUTH_CALLBACK_PATH,
      maxAge: 10 * 60 * 1000,
    });

    const url =
      creds.authStrategy === "github-app" && creds.githubApp
        ? buildGitHubAppInstallUrl(creds.githubApp.appSlug, state)
        : buildProviderAuthorizeUrl(
            creds.scopesOverride ? { ...provider, scopes: creds.scopesOverride } : provider,
            creds.clientId,
            state,
            redirectUri,
            codeChallenge,
          );
    return {
      url,
      redirectUri,
      appId: provider.appId,
      authStrategy: creds.authStrategy,
    };
  }

  @Get("marketplace")
  async marketplace(@CurrentUid() uid: string) {
    const [apps, allAccounts] = await Promise.all([
      this.store.listMarketplaceApps(uid),
      this.store.listAppAccounts(uid),
    ]);
    const accountCounts = new Map<string, number>();
    for (const acc of allAccounts) {
      accountCounts.set(acc.appId, (accountCounts.get(acc.appId) ?? 0) + 1);
    }
    const oauthStatuses = new Map(
      listOAuthProviderStatuses().map((item) => [item.appId, item]),
    );
    return {
      redirectUri: getOAuthRedirectUri(),
      apps: apps.map((app) => {
        const actions = this.store.listAppActions(app.id, uid);
        const oauth = oauthStatuses.get(app.id);
        const dynamicApp = app as typeof app & {
          authStrategy?: string;
          isOfficialOAuth?: boolean;
          oauthReady?: boolean;
        };
        const oauthSupported = Boolean(oauth) || Boolean(dynamicApp.isOfficialOAuth);
        const oauthConfigured = Boolean(oauth?.configured ?? dynamicApp.oauthReady);
        return {
          ...app,
          actionsCount: actions.length,
          actionIds: actions.map((action) => action.id),
          accountsCount: accountCounts.get(app.id) ?? 0,
          oauthSupported,
          oauthConfigured,
          isOfficialOAuth: Boolean(dynamicApp.isOfficialOAuth || oauth),
          oauthReady: oauthConfigured,
          authStrategy: oauth?.authStrategy ?? dynamicApp.authStrategy ?? (oauth ? "oauth2" : undefined),
          ...(oauth?.githubAppSlug ? { githubAppSlug: oauth.githubAppSlug } : {}),
        };
      }),
    };
  }

  @Get("installed")
  async installed(@CurrentUid() uid: string) {
    return this.store.listInstalledApps(uid);
  }

  @Get("accounts")
  async allAccounts(@CurrentUid() uid: string) {
    const accounts = await this.store.listAppAccounts(uid);
    return { accounts };
  }

  // --- Per-User Private Custom Apps (strictly visible & runnable only by creator) ---

  @Get("custom")
  listCustomApps(@CurrentUid() uid: string) {
    return { apps: this.store.listPrivateApps(uid) };
  }

  @Post("custom/import-openapi")
  async importCustomOpenApi(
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

  @Post("custom")
  createCustomApp(
    @CurrentUid() uid: string,
    @Body()
    body: {
      slug?: string;
      name?: string;
      category?: string;
      description?: string;
      docsUrl?: string;
      recommendedTransport?: "direct-http" | "device-tunnel";
      authType?: string;
      authHeaderName?: string;
      baseUrl?: string;
      iconUrl?: string;
      protocols?: AppProtocol[];
      accountLabel?: string;
      token?: string;
      mcpEnabled?: boolean;
      allowedRisks?: OperationRisk[];
      requireApprovalFor?: OperationRisk[];
      tools?: Array<{
        name: string;
        labelAr?: string;
        description: string;
        descriptionAr?: string;
        method: string;
        path: string;
        riskLevel: string;
        parametersSchemaJson?: Record<string, unknown>;
      }>;
    },
  ) {
    if (!body?.slug?.trim() || !body?.name?.trim() || !body?.baseUrl?.trim()) {
      throw new BadRequestException({ error: "slug-name-baseurl-required" });
    }
    try {
      const app = this.store.upsertPrivateApp(uid, {
        slug: body.slug,
        name: body.name,
        baseUrl: body.baseUrl,
        ...(body.category !== undefined ? { category: body.category } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.docsUrl !== undefined ? { docsUrl: body.docsUrl } : {}),
        ...(body.recommendedTransport ? { recommendedTransport: body.recommendedTransport } : {}),
        ...(body.authType !== undefined ? { authType: body.authType } : {}),
        ...(body.authHeaderName !== undefined ? { authHeaderName: body.authHeaderName } : {}),
        ...(body.iconUrl !== undefined ? { iconUrl: body.iconUrl } : {}),
        ...(body.protocols ? { protocols: body.protocols } : {}),
        ...(body.accountLabel !== undefined ? { accountLabel: body.accountLabel } : {}),
        ...(body.token !== undefined ? { token: body.token } : {}),
        ...(typeof body.mcpEnabled === "boolean" ? { mcpEnabled: body.mcpEnabled } : {}),
        ...(Array.isArray(body.allowedRisks) ? { allowedRisks: body.allowedRisks } : {}),
        ...(Array.isArray(body.requireApprovalFor) ? { requireApprovalFor: body.requireApprovalFor } : {}),
        ...(Array.isArray(body.tools) ? { tools: body.tools } : {}),
      });
      return { ok: true, app };
    } catch (error) {
      const code = error instanceof Error ? error.message : "custom-app-save-failed";
      if (code === "app-slug-already-exists" || code === "app-slug-conflicts-with-marketplace") {
        throw new HttpException({ error: code }, HttpStatus.CONFLICT);
      }
      throw new BadRequestException({ error: code });
    }
  }

  @Put("custom/:appId")
  updateCustomApp(
    @CurrentUid() uid: string,
    @Param("appId") appId: string,
    @Body()
    body: {
      slug?: string;
      name?: string;
      category?: string;
      description?: string;
      docsUrl?: string;
      recommendedTransport?: "direct-http" | "device-tunnel";
      authType?: string;
      authHeaderName?: string;
      baseUrl?: string;
      iconUrl?: string;
      protocols?: AppProtocol[];
      accountLabel?: string;
      token?: string;
      mcpEnabled?: boolean;
      allowedRisks?: OperationRisk[];
      requireApprovalFor?: OperationRisk[];
      tools?: Array<{
        name: string;
        labelAr?: string;
        description: string;
        descriptionAr?: string;
        method: string;
        path: string;
        riskLevel: string;
        parametersSchemaJson?: Record<string, unknown>;
      }>;
    },
  ) {
    if (!body?.slug?.trim() || !body?.name?.trim() || !body?.baseUrl?.trim()) {
      throw new BadRequestException({ error: "slug-name-baseurl-required" });
    }
    try {
      const app = this.store.upsertPrivateApp(uid, {
        id: appId,
        slug: body.slug,
        name: body.name,
        baseUrl: body.baseUrl,
        ...(body.category !== undefined ? { category: body.category } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.docsUrl !== undefined ? { docsUrl: body.docsUrl } : {}),
        ...(body.recommendedTransport ? { recommendedTransport: body.recommendedTransport } : {}),
        ...(body.authType !== undefined ? { authType: body.authType } : {}),
        ...(body.authHeaderName !== undefined ? { authHeaderName: body.authHeaderName } : {}),
        ...(body.iconUrl !== undefined ? { iconUrl: body.iconUrl } : {}),
        ...(body.protocols ? { protocols: body.protocols } : {}),
        ...(body.accountLabel !== undefined ? { accountLabel: body.accountLabel } : {}),
        ...(body.token !== undefined ? { token: body.token } : {}),
        ...(typeof body.mcpEnabled === "boolean" ? { mcpEnabled: body.mcpEnabled } : {}),
        ...(Array.isArray(body.allowedRisks) ? { allowedRisks: body.allowedRisks } : {}),
        ...(Array.isArray(body.requireApprovalFor) ? { requireApprovalFor: body.requireApprovalFor } : {}),
        ...(Array.isArray(body.tools) ? { tools: body.tools } : {}),
      });
      return { ok: true, app };
    } catch (error) {
      const code = error instanceof Error ? error.message : "custom-app-save-failed";
      if (code === "private-app-not-found") {
        throw new NotFoundException({ error: code });
      }
      if (code === "app-slug-already-exists" || code === "app-slug-conflicts-with-marketplace") {
        throw new HttpException({ error: code }, HttpStatus.CONFLICT);
      }
      throw new BadRequestException({ error: code });
    }
  }

  @Post("custom/:appId/probe")
  async probeCustomApp(@CurrentUid() uid: string, @Param("appId") appId: string) {
    const result = await this.store.probePrivateApp(uid, appId);
    if (!result) throw new NotFoundException({ error: "private-app-not-found" });
    return result;
  }

  @Delete("custom/:appId")
  deleteCustomApp(@CurrentUid() uid: string, @Param("appId") appId: string) {
    const deleted = this.store.deletePrivateApp(uid, appId);
    if (!deleted) throw new NotFoundException({ error: "private-app-not-found" });
    return { ok: true, deleted: true, appId };
  }

  @Get(":appId/accounts")
  async appAccounts(@CurrentUid() uid: string, @Param("appId") appId: string) {
    const accounts = await this.store.listAppAccounts(uid, appId);
    return { appId, accounts };
  }

  @Post(":appId/accounts/token")
  async connectWithToken(
    @CurrentUid() uid: string,
    @Param("appId") appId: string,
    @Body() body: { accountLabel?: string; endpointUrl?: string; token?: string },
  ) {
    const result = await this.store.connectAppWithToken(uid, appId, {
      accountLabel: typeof body?.accountLabel === "string" ? body.accountLabel : "",
      ...(typeof body?.endpointUrl === "string" ? { endpointUrl: body.endpointUrl } : {}),
      token: typeof body?.token === "string" ? body.token : "",
    });
    if (result.error === "app-not-found") {
      throw new NotFoundException({ error: result.error, appId });
    }
    if (result.error || !result.account) {
      throw new BadRequestException({ error: result.error ?? "account-connect-failed" });
    }
    return { account: result.account };
  }

  @Post(":appId/accounts/:accountId/test")
  async testAccount(
    @CurrentUid() uid: string,
    @Param("appId") appId: string,
    @Param("accountId") accountId: string,
  ) {
    return this.store.testAppAccount(uid, appId, accountId);
  }

  @Post(":appId/accounts/:accountId/refresh")
  async refreshAccount(
    @CurrentUid() uid: string,
    @Param("appId") appId: string,
    @Param("accountId") accountId: string,
  ) {
    return this.store.refreshAppAccount(uid, appId, accountId);
  }

  @Patch(":appId/accounts/:accountId/permissions")
  async updateAccountPermissions(
    @CurrentUid() uid: string,
    @Param("appId") appId: string,
    @Param("accountId") accountId: string,
    @Body()
    body: {
      mcpEnabled?: boolean;
      allowedRisks?: OperationRisk[];
      requireApprovalFor?: OperationRisk[];
    },
  ) {
    const updated = await this.store.updateAppAccountPermissions(uid, appId, accountId, {
      ...(typeof body?.mcpEnabled === "boolean" ? { mcpEnabled: body.mcpEnabled } : {}),
      ...(Array.isArray(body?.allowedRisks) ? { allowedRisks: body.allowedRisks } : {}),
      ...(Array.isArray(body?.requireApprovalFor)
        ? { requireApprovalFor: body.requireApprovalFor }
        : {}),
    });
    if (!updated) throw new NotFoundException({ error: "account-not-found", appId, accountId });
    return { account: updated };
  }

  @Patch(":appId/accounts/:accountId")
  async updateAccountSettings(
    @CurrentUid() uid: string,
    @Param("appId") appId: string,
    @Param("accountId") accountId: string,
    @Body()
    body: {
      accountLabel?: string;
      endpointUrl?: string;
      token?: string;
    },
  ) {
    const res = await this.store.updateAppAccountSettings(uid, appId, accountId, {
      ...(typeof body?.accountLabel === "string" ? { accountLabel: body.accountLabel } : {}),
      ...(typeof body?.endpointUrl === "string" ? { endpointUrl: body.endpointUrl } : {}),
      ...(typeof body?.token === "string" ? { token: body.token } : {}),
    });
    if (res.error === "account-not-found") {
      throw new NotFoundException({ error: "account-not-found", appId, accountId });
    }
    if (res.error || !res.account) {
      throw new BadRequestException({ error: res.error ?? "account-update-failed" });
    }
    return { account: res.account };
  }

  @Post(":appId/probe")
  async probeApp(@CurrentUid() uid: string, @Param("appId") appId: string) {
    const result = await this.store.probeMarketplaceApp(uid, appId);
    if (!result) throw new NotFoundException({ error: "app-not-found", appId });
    return result;
  }

  @Get("triggers")
  async allTriggers(@CurrentUid() uid: string) {
    const triggers = await this.store.listAppTriggers(uid);
    return { triggers };
  }

  @Get(":appId/triggers")
  async appTriggers(@CurrentUid() uid: string, @Param("appId") appId: string) {
    const triggers = await this.store.listAppTriggers(uid, appId);
    return { appId, triggers };
  }

  @Post(":appId/triggers")
  async createTrigger(
    @CurrentUid() uid: string,
    @Param("appId") appId: string,
    @Body()
    body: { eventType?: string; name?: string; accountId?: string; targetActionId?: string },
  ) {
    const res = await this.store.createAppTrigger(uid, appId, {
      eventType: typeof body?.eventType === "string" ? body.eventType : "",
      name: typeof body?.name === "string" ? body.name : "",
      ...(typeof body?.accountId === "string" && body.accountId ? { accountId: body.accountId } : {}),
      ...(typeof body?.targetActionId === "string" && body.targetActionId
        ? { targetActionId: body.targetActionId }
        : {}),
    });
    if (res.error === "app-not-found") {
      throw new NotFoundException({ error: res.error, appId });
    }
    if (res.error || !res.trigger) {
      throw new BadRequestException({ error: res.error ?? "trigger-create-failed" });
    }
    return { trigger: res.trigger, signingSecret: res.signingSecret };
  }

  @Patch(":appId/triggers/:triggerId")
  async updateTrigger(
    @CurrentUid() uid: string,
    @Param("appId") appId: string,
    @Param("triggerId") triggerId: string,
    @Body() body: { enabled?: boolean },
  ) {
    const updated = await this.store.toggleAppTrigger(
      uid,
      appId,
      triggerId,
      Boolean(body?.enabled),
    );
    if (!updated) throw new NotFoundException({ error: "trigger-not-found", appId, triggerId });
    return { trigger: updated };
  }

  @Delete(":appId/triggers/:triggerId")
  async deleteTrigger(
    @CurrentUid() uid: string,
    @Param("appId") appId: string,
    @Param("triggerId") triggerId: string,
  ) {
    const deleted = await this.store.deleteAppTrigger(uid, appId, triggerId);
    if (!deleted) throw new NotFoundException({ error: "trigger-not-found", appId, triggerId });
    return { deleted: true, appId, triggerId };
  }

  @Post(":appId/triggers/:triggerId/simulate")
  async simulateTrigger(
    @CurrentUid() uid: string,
    @Param("appId") appId: string,
    @Param("triggerId") triggerId: string,
  ) {
    const res = await this.store.simulateAppTrigger(uid, appId, triggerId);
    if (!res.ok) throw new NotFoundException({ error: res.error ?? "trigger-not-found" });
    return { ok: true, log: res.log };
  }

  @Get("logs")
  async allLogs(
    @CurrentUid() uid: string,
    @Query("appId") appId?: string,
    @Query("source") source?: string,
    @Query("status") status?: string,
  ) {
    const logs = await this.store.listAppExecutionLogs(uid, {
      ...(appId ? { appId } : {}),
      ...(source ? { source } : {}),
      ...(status ? { status } : {}),
    });
    return { logs };
  }

  @Get(":appId/logs")
  async appLogs(@CurrentUid() uid: string, @Param("appId") appId: string) {
    const logs = await this.store.listAppExecutionLogs(uid, { appId });
    return { appId, logs };
  }

  @Delete(":appId/accounts/:accountId")
  async deleteAccount(
    @CurrentUid() uid: string,
    @Param("appId") appId: string,
    @Param("accountId") accountId: string,
  ) {
    const deleted = await this.store.deleteAppAccount(uid, appId, accountId);
    if (!deleted) throw new NotFoundException({ error: "account-not-found", appId, accountId });
    return { deleted: true, appId, accountId };
  }

  @Get(":appId/actions")
  async appActions(@CurrentUid() uid: string, @Param("appId") appId: string) {
    return { appId, actions: this.store.listAppActions(appId, uid) };
  }

  @Post(":appId/actions/:actionId")
  async executeAction(
    @CurrentUid() uid: string,
    @CurrentUser() user: { uid: string; email: string; name?: string | null; isAdmin: boolean },
    @Param("appId") appId: string,
    @Param("actionId") actionId: string,
    @Body() body: { connectionId?: string; params?: Record<string, unknown> },
  ) {
    if (!body?.connectionId || typeof body.connectionId !== "string") {
      throw new BadRequestException({ error: "connection-id-required" });
    }
    const actor = user.email || user.uid;
    const result = await this.store.runAppAction(uid, appId, actionId, {
      connectionId: body.connectionId.trim(),
      params: body.params && typeof body.params === "object" ? body.params : {},
      actor: "workspace-owner",
    });
    if (
      result.reason === "app-not-found" ||
      result.reason === "app-action-not-found" ||
      result.reason === "service-not-found"
    ) {
      throw new NotFoundException({ error: result.reason, appId, actionId });
    }
    if (result.reason === "quota-exceeded") {
      throw new HttpException(
        {
          error: "quota-exceeded",
          message: "Monthly tool-call quota reached. Upgrade plan or wait for reset.",
          quotaUsage: result.quotaUsage,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (
      !result.allowed &&
      (result.reason.startsWith("missing-param:") ||
        result.reason.startsWith("invalid-param:") ||
        result.reason === "connection-app-mismatch")
    ) {
      throw new BadRequestException({ error: result.reason });
    }
    return { ...result, requestedBy: actor };
  }

  @Get(":appId/connections")
  async appConnections(@CurrentUid() uid: string, @Param("appId") appId: string) {
    const result = await this.store.listAppConnections(uid, appId);
    if (!result.installed) {
      throw new NotFoundException({ error: "app-not-installed", appId });
    }
    return { appId, connections: result.connections };
  }

  @Post(":appId/install")
  async install(@CurrentUid() uid: string, @Param("appId") appId: string) {
    const result = await this.store.installMarketplaceApp(uid, appId);
    if (result.error === "app-not-found") {
      throw new NotFoundException({ error: result.error, appId });
    }
    if (result.error || !result.installation) {
      throw new BadRequestException({ error: result.error ?? "app-install-failed" });
    }
    return { installation: result.installation };
  }

  @Delete(":appId")
  async uninstall(@CurrentUid() uid: string, @Param("appId") appId: string) {
    const deleted = await this.store.uninstallMarketplaceApp(uid, appId);
    if (!deleted) throw new NotFoundException({ error: "app-installation-not-found", appId });
    return { deleted: true, appId };
  }
}
