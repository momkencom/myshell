import { describe, expect, it } from "vitest";
import {
  APPROVAL_TOKEN_MAX_TTL_MS,
  hashAgentTokenForApproval,
  signApprovalToken,
  verifyApprovalToken,
} from "./approval-token.js";

describe("short-lived signed approval tokens", () => {
  const tokenHash = hashAgentTokenForApproval("msh_dev_test_device_secret_token_123456");

  it("verifies a validly signed approval token bound to device, tool, and plugin action", () => {
    const now = Date.now();
    const token = signApprovalToken(tokenHash, {
      approvalId: "apr-plg-1234",
      deviceId: "dev_1",
      toolName: "plugin.invoke",
      pluginId: "plg_hexstrike",
      pluginAction: "invoke",
      pluginToolName: "nmap_scan",
      nowMs: now,
    });
    const replay = new Set<string>();
    const ok = verifyApprovalToken(
      tokenHash,
      token,
      {
        deviceId: "dev_1",
        toolName: "plugin.invoke",
        pluginId: "plg_hexstrike",
        pluginAction: "invoke",
        pluginToolName: "nmap_scan",
        nowMs: now + 5_000,
      },
      replay,
    );
    expect(ok.valid).toBe(true);
    expect(ok.approvalId).toBe("apr-plg-1234");

    // Replaying the exact same token nonce must be rejected.
    const replayed = verifyApprovalToken(
      tokenHash,
      token,
      {
        deviceId: "dev_1",
        toolName: "plugin.invoke",
        pluginId: "plg_hexstrike",
        pluginAction: "invoke",
        pluginToolName: "nmap_scan",
        nowMs: now + 6_000,
      },
      replay,
    );
    expect(replayed.valid).toBe(false);
    expect(replayed.reason).toBe("approval-token-replayed");
  });

  it("rejects mismatched device, tool, plugin, action, or tool name bindings", () => {
    const now = Date.now();
    const token = signApprovalToken(tokenHash, {
      approvalId: "apr-plg-bind",
      deviceId: "dev_1",
      toolName: "plugin.invoke",
      pluginId: "plg_a",
      pluginAction: "invoke",
      pluginToolName: "scan_a",
      nowMs: now,
    });
    const base = {
      deviceId: "dev_1",
      toolName: "plugin.invoke",
      pluginId: "plg_a",
      pluginAction: "invoke",
      pluginToolName: "scan_a",
      nowMs: now,
    };
    expect(verifyApprovalToken(tokenHash, token, { ...base, deviceId: "dev_2" }).reason).toBe(
      "approval-token-device-mismatch",
    );
    expect(verifyApprovalToken(tokenHash, token, { ...base, toolName: "plugin.install" }).reason).toBe(
      "approval-token-tool-mismatch",
    );
    expect(verifyApprovalToken(tokenHash, token, { ...base, pluginId: "plg_b" }).reason).toBe(
      "approval-token-plugin-mismatch",
    );
    expect(verifyApprovalToken(tokenHash, token, { ...base, pluginAction: "install" }).reason).toBe(
      "approval-token-action-mismatch",
    );
    expect(verifyApprovalToken(tokenHash, token, { ...base, pluginToolName: "scan_b" }).reason).toBe(
      "approval-token-plugin-tool-mismatch",
    );
  });

  it("rejects tampered signatures, wrong keys, and expired tokens", () => {
    const now = Date.now();
    const token = signApprovalToken(tokenHash, {
      approvalId: "apr-plg-exp",
      deviceId: "dev_1",
      toolName: "plugin.install",
      pluginId: "plg_1",
      pluginAction: "install",
      nowMs: now,
      ttlMs: 30_000,
    });
    const expected = {
      deviceId: "dev_1",
      toolName: "plugin.install",
      pluginId: "plg_1",
      pluginAction: "install",
      nowMs: now,
    };
    const otherKey = hashAgentTokenForApproval("msh_dev_rotated_other_secret_token_999999");
    expect(verifyApprovalToken(otherKey, token, expected).reason).toBe(
      "approval-token-invalid-signature",
    );
    const [payloadSeg, sigSeg = ""] = token.split(".");
    const flipIdx = Math.floor(sigSeg.length / 2);
    const flippedChar = sigSeg[flipIdx] === "a" ? "b" : "a";
    const tampered = `${payloadSeg}.${sigSeg.slice(0, flipIdx)}${flippedChar}${sigSeg.slice(flipIdx + 1)}`;
    expect(verifyApprovalToken(tokenHash, tampered, expected).reason).toBe(
      "approval-token-invalid-signature",
    );
    expect(
      verifyApprovalToken(tokenHash, token, { ...expected, nowMs: now + 31_000 }).reason,
    ).toBe("approval-token-expired");

    const capped = signApprovalToken(tokenHash, {
      approvalId: "apr-cap",
      deviceId: "dev_1",
      toolName: "plugin.install",
      nowMs: now,
      ttlMs: APPROVAL_TOKEN_MAX_TTL_MS * 10,
    });
    expect(
      verifyApprovalToken(tokenHash, capped, {
        deviceId: "dev_1",
        toolName: "plugin.install",
        nowMs: now + APPROVAL_TOKEN_MAX_TTL_MS + 1_000,
      }).reason,
    ).toBe("approval-token-expired");
  });
});
