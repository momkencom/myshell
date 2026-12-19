import { lookup, resolve } from "node:dns/promises";
import { isIP } from "node:net";
import * as tls from "node:tls";
import type { ToolkitToolDefinition, ToolkitToolResult } from "./security.js";

const ALLOWED_DNS_TYPES = new Set(["A", "AAAA", "MX", "TXT", "CNAME", "NS"]);

export const NETWORK_TOOL_DEFINITIONS: ToolkitToolDefinition[] = [
  {
    name: "net_dns_lookup",
    description:
      "Resolve DNS records (A, AAAA, MX, TXT, CNAME, NS) for a public domain name. Rejects internal/private hostnames.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["hostname"],
      properties: {
        hostname: { type: "string", minLength: 1, maxLength: 253 },
        recordType: {
          type: "string",
          enum: ["A", "AAAA", "MX", "TXT", "CNAME", "NS"],
          description: "Defaults to A",
        },
      },
    },
  },
  {
    name: "net_tls_inspect",
    description:
      "Inspect the TLS certificate, issuer, SANs, protocol version, and days remaining for a public HTTPS hostname.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["hostname"],
      properties: {
        hostname: { type: "string", minLength: 1, maxLength: 253 },
        port: { type: "integer", minimum: 1, maximum: 65535, description: "Defaults to 443" },
      },
    },
  },
];

function checkAllowedKeys(args: Record<string, unknown>, allowed: string[]): string | null {
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) return `Unexpected argument '${key}'`;
  }
  return null;
}

export function isPublicIpv4Address(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a = -1, b = -1, c = -1] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) return false;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

export function validatePublicHostname(raw: string): { ok: true; hostname: string } | { ok: false; error: string } {
  const host = raw.trim().toLowerCase().replace(/\.$/, "");
  if (!host || host.length > 253) return { ok: false, error: "Invalid hostname" };
  if (isIP(host) !== 0) return { ok: false, error: "Direct IP literals are not allowed; supply a public domain name" };
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost") ||
    host === "metadata.google.internal"
  ) {
    return { ok: false, error: "Internal or local hostnames are blocked" };
  }
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) {
    return { ok: false, error: "Hostname must be a valid public DNS name" };
  }
  return { ok: true, hostname: host };
}

export async function executeNetworkTool(
  name: string,
  args: Record<string, unknown>,
): Promise<ToolkitToolResult | null> {
  if (name === "net_dns_lookup") {
    const err = checkAllowedKeys(args, ["hostname", "recordType"]);
    if (err || typeof args["hostname"] !== "string") {
      return { ok: false, isError: true, text: err ?? "Invalid 'hostname' argument for net_dns_lookup" };
    }
    const hostCheck = validatePublicHostname(args["hostname"]);
    if (!hostCheck.ok) return { ok: false, isError: true, text: hostCheck.error };
    const recordType =
      typeof args["recordType"] === "string" ? args["recordType"].toUpperCase() : "A";
    if (!ALLOWED_DNS_TYPES.has(recordType)) {
      return { ok: false, isError: true, text: `Unsupported DNS record type '${recordType}'` };
    }
    try {
      const records = await resolve(hostCheck.hostname, recordType);
      return {
        ok: true,
        text: JSON.stringify(
          { hostname: hostCheck.hostname, recordType, records },
          null,
          2,
        ),
      };
    } catch (error) {
      return {
        ok: false,
        isError: true,
        text: `DNS lookup failed for ${hostCheck.hostname} (${recordType}): ${error instanceof Error ? error.message : "unknown error"}`,
      };
    }
  }

  if (name === "net_tls_inspect") {
    const err = checkAllowedKeys(args, ["hostname", "port"]);
    if (err || typeof args["hostname"] !== "string") {
      return { ok: false, isError: true, text: err ?? "Invalid 'hostname' argument for net_tls_inspect" };
    }
    const hostCheck = validatePublicHostname(args["hostname"]);
    if (!hostCheck.ok) return { ok: false, isError: true, text: hostCheck.error };
    const port = typeof args["port"] === "number" ? Math.min(65535, Math.max(1, Math.trunc(args["port"]))) : 443;

    // Resolve and pin a single verified public IPv4 address to prevent SSRF/rebinding
    let pinnedIp: string;
    try {
      const resolved = await lookup(hostCheck.hostname, { all: true, verbatim: true });
      const ipv4s = resolved.filter((r) => r.family === 4);
      if (ipv4s.length === 0 || !ipv4s.every((r) => isPublicIpv4Address(r.address))) {
        return {
          ok: false,
          isError: true,
          text: `Refusing TLS inspection: '${hostCheck.hostname}' does not resolve strictly to public IPv4 addresses`,
        };
      }
      pinnedIp = ipv4s[0]!.address;
    } catch (error) {
      return {
        ok: false,
        isError: true,
        text: `DNS resolution failed: ${error instanceof Error ? error.message : "unknown error"}`,
      };
    }

    try {
      const certInfo = await new Promise<Record<string, unknown>>((resolveTls, rejectTls) => {
        const socket = tls.connect({
          host: pinnedIp,
          port,
          servername: hostCheck.hostname,
          rejectUnauthorized: false,
          timeout: 6000,
        });
        const finishError = (e: Error) => {
          socket.destroy();
          rejectTls(e);
        };
        socket.once("timeout", () => finishError(new Error("TLS connection timed out")));
        socket.once("error", finishError);
        socket.once("secureConnect", () => {
          try {
            const cert = socket.getPeerCertificate(false);
            const authorized = socket.authorized;
            const authorizationError = socket.authorizationError || null;
            const protocol = socket.getProtocol();
            const validTo = cert.valid_to ? new Date(cert.valid_to) : null;
            const daysRemaining =
              validTo && !Number.isNaN(validTo.getTime())
                ? Math.floor((validTo.getTime() - Date.now()) / (24 * 60 * 60 * 1000))
                : null;
            const sanList = cert.subjectaltname
              ? cert.subjectaltname
                  .split(",")
                  .map((s) => s.trim())
                  .slice(0, 20)
              : [];
            socket.end();
            resolveTls({
              hostname: hostCheck.hostname,
              port,
              protocol,
              authorized,
              authorizationError,
              subject: cert.subject ?? {},
              issuer: cert.issuer ?? {},
              validFrom: cert.valid_from ?? null,
              validTo: cert.valid_to ?? null,
              daysRemaining,
              subjectAltNames: sanList,
              fingerprint256: cert.fingerprint256 ?? null,
            });
          } catch (e) {
            finishError(e instanceof Error ? e : new Error("TLS inspection failed"));
          }
        });
      });

      return { ok: true, text: JSON.stringify(certInfo, null, 2) };
    } catch (error) {
      return {
        ok: false,
        isError: true,
        text: `TLS inspection failed: ${error instanceof Error ? error.message : "unknown error"}`,
      };
    }
  }

  return null;
}
