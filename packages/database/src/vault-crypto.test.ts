import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "myshell-vault-test-"));
const databasePath = join(directory, "vault.sqlite");
process.env["SQLITE_PATH"] = databasePath;
process.env["MYSHELL_VAULT_KEY"] = "unit-test-master-vault-key-2026";

const {
  decryptSecretValue,
  encryptSecretValue,
  getOrCreateUser,
  maskSecretValue,
  MyShellSqliteRepository,
} = await import("./index.js");

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe("vault-crypto and write-only sqlite guarantees", () => {
  it("fails closed when the persistent vault key is missing", () => {
    const configuredKey = process.env["MYSHELL_VAULT_KEY"];
    delete process.env["MYSHELL_VAULT_KEY"];
    try {
      expect(() => encryptSecretValue("sensitive-value")).toThrow(/MYSHELL_VAULT_KEY/);
    } finally {
      if (configuredKey !== undefined) process.env["MYSHELL_VAULT_KEY"] = configuredKey;
    }
  });

  it("encrypts and decrypts payloads with AES-256-GCM and rejects tampered auth tags", () => {
    const plaintext = "sk-coolify-prod-987654321";
    const encrypted = encryptSecretValue(plaintext);
    expect(encrypted.maskedHint).toBe("••••••••4321");
    expect(encrypted.ciphertext).not.toContain(plaintext);

    const decrypted = decryptSecretValue(encrypted);
    expect(decrypted).toBe(plaintext);

    const tamperedTag = Buffer.from(encrypted.authTag, "base64");
    tamperedTag[0] = (tamperedTag[0] ?? 0) ^ 0xff;
    expect(() =>
      decryptSecretValue({
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        authTag: tamperedTag.toString("base64"),
      }),
    ).toThrow();
  });

  it("masks short and empty secret inputs without leaking raw text", () => {
    expect(maskSecretValue("")).toBe("••••");
    expect(maskSecretValue("abc")).toBe("••••");
    expect(maskSecretValue("abcd")).toBe("••••");
    expect(maskSecretValue("token_9944")).toBe("••••••••9944");
  });

  it("cancels pending approvals when a device enters Full policy and during startup reconciliation", async () => {
    const repo = new MyShellSqliteRepository();
    const uid = "full-policy-approval-test";
    const now = new Date().toISOString();
    await getOrCreateUser(uid, "full-policy@test.local", "Full Policy Test");

    const makeDevice = (id: string, mode: "restricted" | "full") => ({
      id,
      name: id,
      hostname: "test-host",
      platform: "linux" as const,
      status: "online" as const,
      agentVersion: "1.1.2-go",
      region: "test",
      lastHeartbeatAt: now,
      enrolledAt: now,
      activeSessionsCount: 0,
      policy: {
        mode,
        shellEnabled: true,
        allowedPaths: ["/srv/work"],
        blockedCommands: ["rm -rf /"],
        requireApprovalFor: ["write", "destructive", "privileged"] as ("write" | "destructive" | "privileged")[],
      },
    });

    const transitioning = makeDevice("dev-full-transition", "restricted");
    const alreadyFull = makeDevice("dev-full-startup", "full");
    await repo.insertDevice(uid, transitioning);
    await repo.insertDevice(uid, alreadyFull);

    const makeApproval = (id: string, deviceId: string) => ({
      id,
      createdAt: now,
      deviceId,
      deviceName: deviceId,
      toolName: "filesystem.write",
      risk: "write" as const,
      requestedBy: "test-client",
      status: "pending" as const,
      reason: "test pending approval",
    });
    await repo.insertApprovalRequest(uid, makeApproval("apr-full-transition", transitioning.id));
    await repo.insertApprovalRequest(uid, makeApproval("apr-full-startup", alreadyFull.id));

    await repo.updateDevicePolicy(uid, transitioning.id, {
      mode: "full",
      shellEnabled: true,
      allowedPaths: ["/srv/work"],
      blockedCommands: ["rm -rf /"],
      requireApprovalFor: ["write", "destructive", "privileged"],
    });
    await repo.cancelPendingApprovalRequestsForFullPolicyDevices();

    const approvals = await repo.listApprovalRequests(uid);
    expect(approvals.find((request) => request.id === "apr-full-transition")?.status).toBe("cancelled");
    expect(approvals.find((request) => request.id === "apr-full-startup")?.status).toBe("cancelled");
  });

  it("keeps Secrets Vault, Service tokens, and Secret Env Vars write-only in repository responses", async () => {
    const repo = new MyShellSqliteRepository();
    const uid = "vault-test-user";
    await getOrCreateUser(uid, "vault@test.local", "Vault Test User");

    const createdSecret = await repo.createVaultSecret(uid, {
      name: "COOLIFY_API_KEY",
      description: "Coolify API bearer token",
      scope: "service",
      plaintextValue: "sk-live-super-secret-9876",
    });

    expect(createdSecret.version).toBe(1);
    expect(createdSecret.maskedHint).toBe("••••••••9876");
    expect(JSON.stringify(createdSecret)).not.toContain("sk-live-super-secret-9876");

    const listedSecrets = await repo.listVaultSecrets(uid);
    expect(listedSecrets).toHaveLength(1);
    expect(JSON.stringify(listedSecrets)).not.toContain("sk-live-super-secret-9876");
    expect(await repo.resolveVaultSecretPlaintext(uid, createdSecret.id)).toBe(
      "sk-live-super-secret-9876",
    );

    const rotated = await repo.rotateVaultSecret(uid, createdSecret.id, "sk-live-rotated-4321");
    expect(rotated?.version).toBe(2);
    expect(rotated?.maskedHint).toBe("••••••••4321");
    expect(await repo.resolveVaultSecretPlaintext(uid, createdSecret.id)).toBe(
      "sk-live-rotated-4321",
    );

    const svc = await repo.createServiceConnection(uid, {
      name: "Coolify Local",
      kind: "coolify",
      transport: "device-tunnel",
      endpointUrl: "http://127.0.0.1:8000",
      authType: "bearer",
      plaintextToken: "svc-raw-secret-5566",
      aiEnabled: true,
      allowedTools: ["services_invoke"],
    });
    expect(svc.hasToken).toBe(true);
    expect(svc.tokenMasked).toBe("••••••••5566");
    expect(JSON.stringify(svc)).not.toContain("svc-raw-secret-5566");
    expect(await repo.resolveServiceAuthToken(uid, svc.id)).toBe("svc-raw-secret-5566");

    const secretEnv = await repo.upsertEnvVariable(uid, {
      key: "db_password",
      value: "pg-ultra-secret-pw",
      isSecret: true,
      scope: "ai-readable",
      syncDirection: "two-way",
    });
    expect(secretEnv.key).toBe("DB_PASSWORD");
    expect(secretEnv.value).toBe("••••••••");
    const envList = await repo.listEnvVariables(uid);
    expect(JSON.stringify(envList)).not.toContain("pg-ultra-secret-pw");

    const resolvedTarget = await repo.resolveEnvMapForTarget(uid, "dev-01");
    expect(resolvedTarget.find((e) => e.key === "DB_PASSWORD")?.value).toBe("pg-ultra-secret-pw");

    const orphanEnv = await repo.upsertEnvVariable(uid, {
      key: "ORPHANED_SECRET",
      isSecret: true,
      vaultSecretId: "sec-missing-reference",
      scope: "workspace",
      syncDirection: "push-only",
    });
    expect(orphanEnv.value).toBe("••••••••");
    await expect(repo.resolveEnvMapForTarget(uid, "dev-01")).rejects.toThrow(
      "env-vault-secret-not-found",
    );

    const orphanService = await repo.createServiceConnection(uid, {
      name: "Missing Vault Reference",
      kind: "api",
      transport: "device-tunnel",
      endpointUrl: "http://127.0.0.1:8000",
      authType: "bearer",
      vaultSecretId: "sec-missing-reference",
      aiEnabled: false,
      allowedTools: [],
    });
    await expect(repo.resolveServiceAuthToken(uid, orphanService.id)).rejects.toThrow(
      "service-auth-secret-unavailable",
    );
  });
});
