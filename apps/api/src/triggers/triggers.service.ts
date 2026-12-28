import crypto from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type { AppWebhookTriggerRecord, TriggerDeliveryRecord } from "@myshell/contracts";
import {
  createTriggerDelivery,
  getTriggerDeliveryByEventId,
  getWebhookTriggerWithSecret,
  incrementWebhookTriggerHit,
  listDueRetryTriggerDeliveries,
  listTriggerDeliveries,
  updateTriggerDelivery,
} from "@myshell/database";
import {
  computeRetryDelayMs,
  matchesEventFilter,
  signOutboundWebhookPayload,
  verifyWebhookSignature,
} from "@myshell/security";
import { readResponseTextLimited, validateServiceEndpointUrl } from "../proxy-security.js";
import { fetchDirectService } from "../proxy-transport.js";
import { MyShellStore } from "../store/myshell.store.js";

@Injectable()
export class TriggersService {
  constructor(@Inject(MyShellStore) private readonly store: MyShellStore) {}

  private async dispatchTarget(
    userUid: string,
    trigger: AppWebhookTriggerRecord,
    signingSecret: string,
    delivery: TriggerDeliveryRecord,
    rawBody: string,
  ): Promise<TriggerDeliveryRecord> {
    const attemptCount = delivery.attemptCount + 1;
    const startedMs = Date.now();

    if (trigger.targetType === "none") {
      return (
        updateTriggerDelivery(delivery.id, {
          status: "delivered",
          attemptCount,
          httpStatus: 200,
          latencyMs: Date.now() - startedMs,
          responsePreview: "Accepted (event recorded; no downstream target configured).",
          errorMessage: null,
          nextRetryAt: null,
          deliveredAt: new Date().toISOString(),
        }) ?? delivery
      );
    }

    if (trigger.targetType === "device_job") {
      if (!trigger.targetDeviceId) {
        return (
          updateTriggerDelivery(delivery.id, {
            status: "failed",
            attemptCount,
            latencyMs: Date.now() - startedMs,
            errorMessage: "target-device-id-missing",
            nextRetryAt: null,
          }) ?? delivery
        );
      }
      const action = trigger.targetActionId?.trim() || "processes.snapshot";
      const jobRes = await this.store.createJob(userUid, {
        deviceId: trigger.targetDeviceId,
        toolName: action,
        risk: action === "processes.snapshot" || action === "processes.list" ? "read" : "write",
        summary: `Triggered by ${trigger.name} (${delivery.eventType})`,
        actor: `trigger:${trigger.id}`,
      });
      if (jobRes.error || !jobRes.job) {
        const shouldRetry = attemptCount < trigger.retryMax;
        return (
          updateTriggerDelivery(delivery.id, {
            status: shouldRetry ? "retrying" : "failed",
            attemptCount,
            latencyMs: Date.now() - startedMs,
            errorMessage: jobRes.error ?? "device-job-dispatch-failed",
            nextRetryAt: shouldRetry
              ? new Date(Date.now() + computeRetryDelayMs(attemptCount)).toISOString()
              : null,
          }) ?? delivery
        );
      }
      return (
        updateTriggerDelivery(delivery.id, {
          status: "delivered",
          attemptCount,
          httpStatus: 200,
          latencyMs: Date.now() - startedMs,
          responsePreview: JSON.stringify({ jobId: jobRes.job.id, status: jobRes.job.status }),
          errorMessage: null,
          nextRetryAt: null,
          deliveredAt: new Date().toISOString(),
        }) ?? delivery
      );
    }

    // Outbound webhook target with strict SSRF validation & HMAC signing
    if (!trigger.targetUrl) {
      return (
        updateTriggerDelivery(delivery.id, {
          status: "failed",
          attemptCount,
          latencyMs: Date.now() - startedMs,
          errorMessage: "target-url-missing",
          nextRetryAt: null,
        }) ?? delivery
      );
    }

    const urlCheck = validateServiceEndpointUrl(trigger.targetUrl, "direct-http");
    if (!urlCheck.ok) {
      return (
        updateTriggerDelivery(delivery.id, {
          status: "failed",
          attemptCount,
          latencyMs: Date.now() - startedMs,
          errorMessage: `ssrf-blocked:${urlCheck.error}`,
          nextRetryAt: null,
        }) ?? delivery
      );
    }

    const envelope = JSON.stringify({
      id: delivery.eventId,
      triggerId: trigger.id,
      eventType: delivery.eventType,
      deliveredAt: new Date().toISOString(),
      payloadPreview: delivery.payloadPreview,
    });
    const outBody = rawBody && rawBody.trim().length > 0 ? rawBody : envelope;
    const { signatureHeader, timestampHeader } = signOutboundWebhookPayload(outBody, signingSecret);

    try {
      const res = await fetchDirectService(urlCheck.url.toString(), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-MyShell-Event-Id": delivery.eventId,
          "X-MyShell-Event-Type": delivery.eventType,
          "X-MyShell-Signature": signatureHeader,
          "X-MyShell-Timestamp": timestampHeader,
        },
        body: outBody,
        signal: AbortSignal.timeout(8_000),
        maxResponseBytes: 16 * 1024,
      });
      const respBody = await readResponseTextLimited(res.response, 4096);
      const ok = res.response.status >= 200 && res.response.status < 300;
      if (ok) {
        return (
          updateTriggerDelivery(delivery.id, {
            status: "delivered",
            attemptCount,
            httpStatus: res.response.status,
            latencyMs: Date.now() - startedMs,
            responsePreview: respBody.text.slice(0, 1000),
            errorMessage: null,
            nextRetryAt: null,
            deliveredAt: new Date().toISOString(),
          }) ?? delivery
        );
      }

      const shouldRetry = attemptCount < trigger.retryMax && res.response.status >= 500;
      return (
        updateTriggerDelivery(delivery.id, {
          status: shouldRetry ? "retrying" : "failed",
          attemptCount,
          httpStatus: res.response.status,
          latencyMs: Date.now() - startedMs,
          responsePreview: respBody.text.slice(0, 1000),
          errorMessage: `HTTP ${res.response.status}`,
          nextRetryAt: shouldRetry
            ? new Date(Date.now() + computeRetryDelayMs(attemptCount)).toISOString()
            : null,
        }) ?? delivery
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "webhook-delivery-error";
      const shouldRetry = attemptCount < trigger.retryMax;
      return (
        updateTriggerDelivery(delivery.id, {
          status: shouldRetry ? "retrying" : "failed",
          attemptCount,
          latencyMs: Date.now() - startedMs,
          errorMessage: msg,
          nextRetryAt: shouldRetry
            ? new Date(Date.now() + computeRetryDelayMs(attemptCount)).toISOString()
            : null,
        }) ?? delivery
      );
    }
  }

  async handleInboundWebhook(
    triggerId: string,
    rawBody: string,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const resolved = getWebhookTriggerWithSecret(triggerId);
    if (!resolved) {
      return { status: 404, body: { error: "trigger-not-found" } };
    }
    if (!resolved.trigger.enabled) {
      return { status: 403, body: { error: "trigger-disabled" } };
    }

    const sigCheck = verifyWebhookSignature(rawBody, resolved.signingSecret, headers);
    if (!sigCheck.valid) {
      return { status: 401, body: { error: "invalid-webhook-signature", reason: sigCheck.reason } };
    }

    let parsedPayload: unknown = {};
    try {
      parsedPayload = rawBody.trim() ? JSON.parse(rawBody) : {};
    } catch {
      parsedPayload = { raw: rawBody };
    }

    const headerEventId =
      (typeof headers["x-myshell-event-id"] === "string" ? headers["x-myshell-event-id"] : undefined) ??
      (typeof headers["x-github-delivery"] === "string" ? headers["x-github-delivery"] : undefined);
    const bodyEventId =
      typeof parsedPayload === "object" &&
      parsedPayload !== null &&
      !Array.isArray(parsedPayload) &&
      typeof (parsedPayload as { id?: unknown }).id === "string"
        ? (parsedPayload as { id: string }).id
        : undefined;
    const eventId =
      headerEventId?.trim() ||
      bodyEventId?.trim() ||
      `sha256_${crypto.createHash("sha256").update(rawBody).digest("hex").slice(0, 24)}`;

    const duplicate = getTriggerDeliveryByEventId(resolved.trigger.id, eventId);
    if (duplicate) {
      return {
        status: 200,
        body: { ok: true, deduplicated: true, deliveryId: duplicate.id, status: duplicate.status },
      };
    }

    const eventType =
      (typeof headers["x-github-event"] === "string" ? headers["x-github-event"] : undefined) ??
      resolved.trigger.eventType;

    if (!matchesEventFilter(resolved.trigger.eventFilter, parsedPayload)) {
      const filtered = createTriggerDelivery(resolved.userUid, {
        triggerId: resolved.trigger.id,
        eventId,
        eventType,
        status: "filtered",
        attemptCount: 0,
        payloadPreview: rawBody.slice(0, 1000),
        responsePreview: "Skipped because payload did not match eventFilter.",
      });
      return { status: 200, body: { ok: true, filtered: true, delivery: filtered } };
    }

    incrementWebhookTriggerHit(resolved.trigger.id);
    const pending = createTriggerDelivery(resolved.userUid, {
      triggerId: resolved.trigger.id,
      eventId,
      eventType,
      status: "pending",
      attemptCount: 0,
      payloadPreview: rawBody.slice(0, 1000),
    });

    const delivered = await this.dispatchTarget(
      resolved.userUid,
      resolved.trigger,
      resolved.signingSecret,
      pending,
      rawBody,
    );

    return { status: 200, body: { ok: true, delivery: delivered } };
  }

  async fireTestEvent(
    userUid: string,
    triggerId: string,
    payload?: Record<string, unknown>,
  ): Promise<TriggerDeliveryRecord | null> {
    const resolved = getWebhookTriggerWithSecret(triggerId, userUid);
    if (!resolved) return null;

    const eventId = `test_${crypto.randomUUID().slice(0, 12)}`;
    const bodyObj = payload ?? {
      test: true,
      triggerId: resolved.trigger.id,
      eventType: resolved.trigger.eventType,
      timestamp: new Date().toISOString(),
    };
    const rawBody = JSON.stringify(bodyObj);
    const matches = matchesEventFilter(resolved.trigger.eventFilter, bodyObj);

    incrementWebhookTriggerHit(resolved.trigger.id);
    const created = createTriggerDelivery(userUid, {
      triggerId: resolved.trigger.id,
      eventId,
      eventType: resolved.trigger.eventType,
      status: matches ? "pending" : "filtered",
      attemptCount: 0,
      payloadPreview: rawBody.slice(0, 1000),
      ...(matches ? {} : { responsePreview: "Test payload did not match configured eventFilter." }),
    });

    if (!matches) return created;
    return this.dispatchTarget(
      userUid,
      resolved.trigger,
      resolved.signingSecret,
      created,
      rawBody,
    );
  }

  async retryDelivery(userUid: string, deliveryId: string): Promise<TriggerDeliveryRecord | null> {
    const all = listTriggerDeliveries(userUid, { limit: 300 });
    const delivery = all.find((d) => d.id === deliveryId);
    if (!delivery) return null;
    const resolved = getWebhookTriggerWithSecret(delivery.triggerId, userUid);
    if (!resolved) return null;

    return this.dispatchTarget(
      userUid,
      resolved.trigger,
      resolved.signingSecret,
      delivery,
      delivery.payloadPreview,
    );
  }

  async processDueRetries(): Promise<number> {
    const due = listDueRetryTriggerDeliveries();
    let processed = 0;
    for (const item of due) {
      const resolved = getWebhookTriggerWithSecret(item.triggerId, item.userUid);
      if (!resolved || !resolved.trigger.enabled) continue;
      await this.dispatchTarget(
        item.userUid,
        resolved.trigger,
        resolved.signingSecret,
        item,
        item.payloadPreview,
      );
      processed += 1;
    }
    return processed;
  }
}
