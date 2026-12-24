import { describe, expect, it } from "vitest";
import {
  computeNextBackupRunAt,
  evaluateSuiteToolTrust,
  filterAllowedMcpScopes,
  generateStrongPassword,
  TERMALIN_MCP_PARITY_CATALOG,
  validateBackupEngine,
  validateDatabaseEngine,
  validateDesktopAction,
  validateLoopbackTunnelHost,
  validateReadOnlySql,
  validateSqlIdentifier,
  validateTunnelPort,
  validateTunnelTtlMinutes,
  validateWebLinkUrl,
} from "./mcp-suite.js";

describe("MCP Suite 71-tool parity catalog & validators", () => {
  it("contains all 71 unique Termalin tools mapped to unique MyShell alternatives", () => {
    expect(TERMALIN_MCP_PARITY_CATALOG.length).toBe(71);
    const termalinNames = new Set(TERMALIN_MCP_PARITY_CATALOG.map((t) => t.termalinName));
    const myshellNames = new Set(TERMALIN_MCP_PARITY_CATALOG.map((t) => t.myshellName));
    expect(termalinNames.size).toBe(71);
    expect(myshellNames.size).toBe(71);
  });

  it("allows strictly single read-only SQL statements and blocks mutations/injections", () => {
    expect(validateReadOnlySql("SELECT id, name FROM devices LIMIT 10;").ok).toBe(true);
    expect(validateReadOnlySql("WITH cte AS (SELECT 1 AS x) SELECT * FROM cte").ok).toBe(true);
    expect(validateReadOnlySql("EXPLAIN QUERY PLAN SELECT * FROM devices").ok).toBe(true);
    expect(validateReadOnlySql("SHOW TABLES").ok).toBe(true);
    expect(validateReadOnlySql("DESCRIBE devices").ok).toBe(true);
    expect(validateReadOnlySql("PRAGMA table_info(devices)").ok).toBe(true);
    expect(validateReadOnlySql("DELETE FROM devices").ok).toBe(false);
    expect(validateReadOnlySql("EXPLAIN ANALYZE SELECT 1").ok).toBe(false);
    expect(validateReadOnlySql("CALL dangerous_proc()").ok).toBe(false);
    expect(validateReadOnlySql("SELECT pg_read_file('/etc/passwd')").ok).toBe(false);
    expect(validateReadOnlySql("SELECT LOAD_FILE('/etc/passwd')").ok).toBe(false);
    expect(validateReadOnlySql("SELECT 1; DROP TABLE users").ok).toBe(false);
    expect(validateReadOnlySql("/* hi */ INSERT INTO users VALUES (1)").ok).toBe(false);
    expect(validateReadOnlySql("PRAGMA writable_schema = ON").ok).toBe(false);
    expect(validateReadOnlySql("SELECT * FROM users INTO OUTFILE '/tmp/x'").ok).toBe(false);
  });

  it("validates HTTP/HTTPS web links and blocks unsafe schemes", () => {
    expect(validateWebLinkUrl("https://grafana.internal.local:3000").ok).toBe(true);
    expect(validateWebLinkUrl("http://127.0.0.1:8080/health").ok).toBe(true);
    expect(validateWebLinkUrl("javascript:alert(1)").ok).toBe(false);
    expect(validateWebLinkUrl("data:text/html,<script>1</script>").ok).toBe(false);
    expect(validateWebLinkUrl("file:///etc/passwd").ok).toBe(false);
  });

  it("generates CSPRNG passwords with required character classes and bounds", () => {
    const pw = generateStrongPassword({ length: 28, includeSymbols: true });
    expect(pw.length).toBe(28);
    expect(pw).toMatch(/[a-z]/);
    expect(pw).toMatch(/[A-Z]/);
    expect(pw).toMatch(/[0-9]/);
    expect(pw).toMatch(/[!@#$%^&*\-_=+]/);
    expect(generateStrongPassword({ length: 4 }).length).toBe(12);
    expect(generateStrongPassword()).not.toBe(generateStrongPassword());
  });

  it("validates loopback tunnel ports, TTLs, hosts, and desktop action bounds", () => {
    expect(validateTunnelPort(8080).ok).toBe(true);
    expect(validateTunnelPort(0).ok).toBe(false);
    expect(validateTunnelPort(0, { allowEphemeralZero: true })).toEqual({ ok: true, port: 0 });
    expect(validateTunnelPort(22).ok).toBe(false);
    expect(validateTunnelPort(70000).ok).toBe(false);
    expect(validateTunnelTtlMinutes(undefined)).toEqual({ ok: true, ttlMinutes: 15 });
    expect(validateTunnelTtlMinutes(60)).toEqual({ ok: true, ttlMinutes: 60 });
    expect(validateTunnelTtlMinutes(999).ok).toBe(false);
    expect(validateLoopbackTunnelHost("127.0.0.1")).toEqual({ ok: true, host: "127.0.0.1" });
    expect(validateLoopbackTunnelHost("169.254.169.254").ok).toBe(false);
    expect(validateDesktopAction({ x: 100, y: 200, key: "Enter" }).ok).toBe(true);
    expect(validateDesktopAction({ x: -5, y: 10 }).ok).toBe(false);
    expect(validateDesktopAction({ key: "rm -rf /" }).ok).toBe(false);
    expect(validateDesktopAction({ text: "a".repeat(1001) }).ok).toBe(false);
  });

  it("enforces the 5-level trust slider and active approval grants", () => {
    expect(evaluateSuiteToolTrust(1, "read", false).allowed).toBe(true);
    expect(evaluateSuiteToolTrust(3, "write", false).requiresApproval).toBe(true);
    expect(evaluateSuiteToolTrust(4, "write", false).allowed).toBe(true);
    expect(evaluateSuiteToolTrust(4, "destructive", false).requiresApproval).toBe(true);
    expect(evaluateSuiteToolTrust(5, "destructive", false).allowed).toBe(true);
    expect(evaluateSuiteToolTrust(5, "privileged", false).requiresApproval).toBe(true);
    expect(evaluateSuiteToolTrust(2, "write", true).allowed).toBe(true);
    expect(evaluateSuiteToolTrust(2, "privileged", true).allowed).toBe(true);
  });

  it("validates backup engines, schedule next runs, database engines, SQL identifiers, and MCP token scopes", () => {
    expect(validateBackupEngine("sqlite")).toEqual({ ok: true, engine: "sqlite" });
    expect(validateBackupEngine("postgres")).toEqual({ ok: true, engine: "postgres" });
    expect(validateBackupEngine("unknown").ok).toBe(false);
    const baseMs = Date.UTC(2026, 11, 24, 0, 0, 0);
    expect(computeNextBackupRunAt("@hourly", baseMs)).toBe(new Date(baseMs + 3600_000).toISOString());
    expect(computeNextBackupRunAt("0 */6 * * *", baseMs)).toBe(new Date(baseMs + 6 * 3600_000).toISOString());
    expect(validateDatabaseEngine("postgres")).toEqual({ ok: true, engine: "postgres" });
    expect(validateDatabaseEngine("oracle").ok).toBe(false);
    expect(validateSqlIdentifier("monitoring_alerts")).toEqual({ ok: true, identifier: "monitoring_alerts" });
    expect(validateSqlIdentifier("users; DROP TABLE x").ok).toBe(false);
    expect(filterAllowedMcpScopes(["devices:read", "shell:exec", "db:read", "devices:read"])).toEqual([
      "devices:read",
      "db:read",
    ]);
  });
});
