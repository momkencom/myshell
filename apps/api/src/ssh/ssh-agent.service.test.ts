import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "myshell-ssh-test-"));
process.env["SQLITE_PATH"] = join(directory, "ssh-test.sqlite");
process.env["MYSHELL_VAULT_KEY"] = "test-ssh-vault-key-32-chars-minimum-ok";

const {
  isBlockedMetadataOrInvalidIp,
  quotePosixArg,
  SshValidationError,
  validateServerOriginUrl,
  validateSshHost,
  validateSshPort,
  validateSshUsername,
} = await import("./ssh-agent.service.js");

const { getOrCreateUser, MyShellSqliteRepository } = await import("@myshell/database");
const repo = new MyShellSqliteRepository();

afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe("ssh-agent.service & ssh_connections persistence", () => {
  it("safely single-quotes POSIX shell arguments including single quotes and newlines", () => {
    expect(quotePosixArg("hello world")).toBe("'hello world'");
    expect(quotePosixArg("it's $(rm -rf /)")).toBe("'it'\\''s $(rm -rf /)'");
  });

  it("blocks cloud metadata and unspecified IP ranges", async () => {
    expect(isBlockedMetadataOrInvalidIp("169.254.169.254")).toBe(true);
    expect(isBlockedMetadataOrInvalidIp("0.0.0.0")).toBe(true);
    expect(isBlockedMetadataOrInvalidIp("fe80::1")).toBe(true);
    expect(isBlockedMetadataOrInvalidIp("203.0.113.10")).toBe(false);

    await expect(validateSshHost("169.254.169.254")).rejects.toThrow(SshValidationError);
    await expect(validateSshHost("bad;rm -rf /")).rejects.toThrow(SshValidationError);
    await expect(validateSshHost("prod-node-1.example.com")).resolves.toBe("prod-node-1.example.com");
  });

  it("validates SSH ports, usernames, and control plane origin URLs", () => {
    expect(validateSshPort(undefined)).toBe(22);
    expect(validateSshPort("2222")).toBe(2222);
    expect(() => validateSshPort(70000)).toThrow(SshValidationError);
    expect(() => validateSshPort(0)).toThrow(SshValidationError);

    expect(validateSshUsername("ubuntu")).toBe("ubuntu");
    expect(() => validateSshUsername("root;whoami")).toThrow(SshValidationError);

    expect(validateServerOriginUrl("https://myshell.example.com/")).toBe("https://myshell.example.com");
    expect(() => validateServerOriginUrl("ftp://bad.example.com")).toThrow(SshValidationError);
    expect(() => validateServerOriginUrl("https://bad.com'test")).toThrow(SshValidationError);
  });

  it("stores encrypted SSH credentials at rest and masks secrets in list responses", async () => {
    await getOrCreateUser("user-ssh-1", "ssh1@example.test", "SSH Tester");

    const created = await repo.createSshConnection("user-ssh-1", {
      name: "Production EU Node",
      host: "203.0.113.42",
      port: 2222,
      username: "deploy",
      authType: "private-key",
      secret: "-----BEGIN OPENSSH PRIVATE KEY-----\nSECRET_KEY_MATERIAL\n-----END OPENSSH PRIVATE KEY-----",
      passphrase: "key-passphrase-value",
      platform: "linux",
      installService: true,
    });

    expect(created.id).toMatch(/^ssh-/);
    expect(created.secretMasked).toBeTruthy();
    expect(created.hasPassphrase).toBe(true);
    expect(created).not.toHaveProperty("secret");
    expect(created).not.toHaveProperty("passphrase");

    const listed = await repo.listSshConnections("user-ssh-1");
    expect(listed).toHaveLength(1);
    expect(listed[0]?.host).toBe("203.0.113.42");

    const withSecret = await repo.getSshConnectionWithSecret("user-ssh-1", created.id);
    expect(withSecret?.secret).toContain("SECRET_KEY_MATERIAL");
    expect(withSecret?.passphrase).toBe("key-passphrase-value");

    const updated = await repo.updateSshConnection("user-ssh-1", created.id, {
      name: "Production EU Node v2",
      port: 22,
    });
    expect(updated?.name).toBe("Production EU Node v2");
    expect(updated?.port).toBe(22);

    const afterRun = await repo.recordSshConnectionRun("user-ssh-1", created.id, {
      lastStatus: "success",
      lastAction: "install",
      lastMessage: "Installed OK",
      lastOutput: "Agent started cleanly",
    });
    expect(afterRun?.lastStatus).toBe("success");
    expect(afterRun?.lastAction).toBe("install");
    expect(afterRun?.lastMessage).toBe("Installed OK");

    const isolatedOtherUser = await repo.getSshConnection("other-user", created.id);
    expect(isolatedOtherUser).toBeUndefined();

    expect(await repo.deleteSshConnection("user-ssh-1", created.id)).toBe(true);
    expect(await repo.listSshConnections("user-ssh-1")).toHaveLength(0);
  });
});
