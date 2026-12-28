import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  computeRetryDelayMs,
  matchesEventFilter,
  signOutboundWebhookPayload,
  verifyWebhookSignature,
} from "./trigger-engine.js";

describe("trigger-engine", () => {
  it("verifies MyShell/GitHub sha256 signatures timing-safely", () => {
    const secret = "whsec_test_secret_123456";
    const body = JSON.stringify({ event: "push", repo: "myshell/core" });
    const sig = `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`;

    expect(verifyWebhookSignature(body, secret, { "x-hub-signature-256": sig })).toEqual({
      valid: true,
      scheme: "github-sha256",
    });

    expect(
      verifyWebhookSignature(body, secret, { "x-myshell-signature-256": "sha256=deadbeef" }).valid,
    ).toBe(false);
  });

  it("signs and verifies Stripe/MyShell t=...,v1=... outbound webhook payloads", () => {
    const secret = "outbound_sec_789";
    const body = JSON.stringify({ id: "evt_1", type: "device.offline" });
    const { signatureHeader } = signOutboundWebhookPayload(body, secret, 1_700_000_000);
    expect(
      verifyWebhookSignature(body, secret, { "stripe-signature": signatureHeader }),
    ).toEqual({
      valid: true,
      scheme: "stripe-v1",
    });
  });

  it("evaluates dot-path and operator event filters", () => {
    const payload = {
      action: "opened",
      repository: { full_name: "acme/infra", private: true },
      labels: "urgent-prod",
    };
    expect(
      matchesEventFilter(
        {
          action: { in: ["opened", "reopened"] },
          "repository.private": true,
          labels: { contains: "urgent" },
        },
        payload,
      ),
    ).toBe(true);

    expect(
      matchesEventFilter({ "repository.private": false }, payload),
    ).toBe(false);
  });

  it("computes bounded exponential retry delays", () => {
    expect(computeRetryDelayMs(1, 1000, 10000)).toBe(1000);
    expect(computeRetryDelayMs(2, 1000, 10000)).toBe(2000);
    expect(computeRetryDelayMs(3, 1000, 10000)).toBe(4000);
    expect(computeRetryDelayMs(10, 1000, 10000)).toBe(10000);
  });
});
