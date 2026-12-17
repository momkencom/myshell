import { ForbiddenException } from "@nestjs/common";
import type { Request } from "express";

export function assertSameOrigin(req: Request): void {
  const origin = req.get("origin");
  if (origin) {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new ForbiddenException("invalid-origin");
    }
    const rawHost = req.get("x-forwarded-host") || req.get("host");
    const host = rawHost?.split(",")[0]?.trim();
    const expected = `${req.protocol}://${host}`;
    if (parsed.origin !== expected) {
      throw new ForbiddenException("cross-origin-request");
    }
    return;
  }

  if (req.get("sec-fetch-site") === "cross-site") {
    throw new ForbiddenException("cross-origin-request");
  }
}
