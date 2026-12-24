const SECRET_PATTERNS: RegExp[] = [
  /(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi,
  /\b(sk-[A-Za-z0-9_\-]{12,}|AIza[0-9A-Za-z\-_]{20,}|ghp_[A-Za-z0-9]{20,}|msh_tok_[A-Za-z0-9_\-]{12,})\b/g,
  /((?:PASSWORD|SECRET|TOKEN|API_KEY|DATABASE_URL|REDIS_URL)\s*[=:]\s*)([^\s'"]+)/gi,
];

export interface RedactionResult {
  text: string;
  redactedCount: number;
  truncated: boolean;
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
