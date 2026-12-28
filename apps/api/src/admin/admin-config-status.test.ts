import { afterEach, describe, expect, it } from "vitest";
import { getAdminConfigStatus } from "./admin-platform.service.js";

const SECRET_KEYS = [
  "MYSHELL_VAULT_KEY",
  "MYSHELL_BACKUP_KEY",
  "DATABASE_URL",
  "GITHUB_CLIENT_SECRET",
  "MCP_TOOLKIT_TOKEN",
  "SKILLS_SH_API_TOKEN",
  "VERCEL_OIDC_TOKEN",
] as const;

const savedEnv = new Map<string, string | undefined>();
for (const key of [...SECRET_KEYS, "MYSHELL_READONLY", "MCP_TOOLKIT_PORT"]) {
  savedEnv.set(key, process.env[key]);
}

afterEach(() => {
  for (const [key, value] of savedEnv.entries()) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("getAdminConfigStatus", () => {
  it("masks all sensitive environment variables and exposes non-secret defaults", () => {
    const sentinelVault = "unit-test-vault-secret-never-leak";
    const sentinelGithub = "unit-test-github-secret-never-leak";
    const sentinelToolkit = "unit-test-toolkit-token-never-leak";

    process.env["MYSHELL_VAULT_KEY"] = sentinelVault;
    process.env["GITHUB_CLIENT_SECRET"] = sentinelGithub;
    process.env["MCP_TOOLKIT_TOKEN"] = sentinelToolkit;
    process.env["MYSHELL_READONLY"] = "true";
    delete process.env["MCP_TOOLKIT_PORT"];

    const status = getAdminConfigStatus();
    const serialized = JSON.stringify(status);

    expect(serialized).not.toContain(sentinelVault);
    expect(serialized).not.toContain(sentinelGithub);
    expect(serialized).not.toContain(sentinelToolkit);

    expect(status.runtime.vaultKeyConfigured).toBe(true);
    expect(status.runtime.readonlyMode).toBe(true);

    const vaultVar = status.variables.find((v) => v.key === "MYSHELL_VAULT_KEY");
    expect(vaultVar).toEqual({
      key: "MYSHELL_VAULT_KEY",
      group: "security",
      configured: true,
      sensitive: true,
    });

    const portVar = status.variables.find((v) => v.key === "MCP_TOOLKIT_PORT");
    expect(portVar?.configured).toBe(false);
    expect(portVar?.displayValue).toBe("3090");
    expect(status.oauthProviders.length).toBeGreaterThan(0);
    expect(status.variables.length).toBeGreaterThanOrEqual(40);
  });

  it("reports agent binary discovery flags safely", () => {
    const status = getAdminConfigStatus();
    expect(typeof status.runtime.agentBinaryFound).toBe("boolean");
    expect(typeof status.runtime.agentBinaryExecutable).toBe("boolean");
    expect(["env", "repo", "system", "missing"]).toContain(status.runtime.agentBinarySource);
  });
});
