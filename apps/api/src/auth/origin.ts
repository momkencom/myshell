import { ForbiddenException } from "@nestjs/common";
import type { Request } from "express";

export function assertSameOrigin(req: Request): void {
  const origin = req.get("origin");
  if (origin) {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new ForbiddenException({ error: "invalid-origin" });
    }
    const expected = `${req.protocol}://${req.get("host")}`;
    if (parsed.origin !== expected) {
      throw new ForbiddenException({ error: "cross-origin-request" });
    }
    return;
  }

  if (req.get("sec-fetch-site") === "cross-site") {
    throw new ForbiddenException({ error: "cross-origin-request" });
  }
}
