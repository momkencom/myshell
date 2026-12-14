import { describe, expect, it } from "vitest";
import type { Request } from "express";
import { ForbiddenException } from "@nestjs/common";
import { assertSameOrigin } from "./origin.js";

function request(headers: Record<string, string>, protocol = "https"): Request {
  return {
    protocol,
    get: (name: string) => headers[name.toLowerCase()],
  } as unknown as Request;
}

describe("same-origin protection", () => {
  it("allows an exact HTTPS origin", () => {
    expect(() => assertSameOrigin(request({
      origin: "https://shell.dev.momken.com",
      host: "shell.dev.momken.com",
    }))).not.toThrow();
  });

  it("rejects cross-origin and malformed Origin headers", () => {
    expect(() => assertSameOrigin(request({
      origin: "https://attacker.example",
      host: "shell.dev.momken.com",
    }))).toThrow(ForbiddenException);

    expect(() => assertSameOrigin(request({
      origin: "null",
      host: "shell.dev.momken.com",
    }))).toThrow(ForbiddenException);
  });

  it("rejects cross-site fetches when Origin is omitted", () => {
    expect(() => assertSameOrigin(request({
      "sec-fetch-site": "cross-site",
      host: "shell.dev.momken.com",
    }))).toThrow("cross-origin-request");
  });
});
