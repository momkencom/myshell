import { Controller, Get, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import {
  buildClientSetupConfigs,
  buildPluginManifests,
  buildPluginZipBuffer,
} from "./openai-plugin-pack.js";

function resolvePublicOrigin(req: Request): string {
  const fwdHost = req.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = fwdHost || req.get("host") || "shell.momken.com";
  const fwdProto = req.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto = fwdProto || (req.secure ? "https" : "http");
  return `${proto}://${host}`;
}

@Controller()
export class PluginPackController {
  @Get(".well-known/myshell-plugin.json")
  wellKnown(@Req() req: Request) {
    return buildPluginManifests(resolvePublicOrigin(req)).portablePlugin;
  }

  @Get("v1/mcp/plugin-manifest")
  manifest(@Req() req: Request) {
    const origin = resolvePublicOrigin(req);
    return {
      ...buildPluginManifests(origin),
      clients: buildClientSetupConfigs(origin),
    };
  }

  @Get("v1/mcp/plugin-pack.zip")
  downloadZip(@Req() req: Request, @Res() res: Response) {
    const origin = resolvePublicOrigin(req);
    const zip = buildPluginZipBuffer(origin);
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", 'attachment; filename="myshell-mcp-plugin.zip"');
    res.setHeader("Content-Length", String(zip.length));
    res.status(200).send(zip);
  }
}
