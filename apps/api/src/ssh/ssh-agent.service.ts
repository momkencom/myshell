import dns from "node:dns/promises";
import net from "node:net";

const HOST_REGEX = /^[A-Za-z0-9._:-]{1,253}$/;
const USERNAME_REGEX = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
const DEVICE_ID_LINE_REGEX = /Assigned Device ID:\s*(dev-[A-Za-z0-9_-]+)/i;
const MAX_OUTPUT_CHARS = 8000;

export class SshValidationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function quotePosixArg(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function isBlockedMetadataOrInvalidIp(ip: string): boolean {
  const cleaned = ip.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (net.isIPv4(cleaned)) {
    const parts = cleaned.split(".").map((n) => Number.parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    // Block unspecified 0.0.0.0/8 and cloud metadata / link-local 169.254.0.0/16
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }
  if (net.isIPv6(cleaned)) {
    if (cleaned === "::") return true;
    // Block IPv6 link-local fe80::/10 and IPv4-mapped metadata addresses
    if (cleaned.startsWith("fe80:") || cleaned.startsWith("::ffff:169.254.")) return true;
    return false;
  }
  return false;
}

export async function validateSshHost(rawHost: string): Promise<string> {
  const host = rawHost.trim().replace(/^\[|\]$/g, "");
  if (!host || !HOST_REGEX.test(host) || /[\r\n\0]/.test(host)) {
    throw new SshValidationError("invalid-ssh-host", "Enter a valid hostname or IP address.");
  }
  if (net.isIP(host)) {
    if (isBlockedMetadataOrInvalidIp(host)) {
      throw new SshValidationError("blocked-ssh-host", "This IP address range is blocked for SSH connections.");
    }
    return host;
  }
  try {
    const resolved = await dns.lookup(host, { all: true });
    for (const entry of resolved) {
      if (isBlockedMetadataOrInvalidIp(entry.address)) {
        throw new SshValidationError("blocked-ssh-host", "Resolved host IP is in a blocked range.");
      }
    }
  } catch (err) {
    if (err instanceof SshValidationError) throw err;
    // Ignore transient DNS failure here so saving an offline host or custom SSH host still works;
    // live connection attempt will surface the exact network error.
  }
  return host;
}

export function validateSshPort(rawPort: unknown): number {
  if (rawPort === undefined || rawPort === null || rawPort === "") return 22;
  const port = typeof rawPort === "number" ? rawPort : Number.parseInt(String(rawPort), 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new SshValidationError("invalid-ssh-port", "SSH port must be between 1 and 65535.");
  }
  return port;
}

export function validateSshUsername(rawUsername: string): string {
  const username = rawUsername.trim();
  if (!username || !USERNAME_REGEX.test(username)) {
    throw new SshValidationError("invalid-ssh-username", "Enter a valid SSH username.");
  }
  return username;
}

export function validateServerOriginUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SshValidationError("invalid-server-url", "Control plane server URL is invalid.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new SshValidationError("invalid-server-url", "Server URL must start with http:// or https://.");
  }
  if (/[\r\n\0'"]/.test(trimmed)) {
    throw new SshValidationError("invalid-server-url", "Server URL contains invalid characters.");
  }
  return trimmed;
}

