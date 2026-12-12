import crypto from "node:crypto";
import { and, count, desc, eq, ilike, or, sql } from "drizzle-orm";
import type {
  ApprovalRequestRecord,
  ApprovalStatus,
  AuditDecision,
  AuditEventRecord,
  DeviceMode,
  DevicePolicyConfig,
  DeviceRecord,
  DeviceStatus,
  JobRecord,
  JobStatus,
  LifecycleState,
  McpClientTokenRecord,
  McpGroupStatus,
  McpToolGroupRecord,
  OperationRisk,
  PairingSessionRecord,
  PairingStatus,
  Platform,
} from "@myshell/contracts";
import { db } from "../../../src/db/index.js";
import {
  approvalRequests,
  auditEvents,
  deviceCredentials,
  devices,
  jobs,
  mcpTokens,
  mcpToolGroups,
  oauthClients,
  oauthCodes,
  pairingSessions,
} from "../../../src/db/schema.js";
import { getOrCreateUser } from "../../../src/db/users.js";

function minutesAgo(mins: number): string {
  return new Date(Date.now() - mins * 60_000).toISOString();
}

function minutesFromNow(mins: number): string {
  return new Date(Date.now() + mins * 60_000).toISOString();
}

function generateSeedPairingCode(): string {
  const entropy = crypto.randomBytes(10).toString("hex").toUpperCase();
  return `MSH-${entropy.slice(0, 4)}-${entropy.slice(4, 8)}-${entropy.slice(8, 12)}-${entropy.slice(12, 16)}-${entropy.slice(16)}`;
}

function mapDeviceRow(row: typeof devices.$inferSelect): DeviceRecord {
  return {
    id: row.id,
    name: row.name,
    hostname: row.hostname,
    platform: row.platform as Platform,
    status: row.status as DeviceStatus,
    agentVersion: row.agentVersion,
    region: row.region,
    lastHeartbeatAt: row.lastHeartbeatAt,
    enrolledAt: row.enrolledAt,
    activeSessionsCount: row.activeSessionsCount,
    policy: {
      mode: row.policyMode as DeviceMode,
      shellEnabled: row.shellEnabled,
      allowedPaths: row.allowedPaths,
      blockedCommands: row.blockedCommands,
      requireApprovalFor: row.requireApprovalFor,
    },
  };
}

function mapPairingRow(row: typeof pairingSessions.$inferSelect): PairingSessionRecord {
  return {
    id: row.id,
    label: row.label,
    targetPlatform: row.targetPlatform as Platform,
    defaultMode: "read-only",
    shellEnabled: false,
    status: row.status as PairingStatus,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
  };
}

function mapAuditRow(row: typeof auditEvents.$inferSelect): AuditEventRecord {
  const event: AuditEventRecord = {
    id: row.id,
    timestamp: row.timestamp,
    deviceId: row.deviceId,
    deviceName: row.deviceName,
    toolGroup: row.toolGroup,
    action: row.action,
    risk: row.risk as OperationRisk,
    decision: row.decision as AuditDecision,
    reason: row.reason,
    actor: row.actor,
    lifecycleState: row.lifecycleState as LifecycleState,
  };
  if (row.command !== null) event.command = row.command;
  if (row.path !== null) event.path = row.path;
  return event;
}

function mapApprovalRow(row: typeof approvalRequests.$inferSelect): ApprovalRequestRecord {
  const rec: ApprovalRequestRecord = {
    id: row.id,
    createdAt: row.createdAt,
    deviceId: row.deviceId,
    deviceName: row.deviceName,
    toolName: row.toolName,
    risk: row.risk as OperationRisk,
    requestedBy: row.requestedBy,
    status: row.status as ApprovalStatus,
    reason: row.reason,
  };
  if (row.resolvedAt !== null) rec.resolvedAt = row.resolvedAt;
  if (row.command !== null) rec.command = row.command;
  if (row.path !== null) rec.path = row.path;
  return rec;
}

function mapTokenRow(row: typeof mcpTokens.$inferSelect): McpClientTokenRecord {
  const rec: McpClientTokenRecord = {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: row.scopes,
    createdAt: row.createdAt,
    status: row.status as "active" | "revoked",
  };
  if (row.lastUsedAt !== null) rec.lastUsedAt = row.lastUsedAt;
  if (row.revokedAt !== null) rec.revokedAt = row.revokedAt;
  return rec;
}

function mapJobRow(row: typeof jobs.$inferSelect): JobRecord {
  const rec: JobRecord = {
    id: row.id,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deviceId: row.deviceId,
    deviceName: row.deviceName,
    toolName: row.toolName,
    risk: row.risk as OperationRisk,
    status: row.status as JobStatus,
    actor: row.actor,
    summary: row.summary,
  };
  if (row.output !== null) rec.output = row.output;
  return rec;
}

function mapToolGroupRow(row: typeof mcpToolGroups.$inferSelect): McpToolGroupRecord {
  return {
    id: row.groupId,
    name: row.name,
    status: row.status as McpGroupStatus,
    risk: row.risk as OperationRisk,
    toolsCount: row.toolsCount,
    requiresApproval: row.requiresApproval,
  };
}

export function hashMcpToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function hashPairingCode(rawCode: string): string {
  return crypto.createHash("sha256").update(rawCode.trim().toUpperCase()).digest("hex");
}

function throwDbError(label: string, error: unknown): never {
  console.error(`${label}:`, error);
  throw new Error("Database query failed. Please try again later.", { cause: error });
}

export class MyShellPostgresRepository {
  async ensureUserWorkspace(uid: string, email: string, displayName?: string | null): Promise<void> {
    await getOrCreateUser(uid, email, displayName);
    await this.seedUserWorkspaceIfEmpty(uid);
  }

  private async seedUserWorkspaceIfEmpty(userUid: string): Promise<void> {
    try {
      const existingDevices = await db
        .select({ id: devices.id })
        .from(devices)
        .where(eq(devices.userUid, userUid))
        .limit(1);

      const tag = crypto.createHash("sha256").update(userUid).digest("hex").slice(0, 6);

      if (existingDevices.length === 0) {
        const initialDevices: DeviceRecord[] = [
          {
            id: `dev-${tag}-ryd-01`,
            name: "riyadh-prod-edge-01",
            hostname: "ryd-edge-01.internal",
            platform: "linux",
            status: "online",
            agentVersion: "0.4.2",
            region: "me-central-1",
            lastHeartbeatAt: minutesAgo(1),
            enrolledAt: minutesAgo(1440 * 12),
            activeSessionsCount: 2,
            policy: {
              mode: "read-only",
              shellEnabled: false,
              allowedPaths: ["/var/log/nginx", "/srv/apps/status"],
              blockedCommands: ["rm", "shutdown", "reboot", "mkfs", "dd"],
              requireApprovalFor: ["write", "destructive", "privileged"],
            },
          },
          {
            id: `dev-${tag}-mac-02`,
            name: "studio-macbook-pro",
            hostname: "dawood-mbp.local",
            platform: "darwin",
            status: "online",
            agentVersion: "0.4.2",
            region: "local-relay",
            lastHeartbeatAt: minutesAgo(2),
            enrolledAt: minutesAgo(1440 * 7),
            activeSessionsCount: 1,
            policy: {
              mode: "restricted",
              shellEnabled: true,
              allowedPaths: ["/Users/dawood/workspace", "/tmp/myshell-sandbox"],
              blockedCommands: ["rm", "sudo", "diskutil", "shutdown"],
              requireApprovalFor: ["write", "destructive", "privileged"],
            },
          },
          {
            id: `dev-${tag}-win-03`,
            name: "win-build-runner-03",
            hostname: "WIN-CI-03.corp",
            platform: "windows",
            status: "online",
            agentVersion: "0.4.1",
            region: "eu-west-2",
            lastHeartbeatAt: minutesAgo(4),
            enrolledAt: minutesAgo(1440 * 5),
            activeSessionsCount: 0,
            policy: {
              mode: "read-only",
              shellEnabled: false,
              allowedPaths: ["C:/Builds/artifacts", "C:/Logs/iis"],
              blockedCommands: ["format", "shutdown", "del", "reg"],
              requireApprovalFor: ["write", "destructive", "privileged"],
            },
          },
          {
            id: `dev-${tag}-arm-04`,
            name: "staging-arm-worker-04",
            hostname: "arm-stage-04.internal",
            platform: "linux",
            status: "offline",
            agentVersion: "0.4.0",
            region: "me-central-1",
            lastHeartbeatAt: minutesAgo(95),
            enrolledAt: minutesAgo(1440 * 19),
            activeSessionsCount: 0,
            policy: {
              mode: "restricted",
              shellEnabled: false,
              allowedPaths: ["/srv/work", "/opt/staging"],
              blockedCommands: ["rm", "shutdown", "systemctl"],
              requireApprovalFor: ["destructive", "privileged"],
            },
          },
        ];

        for (const d of initialDevices) {
          await this.insertDevice(userUid, d);
        }

        const initialPairing: PairingSessionRecord[] = [
          {
            id: `pair-${tag}-901`,
            code: generateSeedPairingCode(),
            label: "jeddah-k8s-bastion",
            targetPlatform: "linux",
            defaultMode: "read-only",
            shellEnabled: false,
            status: "pending",
            createdAt: minutesAgo(3),
            expiresAt: minutesFromNow(7),
          },
          {
            id: `pair-${tag}-894`,
            code: generateSeedPairingCode(),
            label: "design-mac-mini",
            targetPlatform: "darwin",
            defaultMode: "read-only",
            shellEnabled: false,
            status: "consumed",
            createdAt: minutesAgo(120),
            expiresAt: minutesAgo(110),
          },
        ];

        for (const p of initialPairing) {
          await this.insertPairingSession(userUid, p);
        }

        const initialAudit: AuditEventRecord[] = [
          {
            id: `aud-${tag}-1006`,
            timestamp: minutesAgo(2),
            deviceId: `dev-${tag}-ryd-01`,
            deviceName: "riyadh-prod-edge-01",
            toolGroup: "files",
            action: "files.read_tail",
            risk: "read",
            path: "/var/log/nginx/access.log",
            decision: "permitted",
            reason: "permitted",
            actor: "claude-desktop-mcp",
            lifecycleState: "completed",
          },
          {
            id: `aud-${tag}-1005`,
            timestamp: minutesAgo(6),
            deviceId: `dev-${tag}-ryd-01`,
            deviceName: "riyadh-prod-edge-01",
            toolGroup: "terminal",
            action: "terminal.exec",
            risk: "privileged",
            command: "systemctl restart nginx",
            decision: "denied",
            reason: "read-only",
            actor: "cursor-mcp-client",
            lifecycleState: "rejected",
          },
          {
            id: `aud-${tag}-1004`,
            timestamp: minutesAgo(14),
            deviceId: `dev-${tag}-mac-02`,
            deviceName: "studio-macbook-pro",
            toolGroup: "terminal",
            action: "terminal.exec",
            risk: "destructive",
            command: "rm -rf /Users/dawood/workspace/dist",
            decision: "denied",
            reason: "blocked-command",
            actor: "cli-mcp-agent",
            lifecycleState: "rejected",
          },
          {
            id: `aud-${tag}-1003`,
            timestamp: minutesAgo(23),
            deviceId: `dev-${tag}-mac-02`,
            deviceName: "studio-macbook-pro",
            toolGroup: "files",
            action: "files.write_patch",
            risk: "write",
            path: "/Users/dawood/workspace/README.md",
            decision: "permitted",
            reason: "permitted",
            actor: "claude-desktop-mcp",
            lifecycleState: "completed",
          },
          {
            id: `aud-${tag}-1002`,
            timestamp: minutesAgo(38),
            deviceId: `dev-${tag}-win-03`,
            deviceName: "win-build-runner-03",
            toolGroup: "files",
            action: "files.list_dir",
            risk: "read",
            path: "C:/Windows/System32",
            decision: "denied",
            reason: "path-outside-allowlist",
            actor: "automation-client",
            lifecycleState: "rejected",
          },
        ];

        for (const ev of initialAudit) {
          await this.insertAuditEvent(userUid, ev);
        }

        const initialApprovals: ApprovalRequestRecord[] = [
          {
            id: `apr-${tag}-301`,
            createdAt: minutesAgo(4),
            deviceId: `dev-${tag}-mac-02`,
            deviceName: "studio-macbook-pro",
            toolName: "files.write_patch",
            risk: "write",
            path: "/Users/dawood/workspace/deploy.yaml",
            requestedBy: "claude-desktop-mcp",
            status: "pending",
            reason: "approval-required",
          },
          {
            id: `apr-${tag}-300`,
            createdAt: minutesAgo(35),
            resolvedAt: minutesAgo(33),
            deviceId: `dev-${tag}-mac-02`,
            deviceName: "studio-macbook-pro",
            toolName: "terminal.exec",
            risk: "write",
            command: "npm run typecheck",
            requestedBy: "cursor-mcp-client",
            status: "approved",
            reason: "approval-required",
          },
        ];

        for (const apr of initialApprovals) {
          await this.insertApprovalRequest(userUid, apr);
        }
      }

      const existingJobs = await db
        .select({ id: jobs.id })
        .from(jobs)
        .where(eq(jobs.userUid, userUid))
        .limit(1);

      if (existingJobs.length === 0) {
        const initialJobs: JobRecord[] = [
          {
            id: `job-${tag}-701`,
            createdAt: minutesAgo(8),
            updatedAt: minutesAgo(7),
            deviceId: `dev-${tag}-ryd-01`,
            deviceName: "riyadh-prod-edge-01",
            toolName: "files.read_tail",
            risk: "read",
            status: "completed",
            actor: "claude-desktop-mcp",
            summary: "/var/log/nginx/access.log (120 lines)",
            output: "200 OK upstream=10.0.4.12 [redacted_secrets=0]",
          },
          {
            id: `job-${tag}-702`,
            createdAt: minutesAgo(1),
            updatedAt: minutesAgo(1),
            deviceId: `dev-${tag}-mac-02`,
            deviceName: "studio-macbook-pro",
            toolName: "processes.snapshot",
            risk: "read",
            status: "running",
            actor: "cursor-mcp-client",
            summary: "Collecting process tree & memory limits",
          },
        ];
        for (const job of initialJobs) {
          await this.insertJob(userUid, job);
        }
      }

      const existingGroups = await db
        .select({ id: mcpToolGroups.id })
        .from(mcpToolGroups)
        .where(eq(mcpToolGroups.userUid, userUid))
        .limit(1);

      if (existingGroups.length === 0) {
        const initialToolGroups: McpToolGroupRecord[] = [
          { id: "devices", name: "devices", status: "enabled", risk: "read", toolsCount: 4, requiresApproval: false },
          { id: "files", name: "files", status: "policy-gated", risk: "write", toolsCount: 6, requiresApproval: true },
          { id: "processes", name: "processes", status: "enabled", risk: "read", toolsCount: 3, requiresApproval: false },
          { id: "jobs", name: "jobs", status: "enabled", risk: "read", toolsCount: 4, requiresApproval: false },
          { id: "terminal", name: "terminal", status: "policy-gated", risk: "privileged", toolsCount: 3, requiresApproval: true },
          { id: "browser", name: "browser", status: "policy-gated", risk: "write", toolsCount: 5, requiresApproval: true },
          { id: "desktop", name: "desktop", status: "disabled", risk: "privileged", toolsCount: 4, requiresApproval: true },
          { id: "security", name: "security", status: "enabled", risk: "read", toolsCount: 3, requiresApproval: false },
          { id: "automation", name: "automation", status: "policy-gated", risk: "destructive", toolsCount: 4, requiresApproval: true },
          { id: "transfers", name: "transfers", status: "policy-gated", risk: "write", toolsCount: 2, requiresApproval: true },
        ];
        for (const group of initialToolGroups) {
          await this.upsertToolGroup(userUid, group);
        }
      }
    } catch (error) {
      throwDbError("Workspace seed failed", error);
    }
  }

  async listDevices(
    userUid: string,
    filters?: { platform?: string; mode?: string; status?: string; q?: string },
  ): Promise<DeviceRecord[]> {
    try {
      const conditions = [eq(devices.userUid, userUid)];
      if (filters?.platform && filters.platform !== "all") {
        conditions.push(eq(devices.platform, filters.platform));
      }
      if (filters?.mode && filters.mode !== "all") {
        conditions.push(eq(devices.policyMode, filters.mode));
      }
      if (filters?.status && filters.status !== "all") {
        conditions.push(eq(devices.status, filters.status));
      }
      if (filters?.q && filters.q.trim().length > 0) {
        const pattern = `%${filters.q.trim()}%`;
        const searchCond = or(
          ilike(devices.name, pattern),
          ilike(devices.hostname, pattern),
          ilike(devices.id, pattern),
          ilike(devices.region, pattern),
        );
        if (searchCond) conditions.push(searchCond);
      }

      const rows = await db
        .select()
        .from(devices)
        .where(and(...conditions))
        .orderBy(desc(devices.enrolledAt));
      return rows.map(mapDeviceRow);
    } catch (error) {
      throwDbError("listDevices failed", error);
    }
  }

  async getDevice(userUid: string, id: string): Promise<DeviceRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(devices)
        .where(and(eq(devices.userUid, userUid), eq(devices.id, id)))
        .limit(1);
      return rows[0] ? mapDeviceRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("getDevice failed", error);
    }
  }

  async insertDevice(userUid: string, device: DeviceRecord): Promise<void> {
    try {
      await db.insert(devices).values({
        id: device.id,
        userUid,
        name: device.name,
        hostname: device.hostname,
        platform: device.platform,
        status: device.status,
        agentVersion: device.agentVersion,
        region: device.region,
        lastHeartbeatAt: device.lastHeartbeatAt,
        enrolledAt: device.enrolledAt,
        activeSessionsCount: device.activeSessionsCount,
        policyMode: device.policy.mode,
        shellEnabled: device.policy.shellEnabled,
        allowedPaths: device.policy.allowedPaths,
        blockedCommands: device.policy.blockedCommands,
        requireApprovalFor: device.policy.requireApprovalFor,
      });
    } catch (error) {
      throwDbError("insertDevice failed", error);
    }
  }

  async updateDevicePolicy(
    userUid: string,
    id: string,
    policy: DevicePolicyConfig,
  ): Promise<DeviceRecord | undefined> {
    try {
      const rows = await db
        .update(devices)
        .set({
          policyMode: policy.mode,
          shellEnabled: policy.shellEnabled,
          allowedPaths: policy.allowedPaths,
          blockedCommands: policy.blockedCommands,
          requireApprovalFor: policy.requireApprovalFor,
        })
        .where(and(eq(devices.userUid, userUid), eq(devices.id, id)))
        .returning();
      return rows[0] ? mapDeviceRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("updateDevicePolicy failed", error);
    }
  }

  async revokeDevice(userUid: string, id: string): Promise<DeviceRecord | undefined> {
    try {
      const rows = await db
        .update(devices)
        .set({
          status: "revoked",
          activeSessionsCount: 0,
          policyMode: "read-only",
          shellEnabled: false,
        })
        .where(and(eq(devices.userUid, userUid), eq(devices.id, id)))
        .returning();
      return rows[0] ? mapDeviceRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("revokeDevice failed", error);
    }
  }

  async recordHeartbeat(
    userUid: string,
    id: string,
    nowIso: string,
  ): Promise<DeviceRecord | undefined> {
    try {
      const existing = await this.getDevice(userUid, id);
      if (!existing || existing.status === "revoked") return undefined;

      const rows = await db
        .update(devices)
        .set({ status: "online", lastHeartbeatAt: nowIso })
        .where(and(eq(devices.userUid, userUid), eq(devices.id, id)))
        .returning();
      return rows[0] ? mapDeviceRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("recordHeartbeat failed", error);
    }
  }

  async recordAgentHeartbeatById(id: string, nowIso: string): Promise<DeviceRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(devices)
        .where(eq(devices.id, id))
        .limit(1);
      const existing = rows[0];
      if (!existing || existing.status === "revoked") return undefined;

      const updated = await db
        .update(devices)
        .set({ status: "online", lastHeartbeatAt: nowIso })
        .where(eq(devices.id, id))
        .returning();
      return updated[0] ? mapDeviceRow(updated[0]) : undefined;
    } catch (error) {
      throwDbError("recordAgentHeartbeatById failed", error);
    }
  }

  async deleteDevice(userUid: string, id: string): Promise<boolean> {
    try {
      const rows = await db
        .delete(devices)
        .where(and(eq(devices.userUid, userUid), eq(devices.id, id)))
        .returning({ id: devices.id });
      return rows.length > 0;
    } catch (error) {
      throwDbError("deleteDevice failed", error);
    }
  }

  async listPairingSessions(userUid: string): Promise<PairingSessionRecord[]> {
    try {
      const rows = await db
        .select()
        .from(pairingSessions)
        .where(eq(pairingSessions.userUid, userUid))
        .orderBy(desc(pairingSessions.createdAt));
      return rows.map(mapPairingRow);
    } catch (error) {
      throwDbError("listPairingSessions failed", error);
    }
  }

  async getPairingByCode(
    code: string,
  ): Promise<{ session: PairingSessionRecord; userUid: string } | undefined> {
    try {
      const rows = await db
        .select()
        .from(pairingSessions)
        .where(eq(pairingSessions.codeHash, hashPairingCode(code)))
        .limit(1);
      const row = rows[0];
      return row ? { session: mapPairingRow(row), userUid: row.userUid } : undefined;
    } catch (error) {
      throwDbError("getPairingByCode failed", error);
    }
  }

  async consumePairingByCode(
    code: string,
    consumedAt: string,
  ): Promise<{ session: PairingSessionRecord; userUid: string } | undefined> {
    try {
      const rows = await db
        .update(pairingSessions)
        .set({ status: "consumed" })
        .where(
          and(
            eq(pairingSessions.codeHash, hashPairingCode(code)),
            eq(pairingSessions.status, "pending"),
            sql`${pairingSessions.expiresAt} > ${consumedAt}`,
          ),
        )
        .returning();
      const row = rows[0];
      return row ? { session: mapPairingRow(row), userUid: row.userUid } : undefined;
    } catch (error) {
      throwDbError("consumePairingByCode failed", error);
    }
  }

  async insertPairingSession(userUid: string, session: PairingSessionRecord): Promise<void> {
    try {
      if (!session.code) throw new Error("Pairing code is required when creating a session.");
      await db.insert(pairingSessions).values({
        id: session.id,
        userUid,
        codeHash: hashPairingCode(session.code),
        label: session.label,
        targetPlatform: session.targetPlatform,
        defaultMode: session.defaultMode,
        shellEnabled: session.shellEnabled,
        status: session.status,
        createdAt: session.createdAt,
        expiresAt: session.expiresAt,
      });
    } catch (error) {
      throwDbError("insertPairingSession failed", error);
    }
  }

  async updatePairingStatus(userUid: string, id: string, status: PairingStatus): Promise<void> {
    try {
      await db
        .update(pairingSessions)
        .set({ status })
        .where(and(eq(pairingSessions.userUid, userUid), eq(pairingSessions.id, id)));
    } catch (error) {
      throwDbError("updatePairingStatus failed", error);
    }
  }

  async deletePairingSession(userUid: string, id: string): Promise<boolean> {
    try {
      const rows = await db
        .delete(pairingSessions)
        .where(and(eq(pairingSessions.userUid, userUid), eq(pairingSessions.id, id)))
        .returning({ id: pairingSessions.id });
      return rows.length > 0;
    } catch (error) {
      throwDbError("deletePairingSession failed", error);
    }
  }

  async listAuditEvents(
    userUid: string,
    filters?: { deviceId?: string; decision?: string; risk?: string; limit?: number },
  ): Promise<AuditEventRecord[]> {
    try {
      const conditions = [eq(auditEvents.userUid, userUid)];
      if (filters?.deviceId && filters.deviceId !== "all") {
        conditions.push(eq(auditEvents.deviceId, filters.deviceId));
      }
      if (filters?.decision && filters.decision !== "all") {
        conditions.push(eq(auditEvents.decision, filters.decision));
      }
      if (filters?.risk && filters.risk !== "all") {
        conditions.push(eq(auditEvents.risk, filters.risk));
      }

      const query = db
        .select()
        .from(auditEvents)
        .where(and(...conditions))
        .orderBy(desc(auditEvents.timestamp));

      const rows =
        filters?.limit !== undefined ? await query.limit(filters.limit) : await query;
      return rows.map(mapAuditRow);
    } catch (error) {
      throwDbError("listAuditEvents failed", error);
    }
  }

  async insertAuditEvent(userUid: string, event: AuditEventRecord): Promise<void> {
    try {
      await db.insert(auditEvents).values({
        id: event.id,
        userUid,
        timestamp: event.timestamp,
        deviceId: event.deviceId,
        deviceName: event.deviceName,
        toolGroup: event.toolGroup,
        action: event.action,
        risk: event.risk,
        command: event.command ?? null,
        path: event.path ?? null,
        decision: event.decision,
        reason: event.reason,
        actor: event.actor,
        lifecycleState: event.lifecycleState,
      });
    } catch (error) {
      throwDbError("insertAuditEvent failed", error);
    }
  }

  async countAuditEvents(userUid: string): Promise<number> {
    try {
      const rows = await db
        .select({ value: count() })
        .from(auditEvents)
        .where(eq(auditEvents.userUid, userUid));
      return rows[0]?.value ?? 0;
    } catch (error) {
      throwDbError("countAuditEvents failed", error);
    }
  }

  async listApprovalRequests(userUid: string, status?: string): Promise<ApprovalRequestRecord[]> {
    try {
      const conditions = [eq(approvalRequests.userUid, userUid)];
      if (status && status !== "all") {
        conditions.push(eq(approvalRequests.status, status));
      }
      const rows = await db
        .select()
        .from(approvalRequests)
        .where(and(...conditions))
        .orderBy(desc(approvalRequests.createdAt));
      return rows.map(mapApprovalRow);
    } catch (error) {
      throwDbError("listApprovalRequests failed", error);
    }
  }

  async getApprovalRequest(
    userUid: string,
    id: string,
  ): Promise<ApprovalRequestRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(approvalRequests)
        .where(and(eq(approvalRequests.userUid, userUid), eq(approvalRequests.id, id)))
        .limit(1);
      return rows[0] ? mapApprovalRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("getApprovalRequest failed", error);
    }
  }

  async insertApprovalRequest(userUid: string, req: ApprovalRequestRecord): Promise<void> {
    try {
      await db.insert(approvalRequests).values({
        id: req.id,
        userUid,
        createdAt: req.createdAt,
        resolvedAt: req.resolvedAt ?? null,
        deviceId: req.deviceId,
        deviceName: req.deviceName,
        toolName: req.toolName,
        risk: req.risk,
        command: req.command ?? null,
        path: req.path ?? null,
        requestedBy: req.requestedBy,
        status: req.status,
        reason: req.reason,
      });
    } catch (error) {
      throwDbError("insertApprovalRequest failed", error);
    }
  }

  async resolveApprovalRequest(
    userUid: string,
    id: string,
    status: "approved" | "rejected",
  ): Promise<ApprovalRequestRecord | undefined> {
    try {
      const now = new Date().toISOString();
      const rows = await db
        .update(approvalRequests)
        .set({ status, resolvedAt: now })
        .where(
          and(
            eq(approvalRequests.userUid, userUid),
            eq(approvalRequests.id, id),
            eq(approvalRequests.status, "pending"),
          ),
        )
        .returning();
      return rows[0] ? mapApprovalRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("resolveApprovalRequest failed", error);
    }
  }

  async listMcpTokens(userUid: string): Promise<McpClientTokenRecord[]> {
    try {
      const rows = await db
        .select()
        .from(mcpTokens)
        .where(eq(mcpTokens.userUid, userUid))
        .orderBy(desc(mcpTokens.createdAt));
      return rows.map(mapTokenRow);
    } catch (error) {
      throwDbError("listMcpTokens failed", error);
    }
  }

  async insertMcpToken(
    userUid: string,
    token: McpClientTokenRecord,
    tokenHash: string,
  ): Promise<void> {
    try {
      await db.insert(mcpTokens).values({
        id: token.id,
        userUid,
        name: token.name,
        prefix: token.prefix,
        tokenHash,
        scopes: token.scopes,
        createdAt: token.createdAt,
        lastUsedAt: token.lastUsedAt ?? null,
        revokedAt: token.revokedAt ?? null,
        status: token.status,
      });
    } catch (error) {
      throwDbError("insertMcpToken failed", error);
    }
  }

  async verifyMcpTokenHash(
    tokenHash: string,
  ): Promise<{ token: McpClientTokenRecord; userUid: string } | undefined> {
    try {
      const rows = await db
        .select()
        .from(mcpTokens)
        .where(and(eq(mcpTokens.tokenHash, tokenHash), eq(mcpTokens.status, "active")))
        .limit(1);
      const row = rows[0];
      if (!row) return undefined;

      const now = new Date().toISOString();
      await db
        .update(mcpTokens)
        .set({ lastUsedAt: now })
        .where(eq(mcpTokens.id, row.id));

      return {
        token: mapTokenRow({ ...row, lastUsedAt: now }),
        userUid: row.userUid,
      };
    } catch (error) {
      throwDbError("verifyMcpTokenHash failed", error);
    }
  }

  async revokeMcpToken(userUid: string, id: string): Promise<McpClientTokenRecord | undefined> {
    try {
      const now = new Date().toISOString();
      const rows = await db
        .update(mcpTokens)
        .set({ status: "revoked", revokedAt: now })
        .where(and(eq(mcpTokens.userUid, userUid), eq(mcpTokens.id, id)))
        .returning();
      return rows[0] ? mapTokenRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("revokeMcpToken failed", error);
    }
  }

  async listJobs(
    userUid: string,
    filters?: { deviceId?: string; status?: string },
  ): Promise<JobRecord[]> {
    try {
      const conditions = [eq(jobs.userUid, userUid)];
      if (filters?.deviceId && filters.deviceId !== "all") {
        conditions.push(eq(jobs.deviceId, filters.deviceId));
      }
      if (filters?.status && filters.status !== "all") {
        conditions.push(eq(jobs.status, filters.status));
      }
      const rows = await db
        .select()
        .from(jobs)
        .where(and(...conditions))
        .orderBy(desc(jobs.createdAt));
      return rows.map(mapJobRow);
    } catch (error) {
      throwDbError("listJobs failed", error);
    }
  }

  async getJob(userUid: string, id: string): Promise<JobRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(jobs)
        .where(and(eq(jobs.userUid, userUid), eq(jobs.id, id)))
        .limit(1);
      return rows[0] ? mapJobRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("getJob failed", error);
    }
  }

  async insertJob(userUid: string, job: JobRecord): Promise<void> {
    try {
      await db.insert(jobs).values({
        id: job.id,
        userUid,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        deviceId: job.deviceId,
        deviceName: job.deviceName,
        toolName: job.toolName,
        risk: job.risk,
        status: job.status,
        actor: job.actor,
        summary: job.summary,
        output: job.output ?? null,
      });
    } catch (error) {
      throwDbError("insertJob failed", error);
    }
  }

  async updateJobStatus(
    userUid: string,
    id: string,
    status: JobStatus,
    output?: string,
  ): Promise<JobRecord | undefined> {
    try {
      const now = new Date().toISOString();
      const setData: { status: string; updatedAt: string; output?: string } = {
        status,
        updatedAt: now,
      };
      if (output !== undefined) setData.output = output;

      const rows = await db
        .update(jobs)
        .set(setData)
        .where(and(eq(jobs.userUid, userUid), eq(jobs.id, id)))
        .returning();
      return rows[0] ? mapJobRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("updateJobStatus failed", error);
    }
  }

  async listToolGroups(userUid: string): Promise<McpToolGroupRecord[]> {
    try {
      const rows = await db
        .select()
        .from(mcpToolGroups)
        .where(eq(mcpToolGroups.userUid, userUid))
        .orderBy(mcpToolGroups.groupId);
      return rows.map(mapToolGroupRow);
    } catch (error) {
      throwDbError("listToolGroups failed", error);
    }
  }

  async getToolGroup(
    userUid: string,
    groupId: string,
  ): Promise<McpToolGroupRecord | undefined> {
    try {
      const rows = await db
        .select()
        .from(mcpToolGroups)
        .where(and(eq(mcpToolGroups.userUid, userUid), eq(mcpToolGroups.groupId, groupId)))
        .limit(1);
      return rows[0] ? mapToolGroupRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("getToolGroup failed", error);
    }
  }

  async upsertToolGroup(userUid: string, group: McpToolGroupRecord): Promise<void> {
    try {
      const rowId = `${userUid}:${group.id}`;
      await db
        .insert(mcpToolGroups)
        .values({
          id: rowId,
          userUid,
          groupId: group.id,
          name: group.name,
          status: group.status,
          risk: group.risk,
          toolsCount: group.toolsCount,
          requiresApproval: group.requiresApproval,
        })
        .onConflictDoUpdate({
          target: mcpToolGroups.id,
          set: {
            status: group.status,
            requiresApproval: group.requiresApproval,
          },
        });
    } catch (error) {
      throwDbError("upsertToolGroup failed", error);
    }
  }

  async updateToolGroupStatus(
    userUid: string,
    groupId: string,
    patch: { status?: McpGroupStatus; requiresApproval?: boolean },
  ): Promise<McpToolGroupRecord | undefined> {
    try {
      const existing = await this.getToolGroup(userUid, groupId);
      if (!existing) return undefined;

      const rows = await db
        .update(mcpToolGroups)
        .set({
          status: patch.status ?? existing.status,
          requiresApproval: patch.requiresApproval ?? existing.requiresApproval,
        })
        .where(and(eq(mcpToolGroups.userUid, userUid), eq(mcpToolGroups.groupId, groupId)))
        .returning();
      return rows[0] ? mapToolGroupRow(rows[0]) : undefined;
    } catch (error) {
      throwDbError("updateToolGroupStatus failed", error);
    }
  }

  async saveDeviceCredential(
    userUid: string,
    deviceId: string,
    tokenHash: string,
  ): Promise<void> {
    try {
      const now = new Date().toISOString();
      await db
        .insert(deviceCredentials)
        .values({ deviceId, userUid, tokenHash, createdAt: now })
        .onConflictDoUpdate({
          target: deviceCredentials.deviceId,
          set: { tokenHash, createdAt: now },
        });
    } catch (error) {
      throwDbError("saveDeviceCredential failed", error);
    }
  }

  async verifyDeviceCredentialHash(
    tokenHash: string,
  ): Promise<{ deviceId: string; userUid: string } | undefined> {
    try {
      const rows = await db
        .select({
          deviceId: deviceCredentials.deviceId,
          userUid: deviceCredentials.userUid,
          status: devices.status,
        })
        .from(deviceCredentials)
        .innerJoin(devices, eq(deviceCredentials.deviceId, devices.id))
        .where(eq(deviceCredentials.tokenHash, tokenHash))
        .limit(1);
      const row = rows[0];
      if (!row || row.status === "revoked") return undefined;
      return { deviceId: row.deviceId, userUid: row.userUid };
    } catch (error) {
      throwDbError("verifyDeviceCredentialHash failed", error);
    }
  }

  async registerOAuthClient(input: {
    clientId: string;
    clientName: string;
    redirectUris: string[];
  }): Promise<void> {
    try {
      await db.insert(oauthClients).values({
        clientId: input.clientId,
        clientName: input.clientName,
        redirectUris: input.redirectUris,
        createdAt: new Date().toISOString(),
      });
    } catch (error) {
      throwDbError("registerOAuthClient failed", error);
    }
  }

  async getOAuthClient(
    clientId: string,
  ): Promise<{ clientId: string; clientName: string; redirectUris: string[] } | undefined> {
    try {
      const rows = await db
        .select()
        .from(oauthClients)
        .where(eq(oauthClients.clientId, clientId))
        .limit(1);
      const row = rows[0];
      return row
        ? { clientId: row.clientId, clientName: row.clientName, redirectUris: row.redirectUris }
        : undefined;
    } catch (error) {
      throwDbError("getOAuthClient failed", error);
    }
  }

  async saveOAuthCode(input: {
    code: string;
    clientId: string;
    userUid: string;
    redirectUri: string;
    scopes: string[];
    codeChallenge: string;
    expiresAt: string;
  }): Promise<void> {
    try {
      await db.insert(oauthCodes).values({
        ...input,
        used: false,
      });
    } catch (error) {
      throwDbError("saveOAuthCode failed", error);
    }
  }

  async consumeOAuthCode(code: string): Promise<
    | {
        code: string;
        clientId: string;
        userUid: string;
        redirectUri: string;
        scopes: string[];
        codeChallenge: string;
        expiresAt: string;
      }
    | undefined
  > {
    try {
      const rows = await db
        .update(oauthCodes)
        .set({ used: true })
        .where(and(eq(oauthCodes.code, code), eq(oauthCodes.used, false)))
        .returning();
      const row = rows[0];
      if (!row) return undefined;
      return {
        code: row.code,
        clientId: row.clientId,
        userUid: row.userUid,
        redirectUri: row.redirectUri,
        scopes: row.scopes,
        codeChallenge: row.codeChallenge,
        expiresAt: row.expiresAt,
      };
    } catch (error) {
      throwDbError("consumeOAuthCode failed", error);
    }
  }
}
