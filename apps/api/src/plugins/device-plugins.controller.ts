import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import type { OperationRisk } from "@myshell/contracts";
import { CurrentUid, LocalSessionGuard } from "../auth/local-session.guard.js";
import { MyShellStore } from "../store/myshell.store.js";
import {
  createDevicePlugin,
  deleteDevicePlugin,
  type DevicePluginLifecycleAction,
  discoverLocalDeviceServices,
  getDevicePlugin,
  invokeDevicePluginTool,
  listDevicePluginsForDevice,
  runDevicePluginAction,
  updateDevicePlugin,
  updateDevicePluginToolSettings,
  type UpsertDevicePluginInput,
} from "./device-plugins.service.js";
import { getDevicePluginRecipe, listEffectivePluginRecipes } from "./plugin-recipes.js";

const VALID_ACTIONS = new Set<DevicePluginLifecycleAction>([
  "install",
  "start",
  "stop",
  "restart",
  "health",
  "check-prereqs",
  "discover",
  "logs",
  "uninstall",
]);

function mapPluginError(err: unknown): never {
  const message = err instanceof Error ? err.message : "plugin-request-failed";
  if (message === "plugin-slug-already-exists") {
    throw new ConflictException({ error: message });
  }
  throw new BadRequestException({ error: message });
}

@UseGuards(LocalSessionGuard)
@Controller("v1")
export class DevicePluginsController {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  @Get("plugin-recipes")
  listRecipes() {
    return { recipes: listEffectivePluginRecipes() };
  }

  @Get("devices/:deviceId/plugins")
  async listPlugins(@CurrentUid() uid: string, @Param("deviceId") deviceId: string) {
    const device = await this.store.getDevice(uid, deviceId);
    if (!device) throw new NotFoundException({ error: "device-not-found" });
    const plugins = await listDevicePluginsForDevice(uid, deviceId);
    return {
      plugins,
      deviceStatus: device.status,
      liveTunnelConnected: this.store.hasLiveAgent(device.id),
    };
  }

  @Get("devices/:deviceId/plugins/:pluginId")
  async getPlugin(
    @CurrentUid() uid: string,
    @Param("deviceId") deviceId: string,
    @Param("pluginId") pluginId: string,
  ) {
    const plugin = await getDevicePlugin(uid, deviceId, pluginId);
    if (!plugin) throw new NotFoundException({ error: "plugin-not-found" });
    return { plugin };
  }

  @Post("devices/:deviceId/plugins")
  async createPlugin(
    @CurrentUid() uid: string,
    @Param("deviceId") deviceId: string,
    @Body() body: UpsertDevicePluginInput,
  ) {
    const device = await this.store.getDevice(uid, deviceId);
    if (!device) throw new NotFoundException({ error: "device-not-found" });
    try {
      const plugin = await createDevicePlugin(uid, deviceId, body, device.name || device.id);
      return { plugin };
    } catch (err) {
      mapPluginError(err);
    }
  }

  @Post("devices/:deviceId/plugins/discover")
  async discoverLocal(
    @CurrentUid() uid: string,
    @Param("deviceId") deviceId: string,
    @Body() body?: { mcpConfigJson?: string },
  ) {
    const result = await discoverLocalDeviceServices(this.store, uid, deviceId, {
      ...(typeof body?.mcpConfigJson === "string" ? { mcpConfigJson: body.mcpConfigJson } : {}),
    });
    if (!result.allowed && result.reason === "device-not-found") {
      throw new NotFoundException({ error: "device-not-found" });
    }
    return result;
  }

  @Post("devices/:deviceId/plugins/install-recipe")
  async installFromRecipe(
    @CurrentUid() uid: string,
    @Param("deviceId") deviceId: string,
    @Body()
    body: {
      recipeId?: string;
      slug?: string;
      name?: string;
      autoInstall?: boolean;
      auth?: UpsertDevicePluginInput["auth"];
    },
  ) {
    const device = await this.store.getDevice(uid, deviceId);
    if (!device) throw new NotFoundException({ error: "device-not-found" });
    const recipeId = body?.recipeId?.trim();
    if (!recipeId) throw new BadRequestException({ error: "recipe-id-required" });

    const existingList = await listDevicePluginsForDevice(uid, deviceId);
    let plugin = existingList.find(
      (item) => item.recipeId === recipeId || (body?.slug && item.slug === body.slug.trim()),
    );
    let createdNew = false;

    if (!plugin) {
      const recipe = getDevicePluginRecipe(recipeId);
      if (!recipe) throw new NotFoundException({ error: "plugin-recipe-not-found" });
      try {
        plugin = await createDevicePlugin(
          uid,
          deviceId,
          {
            recipeId: recipe.id,
            name: body?.name?.trim() || recipe.name,
            sourceType: recipe.sourceType,
            transport: recipe.transport,
            ...(body?.slug ? { slug: body.slug.trim() } : {}),
            ...(body?.auth ? { auth: body.auth } : {}),
            exposeViaMcp: true,
          },
          device.name || device.id,
        );
        createdNew = true;
      } catch (err) {
        mapPluginError(err);
      }
    }

    if (body?.autoInstall === false) {
      return { plugin, createdNew, allowed: true, reason: "created" };
    }

    const installResult = await runDevicePluginAction(this.store, uid, deviceId, plugin.id, "install", {
      actor: "workspace-owner",
      source: "console",
    });
    return {
      ...installResult,
      install: {
        status: installResult.plugin?.status,
        approvalRequired: installResult.approvalRequired,
        approvalRequestId: installResult.approvalRequestId,
        reason: installResult.reason,
      },
      plugin: installResult.plugin ?? plugin,
      createdNew,
    };
  }

  @Patch("devices/:deviceId/plugins/:pluginId")
  async patchPlugin(
    @CurrentUid() uid: string,
    @Param("deviceId") deviceId: string,
    @Param("pluginId") pluginId: string,
    @Body() body: Partial<UpsertDevicePluginInput>,
  ) {
    try {
      const plugin = await updateDevicePlugin(uid, deviceId, pluginId, body);
      if (!plugin) throw new NotFoundException({ error: "plugin-not-found" });
      return { plugin };
    } catch (err) {
      mapPluginError(err);
    }
  }

  @Delete("devices/:deviceId/plugins/:pluginId")
  async removePlugin(
    @CurrentUid() uid: string,
    @Param("deviceId") deviceId: string,
    @Param("pluginId") pluginId: string,
  ) {
    const removed = deleteDevicePlugin(uid, deviceId, pluginId);
    if (!removed) throw new NotFoundException({ error: "plugin-not-found" });
    return { ok: true };
  }

  @Post("devices/:deviceId/plugins/:pluginId/actions/:action")
  async performAction(
    @CurrentUid() uid: string,
    @Param("deviceId") deviceId: string,
    @Param("pluginId") pluginId: string,
    @Param("action") actionRaw: string,
  ) {
    if (!VALID_ACTIONS.has(actionRaw as DevicePluginLifecycleAction)) {
      throw new BadRequestException({ error: "invalid-plugin-action" });
    }
    const action = actionRaw as DevicePluginLifecycleAction;
    const result = await runDevicePluginAction(this.store, uid, deviceId, pluginId, action, {
      actor: "workspace-owner",
      source: "console",
    });
    if (result.reason === "plugin-not-found" || result.reason === "device-not-found") {
      throw new NotFoundException({ error: result.reason });
    }
    return result;
  }

  @Patch("devices/:deviceId/plugins/:pluginId/tools/:toolId")
  async patchTool(
    @CurrentUid() uid: string,
    @Param("deviceId") deviceId: string,
    @Param("pluginId") pluginId: string,
    @Param("toolId") toolId: string,
    @Body() body: { enabled?: boolean; risk?: OperationRisk },
  ) {
    try {
      const tool = await updateDevicePluginToolSettings(uid, deviceId, pluginId, toolId, body);
      if (!tool) throw new NotFoundException({ error: "plugin-tool-not-found" });
      return { tool };
    } catch (err) {
      mapPluginError(err);
    }
  }

  @Post("devices/:deviceId/plugins/:pluginId/tools/:toolId/invoke")
  async invokeTool(
    @CurrentUid() uid: string,
    @Param("deviceId") deviceId: string,
    @Param("pluginId") pluginId: string,
    @Param("toolId") toolId: string,
    @Body() body: { arguments?: Record<string, unknown> },
  ) {
    const plugin = await getDevicePlugin(uid, deviceId, pluginId);
    if (!plugin) throw new NotFoundException({ error: "plugin-not-found" });
    const tool = plugin.tools.find((t) => t.id === toolId);
    if (!tool) throw new NotFoundException({ error: "plugin-tool-not-found" });
    const result = await invokeDevicePluginTool(
      this.store,
      uid,
      deviceId,
      pluginId,
      tool.toolName,
      body?.arguments && typeof body.arguments === "object" ? body.arguments : {},
      { actor: "workspace-owner", source: "console" },
    );
    return result;
  }
}
