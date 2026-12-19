import { isIP } from "node:net";
import { redactSensitiveOutput } from "@myshell/security";
import type { ToolkitToolDefinition, ToolkitToolResult } from "./security.js";

const MAX_DATA_BYTES = 128 * 1024;
const MAX_DIFF_LINES = 600;

export const DATA_TOOL_DEFINITIONS: ToolkitToolDefinition[] = [
  {
    name: "data_json_query",
    description:
      "Validate, pretty-print, summarize top-level keys, or query a nested dot/bracket path (e.g. items[0].name) inside a JSON string.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["json"],
      properties: {
        json: { type: "string", maxLength: MAX_DATA_BYTES },
        path: { type: "string", maxLength: 256, description: "Optional dot/index path such as data.items[0].id" },
        pretty: { type: "boolean", description: "Format output with 2-space indentation (defaults to true)" },
      },
    },
  },
  {
    name: "data_text_diff",
    description: "Produce a unified line-by-line diff between two text snippets with added and removed counts.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["before", "after"],
      properties: {
        before: { type: "string", maxLength: MAX_DATA_BYTES },
        after: { type: "string", maxLength: MAX_DATA_BYTES },
        labelBefore: { type: "string", maxLength: 80 },
        labelAfter: { type: "string", maxLength: 80 },
      },
    },
  },
  {
    name: "data_regex_test",
    description:
      "Safely test a regular expression against sample text (with length caps and nested-quantifier guard) and list match indices and capture groups.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["pattern", "text"],
      properties: {
        pattern: { type: "string", minLength: 1, maxLength: 256 },
        flags: { type: "string", maxLength: 8, description: "Allowed flags: g, i, m, s, u" },
        text: { type: "string", maxLength: 32_768 },
        maxMatches: { type: "integer", minimum: 1, maximum: 100 },
      },
    },
  },
  {
    name: "data_url_parse",
    description:
      "Parse a URL into components (protocol, host, port, pathname, query params, hash) and classify whether its host is public or private/loopback/metadata.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["url"],
      properties: {
        url: { type: "string", maxLength: 4096 },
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

function resolveJsonPath(root: unknown, rawPath: string): { found: boolean; value: unknown } {
  const segments: Array<string | number> = [];
  const tokenRegex = /[^.[\]]+|\[(\d+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(rawPath)) !== null) {
    if (match[1] !== undefined) segments.push(Number(match[1]));
    else segments.push(match[0]);
  }
  let current: unknown = root;
  for (const seg of segments) {
    if (typeof seg === "number") {
      if (!Array.isArray(current) || seg < 0 || seg >= current.length) {
        return { found: false, value: undefined };
      }
      current = current[seg];
    } else {
      if (
        seg === "__proto__" ||
        seg === "constructor" ||
        seg === "prototype" ||
        typeof current !== "object" ||
        current === null ||
        Array.isArray(current) ||
        !Object.prototype.hasOwnProperty.call(current, seg)
      ) {
        return { found: false, value: undefined };
      }
      current = (current as Record<string, unknown>)[seg];
    }
  }
  return { found: true, value: current };
}

function isNestedQuantifierRisky(pattern: string): boolean {
  // Reject classic catastrophic-backtracking patterns like (a+)+, (a*)*, (a|aa)+
  return /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)[+*?{]/.test(pattern);
}

function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a = -1, b = -1] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function computeLineDiff(before: string, after: string): {
  added: number;
  removed: number;
  lines: string[];
  truncated: boolean;
} {
  const aLines = before.split("\n");
  const bLines = after.split("\n");
  const truncated = aLines.length > MAX_DIFF_LINES || bLines.length > MAX_DIFF_LINES;
  const a = aLines.slice(0, MAX_DIFF_LINES);
  const b = bLines.slice(0, MAX_DIFF_LINES);

  // LCS matrix with bounded size
  const m = a.length;
  const n = b.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = n - 1; j >= 0; j--) {
      row[j] = a[i] === b[j] ? nextRow[j + 1]! + 1 : Math.max(nextRow[j]!, row[j + 1]!);
    }
  }

  const out: string[] = [];
  let i = 0;
  let j = 0;
  let added = 0;
  let removed = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push(`  ${a[i]}`);
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      out.push(`- ${a[i]}`);
      removed += 1;
      i += 1;
    } else {
      out.push(`+ ${b[j]}`);
      added += 1;
      j += 1;
    }
  }
  while (i < m) {
    out.push(`- ${a[i]}`);
    removed += 1;
    i += 1;
  }
  while (j < n) {
    out.push(`+ ${b[j]}`);
    added += 1;
    j += 1;
  }
  return { added, removed, lines: out, truncated };
}

export function executeDataTool(name: string, args: Record<string, unknown>): ToolkitToolResult | null {
  if (name === "data_json_query") {
    const err = checkAllowedKeys(args, ["json", "path", "pretty"]);
    if (err || typeof args["json"] !== "string" || args["json"].length > MAX_DATA_BYTES) {
      return { ok: false, isError: true, text: err ?? "Invalid 'json' argument for data_json_query" };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(args["json"]);
    } catch (error) {
      return {
        ok: false,
        isError: true,
        text: `Invalid JSON: ${error instanceof Error ? error.message : "parse error"}`,
      };
    }
    const pretty = args["pretty"] !== false;
    const rawPath = typeof args["path"] === "string" ? args["path"].trim() : "";
    if (rawPath) {
      const queried = resolveJsonPath(parsed, rawPath);
      const output = JSON.stringify(
        {
          valid: true,
          path: rawPath,
          found: queried.found,
          valueType: queried.found
            ? Array.isArray(queried.value)
              ? "array"
              : queried.value === null
                ? "null"
                : typeof queried.value
            : "undefined",
          value: queried.found ? queried.value : null,
        },
        null,
        pretty ? 2 : 0,
      );
      const redacted = redactSensitiveOutput(output);
      return { ok: true, redactedCount: redacted.redactedCount, text: redacted.text };
    }
    const summary = Array.isArray(parsed)
      ? { valid: true, rootType: "array", length: parsed.length, formatted: parsed }
      : typeof parsed === "object" && parsed !== null
        ? {
            valid: true,
            rootType: "object",
            keys: Object.keys(parsed),
            keyCount: Object.keys(parsed).length,
            formatted: parsed,
          }
        : { valid: true, rootType: typeof parsed, formatted: parsed };
    const redacted = redactSensitiveOutput(JSON.stringify(summary, null, pretty ? 2 : 0));
    return { ok: true, redactedCount: redacted.redactedCount, text: redacted.text };
  }

  if (name === "data_text_diff") {
    const err = checkAllowedKeys(args, ["before", "after", "labelBefore", "labelAfter"]);
    if (
      err ||
      typeof args["before"] !== "string" ||
      typeof args["after"] !== "string" ||
      args["before"].length > MAX_DATA_BYTES ||
      args["after"].length > MAX_DATA_BYTES
    ) {
      return { ok: false, isError: true, text: err ?? "Invalid arguments for data_text_diff" };
    }
    const labelBefore = typeof args["labelBefore"] === "string" ? args["labelBefore"].slice(0, 80) : "before";
    const labelAfter = typeof args["labelAfter"] === "string" ? args["labelAfter"].slice(0, 80) : "after";
    const diff = computeLineDiff(args["before"], args["after"]);
    const header = `--- ${labelBefore}\n+++ ${labelAfter}\nSummary: +${diff.added} / -${diff.removed}${diff.truncated ? ` (truncated to ${MAX_DIFF_LINES} lines)` : ""}`;
    const body = diff.lines.join("\n").slice(0, 64 * 1024);
    const redacted = redactSensitiveOutput(`${header}\n${body}`);
    return { ok: true, redactedCount: redacted.redactedCount, text: redacted.text };
  }

  if (name === "data_regex_test") {
    const err = checkAllowedKeys(args, ["pattern", "flags", "text", "maxMatches"]);
    if (
      err ||
      typeof args["pattern"] !== "string" ||
      args["pattern"].length === 0 ||
      args["pattern"].length > 256 ||
      typeof args["text"] !== "string" ||
      args["text"].length > 32_768
    ) {
      return { ok: false, isError: true, text: err ?? "Invalid arguments for data_regex_test" };
    }
    const pattern = args["pattern"];
    if (isNestedQuantifierRisky(pattern)) {
      return {
        ok: false,
        isError: true,
        text: "Rejected regex pattern containing potentially unsafe nested quantifiers",
      };
    }
    const rawFlags = typeof args["flags"] === "string" ? args["flags"] : "g";
    const uniqueFlags = [...new Set(rawFlags.split(""))].filter((ch) => "gimsu".includes(ch)).join("");
    const maxMatches =
      typeof args["maxMatches"] === "number" ? Math.min(100, Math.max(1, Math.trunc(args["maxMatches"]))) : 25;
    let regex: RegExp;
    try {
      regex = new RegExp(pattern, uniqueFlags);
    } catch (error) {
      return {
        ok: false,
        isError: true,
        text: `Invalid regular expression: ${error instanceof Error ? error.message : "syntax error"}`,
      };
    }
    const matches: Array<{ match: string; index: number; groups: Array<string | null> }> = [];
    if (uniqueFlags.includes("g")) {
      let m: RegExpExecArray | null;
      while ((m = regex.exec(args["text"])) !== null) {
        matches.push({
          match: m[0],
          index: m.index,
          groups: m.slice(1).map((g) => g ?? null),
        });
        if (m[0].length === 0) regex.lastIndex += 1;
        if (matches.length >= maxMatches) break;
      }
    } else {
      const m = regex.exec(args["text"]);
      if (m) {
        matches.push({
          match: m[0],
          index: m.index,
          groups: m.slice(1).map((g) => g ?? null),
        });
      }
    }
    const redacted = redactSensitiveOutput(
      JSON.stringify({ pattern, flags: uniqueFlags, matchCount: matches.length, matches }, null, 2),
    );
    return { ok: true, redactedCount: redacted.redactedCount, text: redacted.text };
  }

  if (name === "data_url_parse") {
    const err = checkAllowedKeys(args, ["url"]);
    if (err || typeof args["url"] !== "string" || args["url"].length > 4096) {
      return { ok: false, isError: true, text: err ?? "Invalid 'url' argument for data_url_parse" };
    }
    let parsed: URL;
    try {
      parsed = new URL(args["url"].trim());
    } catch {
      return { ok: false, isError: true, text: "Invalid URL format" };
    }
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const ipVersion = isIP(host);
    const isMetadata = host === "169.254.169.254" || host === "metadata.google.internal" || host.endsWith(".internal");
    const isLoopback = host === "localhost" || host === "::1" || host.startsWith("127.");
    const isPrivate =
      isMetadata || isLoopback || host.endsWith(".local") || (ipVersion === 4 && isPrivateIpv4(host));
    const queryParams: Record<string, string[]> = {};
    for (const [k, v] of parsed.searchParams.entries()) {
      const list = queryParams[k] ?? [];
      list.push(v);
      queryParams[k] = list;
    }
    const redacted = redactSensitiveOutput(
      JSON.stringify(
        {
          protocol: parsed.protocol,
          origin: parsed.origin,
          hostname: parsed.hostname,
          port: parsed.port || null,
          pathname: parsed.pathname,
          hash: parsed.hash || null,
          hasCredentials: Boolean(parsed.username || parsed.password),
          queryParams,
          hostClassification: isMetadata
            ? "cloud-metadata-blocked"
            : isLoopback
              ? "loopback"
              : isPrivate
                ? "private-or-local"
                : "public-candidate",
        },
        null,
        2,
      ),
    );
    return { ok: true, redactedCount: redacted.redactedCount, text: redacted.text };
  }

  return null;
}
