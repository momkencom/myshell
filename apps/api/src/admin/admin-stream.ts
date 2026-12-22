export type AlertSeverity = "warning" | "critical";
export type DeviceAlertKind = "cpu" | "memory" | "disk" | "offline" | "tunnel";
export type OperationalHealth = "operational" | "degraded" | "critical";

export interface DeviceResourceThresholds {
  cpuWarning: number;
  cpuCritical: number;
  memoryWarning: number;
  memoryCritical: number;
  diskWarning: number;
  diskCritical: number;
  heartbeatStaleMs: number;
}

export const DEFAULT_RESOURCE_THRESHOLDS: DeviceResourceThresholds = {
  cpuWarning: 80,
  cpuCritical: 90,
  memoryWarning: 80,
  memoryCritical: 90,
  diskWarning: 80,
  diskCritical: 90,
  heartbeatStaleMs: 120_000,
};

export interface AdminStreamDeviceInput {
  id: string;
  name: string;
  ownerEmail: string;
  status: string;
  lastHeartbeatAt: string;
  liveTunnelConnected: boolean;
  metrics: {
    cpuPercent?: number;
    memoryPercent?: number;
    diskPercent?: number;
  } | null;
}

export interface AdminDeviceResourceAlert {
  id: string;
  deviceId: string;
  deviceName: string;
  ownerEmail: string;
  kind: DeviceAlertKind;
  severity: AlertSeverity;
  value: number | null;
  threshold: number | null;
  message: string;
  detectedAt: string;
}

export interface AdminStreamJobRecord {
  id: string;
  deviceId: string;
  deviceName: string;
  toolName: string;
  risk: string;
  status: string;
  actor: string;
  summary: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminStreamAuditEvent {
  id: string;
  ownerEmail: string;
  timestamp: string;
  deviceId: string;
  deviceName: string;
  toolGroup: string;
  action: string;
  risk: string;
  decision: string;
  reason: string;
  actor: string;
  lifecycleState: string;
}

export interface AdminOperationalStatus {
  health: OperationalHealth;
  liveTunnels: number;
  onlineDevices: number;
  offlineDevices: number;
  totalDevices: number;
  pendingApprovals: number;
  runningJobs: number;
  queuedJobs: number;
  criticalAlerts: number;
  warningAlerts: number;
  uptimeSeconds: number;
  dbSizeBytes: number;
  vaultKeyConfigured: boolean;
  checkedAt: string;
}

export interface AdminStreamSnapshot {
  jobs: AdminStreamJobRecord[];
  alerts: AdminDeviceResourceAlert[];
  status: AdminOperationalStatus;
  auditEvents: AdminStreamAuditEvent[];
  timestamp: string;
}

export function computeDeviceResourceAlerts(
  devices: AdminStreamDeviceInput[],
  thresholds: Partial<DeviceResourceThresholds> = {},
  nowMs: number = Date.now(),
): AdminDeviceResourceAlert[] {
  const cfg: DeviceResourceThresholds = {
    ...DEFAULT_RESOURCE_THRESHOLDS,
    ...thresholds,
  };
  const detectedAt = new Date(nowMs).toISOString();
  const alerts: AdminDeviceResourceAlert[] = [];

  for (const device of devices) {
    if (device.status === "revoked") continue;

    const metrics = device.metrics;
    if (metrics) {
      if (typeof metrics.cpuPercent === "number" && Number.isFinite(metrics.cpuPercent)) {
        if (metrics.cpuPercent >= cfg.cpuCritical) {
          alerts.push({
            id: `${device.id}:cpu:critical`,
            deviceId: device.id,
            deviceName: device.name,
            ownerEmail: device.ownerEmail,
            kind: "cpu",
            severity: "critical",
            value: Math.round(metrics.cpuPercent),
            threshold: cfg.cpuCritical,
            message: `CPU usage critical (${Math.round(metrics.cpuPercent)}%)`,
            detectedAt,
          });
        } else if (metrics.cpuPercent >= cfg.cpuWarning) {
          alerts.push({
            id: `${device.id}:cpu:warning`,
            deviceId: device.id,
            deviceName: device.name,
            ownerEmail: device.ownerEmail,
            kind: "cpu",
            severity: "warning",
            value: Math.round(metrics.cpuPercent),
            threshold: cfg.cpuWarning,
            message: `CPU usage elevated (${Math.round(metrics.cpuPercent)}%)`,
            detectedAt,
          });
        }
      }

      if (typeof metrics.memoryPercent === "number" && Number.isFinite(metrics.memoryPercent)) {
        if (metrics.memoryPercent >= cfg.memoryCritical) {
          alerts.push({
            id: `${device.id}:memory:critical`,
            deviceId: device.id,
            deviceName: device.name,
            ownerEmail: device.ownerEmail,
            kind: "memory",
            severity: "critical",
            value: Math.round(metrics.memoryPercent),
            threshold: cfg.memoryCritical,
            message: `Memory usage critical (${Math.round(metrics.memoryPercent)}%)`,
            detectedAt,
          });
        } else if (metrics.memoryPercent >= cfg.memoryWarning) {
          alerts.push({
            id: `${device.id}:memory:warning`,
            deviceId: device.id,
            deviceName: device.name,
            ownerEmail: device.ownerEmail,
            kind: "memory",
            severity: "warning",
            value: Math.round(metrics.memoryPercent),
            threshold: cfg.memoryWarning,
            message: `Memory usage elevated (${Math.round(metrics.memoryPercent)}%)`,
            detectedAt,
          });
        }
      }

      if (typeof metrics.diskPercent === "number" && Number.isFinite(metrics.diskPercent)) {
        if (metrics.diskPercent >= cfg.diskCritical) {
          alerts.push({
            id: `${device.id}:disk:critical`,
            deviceId: device.id,
            deviceName: device.name,
            ownerEmail: device.ownerEmail,
            kind: "disk",
            severity: "critical",
            value: Math.round(metrics.diskPercent),
            threshold: cfg.diskCritical,
            message: `Disk usage critical (${Math.round(metrics.diskPercent)}%)`,
            detectedAt,
          });
        } else if (metrics.diskPercent >= cfg.diskWarning) {
          alerts.push({
            id: `${device.id}:disk:warning`,
            deviceId: device.id,
            deviceName: device.name,
            ownerEmail: device.ownerEmail,
            kind: "disk",
            severity: "warning",
            value: Math.round(metrics.diskPercent),
            threshold: cfg.diskWarning,
            message: `Disk usage elevated (${Math.round(metrics.diskPercent)}%)`,
            detectedAt,
          });
        }
      }
    }

    const heartbeatMs = Date.parse(device.lastHeartbeatAt);
    const heartbeatStale = Number.isFinite(heartbeatMs)
      ? nowMs - heartbeatMs > cfg.heartbeatStaleMs
      : false;

    if (device.status === "offline") {
      alerts.push({
        id: `${device.id}:offline:warning`,
        deviceId: device.id,
        deviceName: device.name,
        ownerEmail: device.ownerEmail,
        kind: "offline",
        severity: "warning",
        value: null,
        threshold: null,
        message: "Device is offline",
        detectedAt,
      });
    } else if (!device.liveTunnelConnected && heartbeatStale) {
      alerts.push({
        id: `${device.id}:tunnel:warning`,
        deviceId: device.id,
        deviceName: device.name,
        ownerEmail: device.ownerEmail,
        kind: "tunnel",
        severity: "warning",
        value: null,
        threshold: null,
        message: "WebSocket tunnel disconnected with stale heartbeat",
        detectedAt,
      });
    }
  }

  alerts.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === "critical" ? -1 : 1;
    return a.deviceName.localeCompare(b.deviceName);
  });
  return alerts;
}

export function computeOperationalStatus(input: {
  devices: {
    total: number;
    online: number;
    offline: number;
    liveTunnels: number;
  };
  pendingApprovals: number;
  runningJobs: number;
  queuedJobs: number;
  alerts: AdminDeviceResourceAlert[];
  uptimeSeconds: number;
  dbSizeBytes: number;
  vaultKeyConfigured: boolean;
  checkedAt?: string;
}): AdminOperationalStatus {
  const criticalAlerts = input.alerts.filter((a) => a.severity === "critical").length;
  const warningAlerts = input.alerts.filter((a) => a.severity === "warning").length;

  let health: OperationalHealth = "operational";
  if (criticalAlerts > 0 || !input.vaultKeyConfigured) {
    health = "critical";
  } else if (warningAlerts > 0 || input.pendingApprovals > 0 || input.devices.offline > 0) {
    health = "degraded";
  }

  return {
    health,
    liveTunnels: input.devices.liveTunnels,
    onlineDevices: input.devices.online,
    offlineDevices: input.devices.offline,
    totalDevices: input.devices.total,
    pendingApprovals: input.pendingApprovals,
    runningJobs: input.runningJobs,
    queuedJobs: input.queuedJobs,
    criticalAlerts,
    warningAlerts,
    uptimeSeconds: input.uptimeSeconds,
    dbSizeBytes: input.dbSizeBytes,
    vaultKeyConfigured: input.vaultKeyConfigured,
    checkedAt: input.checkedAt ?? new Date().toISOString(),
  };
}

export function diffAuditEvents(
  previousIds: Set<string>,
  nextEvents: AdminStreamAuditEvent[],
): AdminStreamAuditEvent[] {
  return nextEvents.filter((event) => !previousIds.has(event.id));
}

export function jobsSignature(jobs: AdminStreamJobRecord[]): string {
  return jobs
    .map((j) => `${j.id}:${j.status}:${j.updatedAt}`)
    .join("|");
}

export function alertsSignature(alerts: AdminDeviceResourceAlert[]): string {
  return alerts
    .map((a) => `${a.id}:${a.value ?? ""}:${a.severity}`)
    .join("|");
}

export function statusSignature(status: AdminOperationalStatus): string {
  return [
    status.health,
    status.liveTunnels,
    status.onlineDevices,
    status.offlineDevices,
    status.totalDevices,
    status.pendingApprovals,
    status.runningJobs,
    status.queuedJobs,
    status.criticalAlerts,
    status.warningAlerts,
    status.vaultKeyConfigured ? 1 : 0,
  ].join(":");
}
