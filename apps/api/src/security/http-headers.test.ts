import { describe, expect, it } from "vitest";
import { getResponseSecurityHeaders } from "./http-headers.js";

describe("response security headers", () => {
  it("returns baseline browser protections in development without HSTS", () => {
    expect(getResponseSecurityHeaders({ production: false, secure: false })).toEqual({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    });
  });

  it("enables HSTS only for production HTTPS requests", () => {
    expect(getResponseSecurityHeaders({ production: true, secure: true })[
      "Strict-Transport-Security"
    ]).toBe("max-age=31536000; includeSubDomains");
  });

  it("does not enable HSTS for production requests that are not HTTPS", () => {
    expect(getResponseSecurityHeaders({ production: true, secure: false })[
      "Strict-Transport-Security"
    ]).toBeUndefined();
  });
});
