import { lookup as resolveDns } from "node:dns/promises";
import * as http from "node:http";
import * as https from "node:https";
import { isIP } from "node:net";

type ResolvedAddress = { address: string; family: number };

function isBlockedIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  const [a = -1, b = -1, c = -1] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && ((b === 0 && (c === 0 || c === 2)) || b === 168 || (b === 88 && c === 99) || (b === 175 && c === 48))) return true;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  return false;
}

function ipv6ToBigInt(address: string): bigint | undefined {
  if (address.includes("%")) return undefined;
  let source = address.toLowerCase();
  if (source.includes(".")) {
    const separator = source.lastIndexOf(":");
    const ipv4 = source.slice(separator + 1);
    if (separator < 0 || isIP(ipv4) !== 4) return undefined;
    const octets = ipv4.split(".").map(Number);
    const high = (((octets[0] ?? 0) << 8) | (octets[1] ?? 0)).toString(16);
    const low = (((octets[2] ?? 0) << 8) | (octets[3] ?? 0)).toString(16);
    source = source.slice(0, separator + 1) + high + ":" + low;
  }
  const halves = source.split("::");
  if (halves.length > 2) return undefined;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return undefined;
  const groups = [...left, ...Array(missing).fill("0"), ...right];
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return undefined;
  return groups.reduce((value, group) => (value << 16n) | BigInt("0x" + group), 0n);
}

/** Allows only globally routable unicast addresses; malformed and special-use ranges fail closed. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !isBlockedIpv4(address);
  if (family !== 6) return false;
  const value = ipv6ToBigInt(address);
  if (value === undefined || (value >> 125n) !== 1n) return false;
  const first16 = Number((value >> 112n) & 0xffffn);
  const second16 = Number((value >> 96n) & 0xffffn);
  if (first16 === 0x2002) return false;
  if (first16 === 0x2001 && (second16 <= 0x01ff || second16 === 0x0db8)) return false;
  // RFC 9637 reserves 3fff::/20 for documentation, not public destinations.
  if ((value >> 108n) === 0x3fff0n) return false;
  return true;
}

/** Rejects the entire DNS answer set if any address is not globally routable. */
export function validateResolvedAddresses(addresses: readonly ResolvedAddress[]): boolean {
  return addresses.length > 0 && addresses.every((item) => isPublicAddress(item.address));
}

const DIRECT_HTTP_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
const BLOCKED_REQUEST_HEADERS = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "te", "trailer", "transfer-encoding", "upgrade", "host", "content-length",
  "cookie", "cookie2", "expect",
]);
const MAX_DIRECT_REQUEST_BODY_BYTES = 256 * 1024;

/** Validates the narrow request surface supported by the cloud-side service proxy. */
export function validateDirectRequestInput(input: Pick<DirectServiceRequest, "method" | "headers" | "body">): string | null {
  const method = input.method.toUpperCase();
  if (!DIRECT_HTTP_METHODS.has(method)) return "unsupported-upstream-method";
  if (input.body !== undefined && Buffer.byteLength(input.body, "utf8") > MAX_DIRECT_REQUEST_BODY_BYTES) {
    return "upstream-request-body-too-large";
  }
  if ((method === "GET" || method === "HEAD") && input.body !== undefined) {
    return "upstream-method-body-not-allowed";
  }
  for (const [rawName, value] of Object.entries(input.headers)) {
    const name = rawName.toLowerCase();
    if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(rawName) || BLOCKED_REQUEST_HEADERS.has(name)) {
      return "unsafe-upstream-request-header";
    }
    if (/\r|\n|\u0000/.test(value)) return "unsafe-upstream-request-header";
    if (
      name !== "authorization" &&
      name !== "content-type" &&
      name !== "accept" &&
      (!name.startsWith("x-") ||
        name.startsWith("x-forwarded-") ||
        name === "x-real-ip" ||
        name === "x-http-method-override" ||
        name === "x-method-override")
    ) {
      return "unsupported-upstream-request-header";
    }
  }
  return null;
}

export interface DirectServiceRequest {
  method: string;
  headers: Record<string, string>;
  body?: string | undefined;
  signal: AbortSignal;
  maxResponseBytes?: number;
}

/**
 * Resolves all A/AAAA records, rejects mixed/private answers, then pins the
 * HTTP socket lookup callback to one validated address. No second DNS lookup
 * can substitute a private destination between validation and connection.
 */
export async function fetchDirectService(
  rawUrl: string,
  input: DirectServiceRequest,
): Promise<{ response: Response; truncated: boolean }> {
  const url = new URL(rawUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("unsupported-url-scheme");
  const validationError = validateDirectRequestInput(input);
  if (validationError) throw new Error(validationError);
  input.signal.throwIfAborted();
  const addresses = await new Promise<ResolvedAddress[]>((resolve, reject) => {
    const onAbort = () => reject(input.signal.reason ?? new Error("request-aborted"));
    input.signal.addEventListener("abort", onAbort, { once: true });
    resolveDns(url.hostname, { all: true, verbatim: true })
      .then(resolve, () => reject(new Error("upstream-dns-resolution-failed")))
      .finally(() => input.signal.removeEventListener("abort", onAbort));
  });
  if (!validateResolvedAddresses(addresses)) throw new Error("private-host-requires-device-tunnel");
  const pinned = addresses[0];
  if (!pinned) throw new Error("upstream-dns-resolution-failed");
  const expectedHostname = url.hostname.toLowerCase();

  const pinnedLookup = ((
    hostname: string,
    options: { all?: boolean },
    callback: (
      error: NodeJS.ErrnoException | null,
      address: string | Array<{ address: string; family: number }>,
      family?: number,
    ) => void,
  ) => {
    if (hostname.toLowerCase() !== expectedHostname) {
      callback(Object.assign(new Error("dns-hostname-mismatch"), { code: "EACCES" }), "", 0);
      return;
    }
    if (options.all) callback(null, [pinned]);
    else callback(null, pinned.address, pinned.family);
  }) as NonNullable<http.RequestOptions["lookup"]>;

  const maxBytes = input.maxResponseBytes ?? 64 * 1024;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new RangeError("invalid-response-size-limit");
  const headers: Record<string, string> = {
    ...input.headers,
    host: url.host,
    "user-agent": "MyShell-Proxy/1.0",
    "accept-encoding": "identity",
  };
  const requestOptions: http.RequestOptions = {
    method: input.method,
    headers,
    lookup: pinnedLookup,
    agent: false,
    signal: input.signal,
  };
  const request = url.protocol === "https:"
    ? https.request(url, { ...requestOptions, ...(isIP(url.hostname) === 0 ? { servername: url.hostname } : {}) })
    : http.request(url, requestOptions);

  return await new Promise((resolve, reject) => {
    let settled = false;
    request.on("response", (incoming) => {
      const statusCode = incoming.statusCode;
      if (!statusCode || statusCode < 200 || statusCode > 599) {
        incoming.destroy();
        reject(new Error("invalid-upstream-status"));
        return;
      }
      if (incoming.headers.location && [301, 302, 303, 307, 308].includes(statusCode)) {
        incoming.destroy();
        reject(new Error("upstream-redirect-blocked"));
        return;
      }
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let truncated = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        const responseHeaders = new Headers();
        for (const [name, value] of Object.entries(incoming.headers)) {
          if (value === undefined) continue;
          if (Array.isArray(value)) for (const item of value) responseHeaders.append(name, item);
          else responseHeaders.set(name, value);
        }
        const noBody = input.method.toUpperCase() === "HEAD" || [204, 205, 304].includes(statusCode);
        const body = noBody ? null : Buffer.concat(chunks);
        resolve({
          response: new Response(body, {
            status: statusCode,
            statusText: incoming.statusMessage ?? "",
            headers: responseHeaders,
          }),
          truncated,
        });
      };
      incoming.on("data", (chunk: Buffer) => {
        const remaining = maxBytes - totalBytes;
        if (remaining > 0) {
          const accepted = chunk.subarray(0, remaining);
          chunks.push(accepted);
          totalBytes += accepted.byteLength;
        }
        if (chunk.byteLength > remaining) {
          truncated = true;
          incoming.destroy();
          finish();
        }
      });
      incoming.on("end", finish);
      incoming.on("close", () => { if (truncated) finish(); });
      incoming.on("aborted", () => { if (!settled) reject(new Error("upstream-response-aborted")); });
      incoming.on("error", () => { if (!settled && !truncated) reject(new Error("upstream-response-read-failed")); });
    });
    request.on("error", () => { if (!settled) reject(new Error(input.signal.aborted ? "upstream-request-aborted" : "upstream-request-failed")); });
    request.end(input.body);
  });
}


export interface DirectServiceStreamRequest extends Omit<DirectServiceRequest, "maxResponseBytes"> {
  onChunk: (chunk: Buffer) => void;
  onError?: (error: Error) => void;
}

/** Opens a bounded-lifetime streaming response while preserving DNS pinning and redirect/SSRF protections. */
export async function openDirectServiceStream(
  rawUrl: string,
  input: DirectServiceStreamRequest,
): Promise<{ status: number; headers: Headers; close: () => void }> {
  const url = new URL(rawUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("unsupported-url-scheme");
  const validationError = validateDirectRequestInput(input);
  if (validationError) throw new Error(validationError);
  input.signal.throwIfAborted();
  const addresses = await new Promise<ResolvedAddress[]>((resolve, reject) => {
    const onAbort = () => reject(input.signal.reason ?? new Error("request-aborted"));
    input.signal.addEventListener("abort", onAbort, { once: true });
    resolveDns(url.hostname, { all: true, verbatim: true })
      .then(resolve, () => reject(new Error("upstream-dns-resolution-failed")))
      .finally(() => input.signal.removeEventListener("abort", onAbort));
  });
  if (!validateResolvedAddresses(addresses)) throw new Error("private-host-requires-device-tunnel");
  const pinned = addresses[0];
  if (!pinned) throw new Error("upstream-dns-resolution-failed");
  const expectedHostname = url.hostname.toLowerCase();
  const pinnedLookup = ((hostname: string, options: { all?: boolean }, callback: (
    error: NodeJS.ErrnoException | null,
    address: string | Array<{ address: string; family: number }>,
    family?: number,
  ) => void) => {
    if (hostname.toLowerCase() !== expectedHostname) {
      callback(Object.assign(new Error("dns-hostname-mismatch"), { code: "EACCES" }), "", 0);
      return;
    }
    if (options.all) callback(null, [pinned]);
    else callback(null, pinned.address, pinned.family);
  }) as NonNullable<http.RequestOptions["lookup"]>;
  const headers: Record<string, string> = {
    ...input.headers, host: url.host, "user-agent": "MyShell-Proxy/1.0", "accept-encoding": "identity",
  };
  const requestOptions: http.RequestOptions = {
    method: input.method, headers, lookup: pinnedLookup, agent: false, signal: input.signal,
  };
  const request = url.protocol === "https:"
    ? https.request(url, { ...requestOptions, ...(isIP(url.hostname) === 0 ? { servername: url.hostname } : {}) })
    : http.request(url, requestOptions);
  return await new Promise((resolve, reject) => {
    let headersResolved = false;
    let incoming: http.IncomingMessage | undefined;
    const fail = (error: Error) => {
      if (!headersResolved) reject(error);
      else input.onError?.(error);
    };
    const close = () => { incoming?.destroy(); request.destroy(); };
    request.on("response", (response) => {
      incoming = response;
      const status = response.statusCode;
      if (!status || status < 200 || status > 599) {
        close(); fail(new Error("invalid-upstream-status")); return;
      }
      if (response.headers.location && [301, 302, 303, 307, 308].includes(status)) {
        close(); fail(new Error("upstream-redirect-blocked")); return;
      }
      const responseHeaders = new Headers();
      for (const [name, value] of Object.entries(response.headers)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) for (const item of value) responseHeaders.append(name, item);
        else responseHeaders.set(name, value);
      }
      headersResolved = true;
      resolve({ status, headers: responseHeaders, close });
      response.on("data", (chunk: Buffer) => input.onChunk(chunk));
      response.on("aborted", () => fail(new Error("upstream-response-aborted")));
      response.on("error", () => fail(new Error("upstream-response-read-failed")));
      response.on("end", () => fail(new Error("upstream-stream-ended")));
    });
    request.on("error", () => fail(new Error(input.signal.aborted ? "upstream-request-aborted" : "upstream-request-failed")));
    request.end(input.body);
  });
}
