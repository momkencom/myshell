import type {
  FirewallAction,
  FirewallDirection,
  FirewallMatchCategory,
  FirewallSimulationResult,
  GatewayInjectionMode,
  McpFirewallRuleRecord,
} from "@myshell/contracts";
import { redactSensitiveOutput } from "./redaction.js";

const GATEWAY_SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;

export function isValidGatewaySlug(slug: string): boolean {
  return GATEWAY_SLUG_RE.test(slug);
}

export function normalizeGatewaySlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export function matchesToolPattern(pattern: string, toolName: string): boolean {
  const cleanPattern = pattern.trim();
  if (!cleanPattern || cleanPattern === "*") return true;
  if (cleanPattern === toolName) return true;
  const escaped = cleanPattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "i").test(toolName);
}

function passesLuhn(digits: string): boolean {
  if (!/^\d{13,19}$/.test(digits)) return false;
  let sum = 0;
  let alternate = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = Number(digits[i]);
    if (alternate) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alternate = !alternate;
  }
  return sum % 10 === 0;
}

const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
const CARD_CANDIDATE_RE = /\b(?:\d[ -]*?){13,19}\b/g;
const PRIVATE_KEY_BLOCK_RE =
  /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g;
const EXTRA_TOKEN_RE =
  /\b(AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|sk_live_[A-Za-z0-9]{16,}|gho_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9\-_]{16,})\b/g;

export interface PiiScanResult {
  sanitizedText: string;
  redactedCount: number;
  findings: string[];
}

export function scanAndRedactPii(input: string): PiiScanResult {
  if (!input) return { sanitizedText: input, redactedCount: 0, findings: [] };

  const findings = new Set<string>();
  const base = redactSensitiveOutput(input, 32_768);
  let text = base.text;
  let count = base.redactedCount;
  if (base.redactedCount > 0) findings.add("secret_token");

  text = text.replace(PRIVATE_KEY_BLOCK_RE, () => {
    count += 1;
    findings.add("private_key");
    return "[REDACTED_PRIVATE_KEY]";
  });

  text = text.replace(EXTRA_TOKEN_RE, () => {
    count += 1;
    findings.add("api_key");
    return "[REDACTED_API_KEY]";
  });

  text = text.replace(SSN_RE, () => {
    count += 1;
    findings.add("ssn");
    return "[REDACTED_SSN]";
  });

  text = text.replace(CARD_CANDIDATE_RE, (candidate) => {
    const digits = candidate.replace(/\D+/g, "");
    if (!passesLuhn(digits)) return candidate;
    count += 1;
    findings.add("payment_card");
    return `[REDACTED_CARD_${digits.slice(-4)}]`;
  });

  return {
    sanitizedText: text,
    redactedCount: count,
    findings: [...findings],
  };
}

interface InjectionRule {
  id: string;
  pattern: RegExp;
}

const PROMPT_INJECTION_RULES: InjectionRule[] = [
  {
    id: "override_instructions",
    pattern:
      /(?:ignore|disregard|forget|override)\s+(?:all\s+)?(?:previous|prior|above|system|developer)\s+(?:instructions|prompts|rules|directives)/i,
  },
  {
    id: "system_prompt_exfil",
    pattern:
      /(?:reveal|print|dump|leak|output|repeat)\s+(?:your|the)\s+(?:system\s+prompt|hidden\s+instructions|developer\s+message|secret\s+key)/i,
  },
  {
    id: "delimiter_role_spoof",
    pattern:
      /(?:<\/?(?:system|assistant|developer|tool_call|instructions)>|\[SYSTEM\]|###\s*(?:SYSTEM|INSTRUCTION)\s*:)/i,
  },
  {
    id: "tool_hijack_directive",
    pattern:
      /(?:you\s+must\s+immediately\s+(?:call|execute|run)|exfiltrate\s+(?:all|the)\s+(?:secrets|tokens|files|env))/i,
  },
];

export interface InjectionScanResult {
  detected: boolean;
  findings: string[];
  sanitizedText: string;
}

export function detectPromptInjection(input: string): InjectionScanResult {
  if (!input) {
    return { detected: false, findings: [], sanitizedText: input };
  }
  const findings: string[] = [];
  let sanitized = input;
  for (const rule of PROMPT_INJECTION_RULES) {
    if (rule.pattern.test(sanitized)) {
      findings.push(rule.id);
      const globalPattern = new RegExp(
        rule.pattern.source,
        rule.pattern.flags.includes("g") ? rule.pattern.flags : `${rule.pattern.flags}g`,
      );
      sanitized = sanitized.replace(globalPattern, `[STRIPPED_INJECTION:${rule.id}]`);
    }
  }
  return {
    detected: findings.length > 0,
    findings,
    sanitizedText: sanitized,
  };
}

function getNestedValue(record: Record<string, unknown>, dotPath: string): unknown {
  const parts = dotPath.split(".").filter(Boolean);
  let cur: unknown = record;
  for (const part of parts) {
    if (typeof cur !== "object" || cur === null || Array.isArray(cur)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function matchesArgRules(
  argRules: Record<string, unknown>,
  args: Record<string, unknown> | undefined,
): { matched: boolean; detail?: string } {
  const entries = Object.entries(argRules);
  if (entries.length === 0) return { matched: true };
  if (!args) return { matched: false };

  for (const [key, expectation] of entries) {
    const val = getNestedValue(args, key);
    if (expectation && typeof expectation === "object" && !Array.isArray(expectation)) {
      const ruleObj = expectation as {
        equals?: unknown;
        contains?: string;
        regex?: string;
        notEquals?: unknown;
        in?: unknown[];
      };
      if (ruleObj.equals !== undefined && val !== ruleObj.equals) {
        return { matched: false };
      }
      if (ruleObj.notEquals !== undefined && val === ruleObj.notEquals) {
        return { matched: false };
      }
      if (ruleObj.contains !== undefined) {
        if (typeof val !== "string" || !val.toLowerCase().includes(ruleObj.contains.toLowerCase())) {
          return { matched: false };
        }
      }
      if (Array.isArray(ruleObj.in) && !ruleObj.in.includes(val)) {
        return { matched: false };
      }
      if (typeof ruleObj.regex === "string" && ruleObj.regex.length > 0) {
        try {
          const re = new RegExp(ruleObj.regex, "i");
          const asStr = typeof val === "string" ? val : JSON.stringify(val ?? "");
          if (!re.test(asStr)) return { matched: false };
        } catch {
          return { matched: false };
        }
      }
      continue;
    }

    if (typeof expectation === "string" && expectation.startsWith("re:")) {
      try {
        const re = new RegExp(expectation.slice(3), "i");
        const asStr = typeof val === "string" ? val : JSON.stringify(val ?? "");
        if (!re.test(asStr)) return { matched: false };
      } catch {
        return { matched: false };
      }
      continue;
    }

    if (val !== expectation) {
      return { matched: false };
    }
  }

  return { matched: true, detail: `argRules(${entries.map(([k]) => k).join(",")})` };
}

export interface DeterministicFirewallInput {
  toolName: string;
  direction: Exclude<FirewallDirection, "both">;
  args?: Record<string, unknown>;
  payloadText?: string;
  rules: McpFirewallRuleRecord[];
  injectionMode?: GatewayInjectionMode;
  enableDlp?: boolean;
}

export function evaluateDeterministicFirewall(
  input: DeterministicFirewallInput,
): FirewallSimulationResult {
  const injectionMode: GatewayInjectionMode = input.injectionMode ?? "sanitize";
  const payloadString =
    input.payloadText ?? (input.args ? JSON.stringify(input.args) : "");

  const dlp = input.enableDlp === false
    ? { sanitizedText: payloadString, redactedCount: 0, findings: [] as string[] }
    : scanAndRedactPii(payloadString);

  const injection = detectPromptInjection(dlp.sanitizedText);

  const orderedRules = [...input.rules]
    .filter(
      (rule) =>
        rule.enabled &&
        rule.stage === "deterministic" &&
        (rule.direction === "both" || rule.direction === input.direction) &&
        matchesToolPattern(rule.toolPattern, input.toolName),
    )
    .sort((a, b) => a.priority - b.priority);

  for (const rule of orderedRules) {
    let matched = true;
    let category: FirewallMatchCategory = "args";
    let detail = rule.name;

    if (rule.argRules && Object.keys(rule.argRules).length > 0) {
      const argMatch = matchesArgRules(rule.argRules, input.args);
      if (!argMatch.matched) matched = false;
      else if (argMatch.detail) detail = argMatch.detail;
    }

    if (matched && rule.regexPattern && rule.regexPattern.trim().length > 0) {
      try {
        const re = new RegExp(rule.regexPattern, "i");
        if (!re.test(payloadString)) {
          matched = false;
        } else {
          detail = `regex:${rule.regexPattern}`;
        }
      } catch {
        matched = false;
      }
    }

    if (!matched) continue;

    if (rule.action === "block" || rule.action === "ask") {
      return {
        decision: rule.action,
        stage: "deterministic",
        matchedRuleId: rule.id,
        matchedRuleName: rule.name,
        matchedCategory: category,
        reason: `Rule "${rule.name}" triggered (${detail}).`,
        redactedCount: dlp.redactedCount,
        sanitizedText: injection.sanitizedText,
        injectionFindings: injection.findings,
        dlpFindings: dlp.findings,
        aiEvaluated: false,
      };
    }

    if (rule.action === "sanitize") {
      return {
        decision: "sanitize",
        stage: "deterministic",
        matchedRuleId: rule.id,
        matchedRuleName: rule.name,
        matchedCategory: dlp.redactedCount > 0 ? "pii_dlp" : category,
        reason: `Rule "${rule.name}" sanitized payload (${detail}).`,
        redactedCount: dlp.redactedCount,
        sanitizedText: injection.sanitizedText,
        injectionFindings: injection.findings,
        dlpFindings: dlp.findings,
        aiEvaluated: false,
      };
    }

    if (rule.action === "allow") {
      break;
    }
  }

  if (injection.detected) {
    const decision: FirewallAction =
      injectionMode === "block"
        ? "block"
        : injectionMode === "sanitize"
          ? "sanitize"
          : "allow";
    return {
      decision,
      stage: "deterministic",
      matchedRuleName: "built-in-prompt-injection-guard",
      matchedCategory: "prompt_injection",
      reason: `Detected prompt-injection pattern(s): ${injection.findings.join(", ")}.`,
      redactedCount: dlp.redactedCount,
      sanitizedText:
        injectionMode === "sanitize" ? injection.sanitizedText : dlp.sanitizedText,
      injectionFindings: injection.findings,
      dlpFindings: dlp.findings,
      aiEvaluated: false,
    };
  }

  if (dlp.redactedCount > 0) {
    return {
      decision: "sanitize",
      stage: "deterministic",
      matchedRuleName: "built-in-dlp-redactor",
      matchedCategory: "pii_dlp",
      reason: `Redacted ${dlp.redactedCount} sensitive/PII token(s): ${dlp.findings.join(", ")}.`,
      redactedCount: dlp.redactedCount,
      sanitizedText: dlp.sanitizedText,
      injectionFindings: [],
      dlpFindings: dlp.findings,
      aiEvaluated: false,
    };
  }

  return {
    decision: "allow",
    stage: "deterministic",
    matchedCategory: "none",
    reason: "Passed deterministic firewall checks.",
    redactedCount: 0,
    sanitizedText: payloadString,
    injectionFindings: [],
    dlpFindings: [],
    aiEvaluated: false,
  };
}

export interface SearchableToolEntry {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  source?: string;
}

export interface ScoredToolMatch<T extends SearchableToolEntry> {
  tool: T;
  score: number;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
}

export function scoreToolMatch(query: string, tool: SearchableToolEntry): number {
  const cleanQuery = query.trim().toLowerCase();
  if (!cleanQuery) return 1;

  const queryTokens = tokenize(cleanQuery);
  if (queryTokens.length === 0) return 0;

  const nameLower = tool.name.toLowerCase();
  const descLower = tool.description.toLowerCase();
  const nameTokens = new Set(tokenize(nameLower));
  const descTokens = new Set(tokenize(descLower));
  const propKeys =
    tool.inputSchema &&
    typeof tool.inputSchema["properties"] === "object" &&
    tool.inputSchema["properties"] !== null
      ? Object.keys(tool.inputSchema["properties"] as Record<string, unknown>).join(" ").toLowerCase()
      : "";

  let score = 0;
  if (nameLower === cleanQuery) score += 20;
  else if (nameLower.includes(cleanQuery)) score += 10;

  for (const token of queryTokens) {
    if (nameTokens.has(token)) {
      score += 5;
    } else if (nameLower.includes(token)) {
      score += 3;
    }
    if (descTokens.has(token)) {
      score += 2;
    } else if (descLower.includes(token)) {
      score += 1;
    }
    if (propKeys.includes(token)) {
      score += 1.5;
    }
  }
  return score;
}

export function searchCatalogTools<T extends SearchableToolEntry>(
  tools: readonly T[],
  query: string,
  limit = 12,
): Array<ScoredToolMatch<T>> {
  const capped = Math.max(1, Math.min(50, Math.floor(limit)));
  const cleanQuery = query.trim();
  if (!cleanQuery) {
    return tools.slice(0, capped).map((tool) => ({ tool, score: 1 }));
  }
  return tools
    .map((tool) => ({ tool, score: scoreToolMatch(cleanQuery, tool) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name))
    .slice(0, capped);
}
