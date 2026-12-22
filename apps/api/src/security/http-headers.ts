export interface ResponseSecurityOptions {
  production: boolean;
  secure: boolean;
}

/**
 * Baseline browser response protections shared by the web app, admin UI,
 * OAuth callbacks, webhooks, and API routes.
 */
export function getResponseSecurityHeaders(
  options: ResponseSecurityOptions,
): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  };

  // Only advertise HTTPS to browsers when TLS is active at the trusted proxy.
  if (options.production && options.secure) {
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
  }

  return headers;
}
