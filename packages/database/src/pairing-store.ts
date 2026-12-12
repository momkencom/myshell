import { timingSafeEqual } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import {
  auditEvents,
  deviceCredentials,
  devicePolicies,
  devices,
  memberships,
  pairingSessions,
} from "./schema.js";
import type { PairingStore } from "../../security/src/pairing-lifecycle.js";
import * as schema from "./schema.js";

type Schema = typeof schema;

/** Compare fixed-length hexadecimal digests without data-dependent early exit. */
export function constantTimeDigestEqual(expected: string, candidate: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(expected) || !/^[a-f0-9]{64}$/.test(candidate)) return false;
  return timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(candidate, "hex"));
}

export function createPostgresPairingStore(db: NodePgDatabase<Schema>): PairingStore {
  return {
    async createSession(input) {
      const [membership] = await db
        .select({ role: memberships.role })
        .from(memberships)
        .where(and(
          eq(memberships.organizationId, input.organizationId),
          eq(memberships.userId, input.createdByUserId),
        ))
        .limit(1);

      if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
        throw new Error("Organization administrator access is required to create a pairing session.");
      }

      const [created] = await db
        .insert(pairingSessions)
        .values({
          organizationId: input.organizationId,
          createdByUserId: input.createdByUserId,
          codeHash: input.codeHash,
          expiresAt: input.expiresAt,
        })
        .returning({ id: pairingSessions.id, expiresAt: pairingSessions.expiresAt });

      if (!created) throw new Error("Pairing session could not be created.");
      return created;
    },

    async consumeAndEnroll(input) {
      return db.transaction(async (tx) => {
        const [session] = await tx
          .select()
          .from(pairingSessions)
          .where(and(
            eq(pairingSessions.id, input.sessionId),
            eq(pairingSessions.organizationId, input.organizationId),
          ))
          .for("update")
          .limit(1);

        if (!session || session.consumedAt) return { status: "invalid" as const };
        if (session.expiresAt.getTime() <= input.now.getTime()) return { status: "expired" as const };
        if (session.failedAttempts >= input.maxAttempts) return { status: "locked" as const };

        if (!constantTimeDigestEqual(session.codeHash, input.codeHash)) {
          const nextAttempts = session.failedAttempts + 1;
          await tx
            .update(pairingSessions)
            .set({ failedAttempts: nextAttempts })
            .where(and(
              eq(pairingSessions.id, session.id),
              isNull(pairingSessions.consumedAt),
            ));
          return nextAttempts >= input.maxAttempts
            ? { status: "locked" as const }
            : { status: "invalid" as const };
        }

        const [consumed] = await tx
          .update(pairingSessions)
          .set({ consumedAt: input.now })
          .where(and(
            eq(pairingSessions.id, session.id),
            eq(pairingSessions.organizationId, input.organizationId),
            isNull(pairingSessions.consumedAt),
            gt(pairingSessions.expiresAt, input.now),
          ))
          .returning({ id: pairingSessions.id });

        if (!consumed) return { status: "invalid" as const };

        const [device] = await tx
          .insert(devices)
          .values({
            organizationId: input.organizationId,
            name: input.deviceName,
            platform: input.platform,
            status: "pending",
          })
          .returning({ id: devices.id });

        if (!device) throw new Error("Device enrollment failed.");

        await tx.insert(devicePolicies).values({
          deviceId: device.id,
          mode: "read-only",
          shellEnabled: false,
          allowedPaths: [],
          blockedCommands: ["rm", "rmdir", "shutdown", "reboot"],
          requireApprovalFor: ["write", "destructive", "privileged"],
        });

        await tx.insert(deviceCredentials).values({
          deviceId: device.id,
          tokenHash: input.credentialHash,
        });

        await tx.insert(auditEvents).values({
          organizationId: input.organizationId,
          actorUserId: session.createdByUserId,
          deviceId: device.id,
          eventType: "device.paired",
          decision: "allowed",
          metadata: {
            pairingSessionId: session.id,
            platform: input.platform,
            // Never include the submitted pairing code or device credential.
          },
        });

        return { status: "consumed" as const, deviceId: device.id };
      });
    },
  };
}
