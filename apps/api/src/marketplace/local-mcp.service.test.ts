import { describe, expect, it } from "vitest";
import {
  buildMarketplacePromptName,
  buildMarketplaceToolNamespace,
  normalizeItemSlug,
  renderPromptTemplate,
  sanitizeLocalConfig,
} from "./local-mcp.service.js";

describe("unified marketplace local-mcp helpers", () => {
  it("normalizes item slugs and builds namespaced MCP tool & prompt names", () => {
    expect(normalizeItemSlug("HexStrike AI!")).toBe("hexstrike-ai");
    expect(buildMarketplaceToolNamespace("dev-host-76c533519221", "hexstrike-ai", "nmap.scan"))
      .toBe("mkt_33519221_hexstrike_ai__nmap_scan");
    expect(buildMarketplacePromptName("security-auditor", "audit-repo"))
      .toBe("security_auditor__audit_repo");
  });

  it("renders prompt templates with argument values and per-device overrides", () => {
    const out = renderPromptTemplate(
      "Audit {{target}} using {{mode}} focus. Severity threshold: {{severity}}.",
      { target: "api-service" },
      { mode: "OWASP", severity: "high" },
    );
    expect(out).toBe("Audit api-service using OWASP focus. Severity threshold: high.");
  });

  it("sanitizes loopback hosts and strips unsafe traversal workingSubdir", () => {
    const cfg = sanitizeLocalConfig({
      transport: "stdio-mcp",
      command: "/opt/HexStrike-AI/hexstrike-env/bin/python",
      args: ["/opt/HexStrike-AI/hexstrike_mcp.py", "--server", "http://127.0.0.1:8888"],
      httpHost: "evil.example.com",
      httpPort: 8888,
      workingSubdir: "../etc",
    });
    expect(cfg).toBeTruthy();
    expect(cfg?.httpHost).toBe("127.0.0.1");
    expect(cfg?.httpPort).toBe(8888);
    expect(cfg?.workingSubdir).toBeUndefined();
  });
});
