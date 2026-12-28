const SECRET_PATTERNS: RegExp[] = [
  /(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi,
  /\b(sk-[A-Za-z0-9_\-]{12,}|AIza[0-9A-Za-z\-_]{20,}|ghp_[A-Za-z0-9]{20,}|msh_tok_[A-Za-z0-9_\-]{12,})\b/g,
  /((?:PASSWORD|SECRET|TOKEN|API_KEY|DATABASE_URL|REDIS_URL)\s*[=:]\s*)([^\s'"]+)/gi,
];

const VAULT_PLACEHOLDER_RE = /\{\{vault:(\/?[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127})\}\}/g;

export interface RedactionResult {
  text: string;
  redactedCount: number;
  truncated: boolean;
}

/** Extracts normalized `vault:/...` reference paths from `{{vault:...}}` placeholders. */
export function extractVaultPlaceholderRefs(input: string): string[] {
  if (!input || !input.includes("{{vault:")) return [];
  const refs = new Set<string>();
  VAULT_PLACEHOLDER_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = VAULT_PLACEHOLDER_RE.exec(input)) !== null) {
    const rawRef = match[1]?.trim();
    if (!rawRef || rawRef.includes("..")) continue;
    const normalized = rawRef.startsWith("/") ? `vault:${rawRef}` : `vault:/${rawRef}`;
    refs.add(normalized);
  }
  return [...refs];
}

/** Redacts secret patterns and caps output length before returning tool responses. */
export function redactSensitiveOutput(input: string, maxChars = 16_384): RedactionResult {
  let redactedCount = 0;
  let output = input;

  for (const pattern of SECRET_PATTERNS) {
    output = output.replace(pattern, (...args) => {
      redactedCount += 1;
      if (args.length >= 3 && typeof args[1] === "string" && (args[0] as string).includes("=")) {
        return `${args[1]}[REDACTED]`;
      }
      if (typeof args[1] === "string" && /^bearer\s+/i.test(args[1])) {
        return `${args[1]}[REDACTED]`;
      }
      return "[REDACTED]";
    });
  }

  let truncated = false;
  if (output.length > maxChars) {
    output = `${output.slice(0, maxChars)}\n...[truncated ${output.length - maxChars} chars]`;
    truncated = true;
  }

  return { text: output, redactedCount, truncated };
}

/** Scrubs known runtime-injected secret literals (and encoded variants) plus regex patterns. */
export function redactDynamicValues(
  input: string,
  secrets: readonly string[],
  maxChars = 16_384,
): RedactionResult {
  if (!input) {
    return { text: input, redactedCount: 0, truncated: false };
  }

  const candidates = new Set<string>();
  for (const raw of secrets) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (trimmed.length < 3) continue;
    candidates.add(raw);
    candidates.add(trimmed);
    if (trimmed.length >= 4) {
      try {
        const urlEncoded = encodeURIComponent(trimmed);
        if (urlEncoded !== trimmed && urlEncoded.length >= 4) candidates.add(urlEncoded);
      } catch {
        // Ignore encoding errors
      }
      const b64 = Buffer.from(trimmed, "utf8").toString("base64");
      if (b64.length >= 6) candidates.add(b64);
    }
  }

  let output = input;
  let dynamicRedactions = 0;
  const sorted = [...candidates].sort((a, b) => b.length - a.length);
  for (const needle of sorted) {
    if (!needle || !output.includes(needle)) continue;
    const parts = output.split(needle);
    dynamicRedactions += parts.length - 1;
    output = parts.join("[REDACTED_SECRET]");
  }

  const base = redactSensitiveOutput(output, maxChars);
  return {
    text: base.text,
    redactedCount: dynamicRedactions + base.redactedCount,
    truncated: base.truncated,
  };
}

