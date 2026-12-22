import type {
  MarketplaceInstallMode,
  MarketplaceItemType,
  MarketplaceLocalConfig,
  MarketplacePromptDefinition,
  MarketplaceResourceDefinition,
} from "@myshell/contracts";

export interface UnifiedCatalogSeedItem {
  slug: string;
  name: string;
  publisher: string;
  category: string;
  description: string;
  icon: string;
  docsUrl?: string;
  featured: boolean;
  itemType: MarketplaceItemType;
  installMode: MarketplaceInstallMode;
  recommendedTransport: "device-tunnel" | "direct-http";
  baseUrl: string;
  authType: "none" | "bearer_token" | "api_key" | "basic";
  protocols: Array<"mcp" | "rest">;
  capabilities: string[];
  localConfig?: MarketplaceLocalConfig;
  instructionsMarkdown?: string;
  prompts?: MarketplacePromptDefinition[];
  resources?: MarketplaceResourceDefinition[];
}

export const UNIFIED_MARKETPLACE_SEED_ITEMS: UnifiedCatalogSeedItem[] = [
  // --- Local MCP Servers (device-bound via WebSocket tunnel) ---
  {
    slug: "hexstrike-ai",
    name: "HexStrike-AI MCP",
    publisher: "MyShell Security",
    category: "security",
    description:
      "Local security reconnaissance and authorized assessment MCP server. Runs on your device via stdio or loopback HTTP (127.0.0.1:8888) and exposes tools safely through MyShell MCP.",
    icon: "shield",
    docsUrl: "https://github.com/0x4m4/hexstrike-ai",
    featured: true,
    itemType: "mcp-server",
    installMode: "local-device",
    recommendedTransport: "device-tunnel",
    baseUrl: "http://127.0.0.1:8888",
    authType: "none",
    protocols: ["mcp"],
    capabilities: ["mcp.tools", "local.device", "security.recon"],
    localConfig: {
      sourceType: "github",
      sourceUrl: "https://github.com/0x4m4/hexstrike-ai",
      transport: "stdio-mcp",
      command: "/opt/HexStrike-AI/hexstrike-env/bin/python",
      args: ["/opt/HexStrike-AI/hexstrike_mcp.py", "--server", "http://127.0.0.1:8888"],
      localPath: "/opt/HexStrike-AI",
      httpHost: "127.0.0.1",
      httpPort: 8888,
      healthPath: "/health",
      mcpEndpointPath: "/mcp",
      prerequisites: ["python3", "git"],
      defaultRisk: "write",
      defaultAuthMode: "none",
    },
    instructionsMarkdown:
      "# HexStrike-AI MCP\n\nUse this local MCP server only against explicitly authorized targets.\n- Always confirm scope before running active scans.\n- Summarize findings with severity, evidence, and remediation steps.",
    prompts: [
      {
        name: "authorized-recon",
        title: "Authorized Recon Plan",
        description: "Generate a safe, read-first reconnaissance workflow for an authorized target.",
        arguments: [
          { name: "target", description: "Authorized hostname or IP range", required: true },
          { name: "scope", description: "Rules of engagement / exclusions", required: false },
        ],
        template:
          "Prepare an authorized, read-first reconnaissance plan for {{target}}.\nScope & exclusions: {{scope}}\nPrefer passive checks first, report open ports/services concisely, and require approval before active fuzzing or exploitation.",
      },
    ],
    resources: [
      {
        uri: "rules-of-engagement.md",
        name: "Authorized Testing Guidelines",
        description: "Default safety checklist before invoking security MCP tools.",
        mimeType: "text/markdown",
        content:
          "# Rules of Engagement\n\n1. Verify written authorization for target scope.\n2. Avoid destructive payloads.\n3. Redact discovered credentials immediately.\n4. Log every finding with reproducible steps.",
      },
    ],
  },
  {
    slug: "filesystem-local-mcp",
    name: "Filesystem Local MCP",
    publisher: "Model Context Protocol",
    category: "developer-tools",
    description:
      "Read, search, and edit scoped local directories on the selected device with policy-enforced path guards.",
    icon: "folder",
    docsUrl: "https://github.com/modelcontextprotocol/servers",
    featured: true,
    itemType: "mcp-server",
    installMode: "local-device",
    recommendedTransport: "device-tunnel",
    baseUrl: "http://127.0.0.1:0",
    authType: "none",
    protocols: ["mcp"],
    capabilities: ["files.read", "files.write", "local.device"],
    localConfig: {
      sourceType: "package",
      packageSpec: "@modelcontextprotocol/server-filesystem",
      transport: "stdio-mcp",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
      prerequisites: ["node", "npx"],
      defaultRisk: "write",
      defaultAuthMode: "none",
    },
  },
  {
    slug: "playwright-local-mcp",
    name: "Playwright Local MCP",
    publisher: "Microsoft",
    category: "ai-tools",
    description:
      "Browser automation MCP server running locally on your device for visual inspection, navigation, and end-to-end verification.",
    icon: "globe",
    docsUrl: "https://github.com/microsoft/playwright-mcp",
    featured: true,
    itemType: "mcp-server",
    installMode: "local-device",
    recommendedTransport: "device-tunnel",
    baseUrl: "http://127.0.0.1:0",
    authType: "none",
    protocols: ["mcp"],
    capabilities: ["browser.navigate", "browser.screenshot", "local.device"],
    localConfig: {
      sourceType: "package",
      packageSpec: "@playwright/mcp",
      transport: "stdio-mcp",
      command: "npx",
      args: ["-y", "@playwright/mcp@latest"],
      prerequisites: ["node", "npx"],
      defaultRisk: "write",
      defaultAuthMode: "none",
    },
  },
  {
    slug: "sqlite-local-mcp",
    name: "SQLite Local MCP",
    publisher: "Model Context Protocol",
    category: "databases",
    description:
      "Inspect schemas and run read-first SQL queries against local SQLite databases stored on the target device.",
    icon: "database",
    docsUrl: "https://github.com/modelcontextprotocol/servers",
    featured: false,
    itemType: "mcp-server",
    installMode: "local-device",
    recommendedTransport: "device-tunnel",
    baseUrl: "http://127.0.0.1:0",
    authType: "none",
    protocols: ["mcp"],
    capabilities: ["sql.query", "schema.inspect", "local.device"],
    localConfig: {
      sourceType: "package",
      packageSpec: "mcp-server-sqlite",
      transport: "stdio-mcp",
      command: "uvx",
      args: ["mcp-server-sqlite", "--db-path", "./data/app.sqlite"],
      prerequisites: ["uvx"],
      defaultRisk: "read",
      defaultAuthMode: "none",
    },
  },

  // --- Official Agents (exposed via MCP prompts & resources) ---
  {
    slug: "security-auditor-agent",
    name: "Security Auditor Agent",
    publisher: "MyShell Official",
    category: "security",
    description:
      "Specialized security review agent that inspects device posture, code changes, auth flows, and secret hygiene using attached MCP servers and device tools.",
    icon: "shield-check",
    featured: true,
    itemType: "agent",
    installMode: "agent-bundle",
    recommendedTransport: "device-tunnel",
    baseUrl: "https://myshell.local/agents/security-auditor",
    authType: "none",
    protocols: ["mcp"],
    capabilities: ["mcp.prompts", "mcp.resources", "security.audit"],
    instructionsMarkdown:
      "# Security Auditor Agent\n\nYou are a pragmatic senior security engineer auditing a device and codebase connected via MyShell MCP.\n\n## Priorities\n1. Secret exposure, hardcoded tokens, and unsafe environment handling.\n2. Authentication, session cookies, CSRF protection, and RBAC enforcement.\n3. SSRF, path traversal, command injection, and SQL parameterization.\n4. Dependency & container hardening.\n\nAlways report: severity, exact location, exploit impact, and minimal safe fix.",
    prompts: [
      {
        name: "audit-target",
        title: "Full Security Audit",
        description: "Run a structured security audit against a repository, service, or device path.",
        arguments: [
          { name: "target", description: "Repo path, URL, or device directory", required: true },
          { name: "focus", description: "Optional focus (auth, api, infra, secrets)", required: false },
        ],
        template:
          "Perform a thorough security audit on {{target}} with focus on {{focus}}.\nVerify input validation, auth checks, SSRF guards, secret redaction, and least-privilege policies. Return prioritized findings with remediation steps.",
      },
      {
        name: "triage-vulnerability",
        title: "Triage Finding",
        description: "Assess exploitability, blast radius, and patch priority for a reported vulnerability.",
        arguments: [{ name: "finding", description: "Summary or CVE details", required: true }],
        template:
          "Triage the following security finding:\n{{finding}}\nDetermine real exploitability, affected components on the attached device, CVSS-style severity, and a concrete patch plan.",
      },
    ],
    resources: [
      {
        uri: "owasp-checklist.md",
        name: "OWASP Top 10 Checklist",
        description: "Compact verification checklist for web apps and APIs.",
        mimeType: "text/markdown",
        content:
          "# OWASP Verification Checklist\n\n- Broken Access Control: verify server-side ownership on every mutation.\n- Cryptographic Failures: AES-GCM/scrypt at rest, TLS in transit.\n- Injection: parameterized SQL, no shell string concatenation.\n- SSRF: block RFC1918 and metadata IPs on server-side fetches.\n- Security Misconfiguration: HttpOnly/Secure cookies, CSP, strict CORS.",
      },
    ],
  },
  {
    slug: "devops-sre-agent",
    name: "DevOps SRE Agent",
    publisher: "MyShell Official",
    category: "devops",
    description:
      "Site reliability and infrastructure agent for diagnosing host load, inspecting logs, checking containers, and drafting safe recovery runbooks.",
    icon: "server",
    featured: true,
    itemType: "agent",
    installMode: "agent-bundle",
    recommendedTransport: "device-tunnel",
    baseUrl: "https://myshell.local/agents/devops-sre",
    authType: "none",
    protocols: ["mcp"],
    capabilities: ["mcp.prompts", "mcp.resources", "ops.diagnostics"],
    instructionsMarkdown:
      "# DevOps SRE Agent\n\nDiagnose incidents calmly using read-only checks first.\n- Always inspect CPU, memory, disk, service status, and recent logs before proposing restarts.\n- Never execute destructive commands without explicit operator approval.\n- Output concise root-cause hypotheses ordered by probability.",
    prompts: [
      {
        name: "diagnose-host",
        title: "Diagnose Host Health",
        description: "Inspect metrics, open ports, and failing services on the attached device.",
        arguments: [{ name: "symptom", description: "Observed issue (e.g. high CPU, 502 error)", required: true }],
        template:
          "Diagnose the following issue on the attached device: {{symptom}}.\nStart with read-only telemetry (CPU, RAM, disk, service status, logs). Provide root-cause hypotheses and the safest reversible fix.",
      },
    ],
    resources: [
      {
        uri: "incident-runbook.md",
        name: "SRE Incident Runbook",
        description: "Standardized triage, mitigation, and post-mortem template.",
        mimeType: "text/markdown",
        content:
          "# Incident Runbook\n\n1. Confirm blast radius and timeline.\n2. Collect read-only diagnostics (metrics, logs, recent deploys).\n3. Apply minimal reversible mitigation.\n4. Verify recovery metrics.\n5. Document root cause and preventive guardrails.",
      },
    ],
  },
  {
    slug: "code-reviewer-agent",
    name: "Code Reviewer Agent",
    publisher: "MyShell Official",
    category: "development",
    description:
      "Senior engineering reviewer focused on correctness, maintainability, TypeScript strictness, performance, and regression tests.",
    icon: "code",
    featured: false,
    itemType: "agent",
    installMode: "agent-bundle",
    recommendedTransport: "device-tunnel",
    baseUrl: "https://myshell.local/agents/code-reviewer",
    authType: "none",
    protocols: ["mcp"],
    capabilities: ["mcp.prompts", "mcp.resources", "code.review"],
    instructionsMarkdown:
      "# Code Reviewer Agent\n\nReview diffs strictly for bugs, edge cases, race conditions, and maintainability.\nSkip cosmetic nitpicks unless they harm clarity. Provide concrete replacement snippets.",
    prompts: [
      {
        name: "review-diff",
        title: "Review Changes",
        description: "Analyze a diff or file set for correctness and regressions.",
        arguments: [{ name: "context", description: "Feature or PR goal", required: true }],
        template:
          "Review the current changes with goal: {{context}}.\nFlag logic bugs, missing error handling, unhandled nulls, security regressions, and missing tests.",
      },
    ],
  },

  // --- Official Skills (reusable workflows, prompts & resources) ---
  {
    slug: "incident-triage-skill",
    name: "Incident Triage Skill",
    publisher: "MyShell Official",
    category: "observability",
    description:
      "Reusable triage workflow skill exposing structured MCP prompts and severity matrices for production outages.",
    icon: "activity",
    featured: true,
    itemType: "skill",
    installMode: "skill-bundle",
    recommendedTransport: "device-tunnel",
    baseUrl: "https://myshell.local/skills/incident-triage",
    authType: "none",
    protocols: ["mcp"],
    capabilities: ["mcp.prompts", "mcp.resources", "incident.triage"],
    instructionsMarkdown:
      "# Incident Triage Skill\n\nClassify impact (SEV1-SEV4), establish timeline, isolate failing dependency, and produce clear stakeholder updates.",
    prompts: [
      {
        name: "write-postmortem",
        title: "Draft Blameless Postmortem",
        description: "Generate a crisp postmortem from incident timeline and logs.",
        arguments: [
          { name: "incident", description: "Incident summary", required: true },
          { name: "duration", description: "Total duration", required: false },
        ],
        template:
          "Draft a blameless postmortem for: {{incident}} (duration: {{duration}}).\nInclude Executive Summary, Timeline, Root Cause, What Worked, and Concrete Action Items.",
      },
    ],
    resources: [
      {
        uri: "severity-matrix.json",
        name: "Severity Matrix",
        description: "Standard SEV1–SEV4 classification criteria.",
        mimeType: "application/json",
        content: JSON.stringify(
          {
            SEV1: "Total outage or critical data/security breach",
            SEV2: "Major feature degraded for many users with no workaround",
            SEV3: "Partial impact with acceptable workaround",
            SEV4: "Minor defect or cosmetic issue",
          },
          null,
          2,
        ),
      },
    ],
  },
  {
    slug: "docker-hardening-skill",
    name: "Docker Hardening Skill",
    publisher: "MyShell Official",
    category: "devops",
    description:
      "Container security and Dockerfile optimization skill covering non-root users, minimal base images, capability drops, and healthchecks.",
    icon: "container",
    featured: false,
    itemType: "skill",
    installMode: "skill-bundle",
    recommendedTransport: "device-tunnel",
    baseUrl: "https://myshell.local/skills/docker-hardening",
    authType: "none",
    protocols: ["mcp"],
    capabilities: ["mcp.prompts", "mcp.resources", "docker.security"],
    instructionsMarkdown:
      "# Docker Hardening Skill\n\nEvaluate Dockerfiles and Compose configs for non-root execution, read-only root filesystems, pinned digests, and zero embedded secrets.",
    prompts: [
      {
        name: "harden-compose",
        title: "Harden Compose Stack",
        description: "Review a docker-compose file and recommend least-privilege hardening.",
        arguments: [{ name: "service", description: "Service name or file path", required: true }],
        template:
          "Review {{service}} for container hardening. Recommend non-root user, cap_drop: ALL, no-new-privileges, healthchecks, and secret mounting.",
      },
    ],
  },
  {
    slug: "api-design-review-skill",
    name: "API Design Review Skill",
    publisher: "MyShell Official",
    category: "development",
    description:
      "REST and MCP contract design skill ensuring predictable errors, pagination, idempotency, and schema validation.",
    icon: "braces",
    featured: false,
    itemType: "skill",
    installMode: "skill-bundle",
    recommendedTransport: "device-tunnel",
    baseUrl: "https://myshell.local/skills/api-design-review",
    authType: "none",
    protocols: ["mcp"],
    capabilities: ["mcp.prompts", "mcp.resources", "api.design"],
    instructionsMarkdown:
      "# API Design Review Skill\n\nValidate route naming, HTTP status codes, pagination cursors, idempotency keys, and explicit input schemas.",
    prompts: [
      {
        name: "review-endpoint",
        title: "Review API Endpoint",
        description: "Audit a REST or MCP endpoint contract.",
        arguments: [{ name: "endpoint", description: "Method, path, and payload summary", required: true }],
        template:
          "Review API contract {{endpoint}} for naming consistency, validation, authz checks, pagination, and safe error envelopes.",
      },
    ],
  },

  // --- Official Extension ---
  {
    slug: "workspace-webhook-bridge",
    name: "Webhook Event Bridge",
    publisher: "MyShell Official",
    category: "developer-tools",
    description:
      "Lightweight extension bundle defining HMAC webhook verification guides and event normalization templates for attached devices.",
    icon: "webhook",
    featured: false,
    itemType: "extension",
    installMode: "remote-mcp",
    recommendedTransport: "direct-http",
    baseUrl: "https://myshell.local/extensions/webhook-bridge",
    authType: "none",
    protocols: ["mcp", "rest"],
    capabilities: ["mcp.prompts", "mcp.resources", "webhooks.verify"],
    instructionsMarkdown:
      "# Webhook Event Bridge\n\nNormalize incoming webhooks, verify HMAC signatures with constant-time comparison, and reject stale timestamps.",
    resources: [
      {
        uri: "hmac-verification.md",
        name: "HMAC Verification Spec",
        description: "Constant-time signature verification pattern.",
        mimeType: "text/markdown",
        content:
          "# HMAC Verification\n\n1. Compute HMAC-SHA256 over the raw body.\n2. Compare using `crypto.timingSafeEqual`.\n3. Reject replays older than 5 minutes.",
      },
    ],
  },
];
