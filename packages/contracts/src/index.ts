export type Platform = "linux" | "windows" | "darwin";
export type DeviceMode = "read-only" | "restricted" | "full";
export type OperationRisk = "read" | "write" | "destructive" | "privileged";

export interface CorrelationEnvelope<T> {
  requestId: string;
  deviceId: string;
  expiresAt: string;
  payload: T;
}

export type DeviceStatus = "online" | "offline" | "revoked";

export interface DevicePolicyConfig {
  mode: DeviceMode;
  shellEnabled: boolean;
  allowedPaths: string[];
  blockedCommands: string[];
  requireApprovalFor: OperationRisk[];
}

export interface DeviceRecord {
  id: string;
  name: string;
  hostname: string;
  platform: Platform;
  status: DeviceStatus;
  agentVersion: string;
  region: string;
  lastHeartbeatAt: string;
  enrolledAt: string;
  activeSessionsCount: number;
  liveTunnelConnected?: boolean;
  policy: DevicePolicyConfig;
}

export type PairingStatus = "pending" | "consumed" | "expired";

export interface PairingSessionRecord {
  id: string;
  code: string;
  label: string;
  targetPlatform: Platform;
  defaultMode: "read-only";
  shellEnabled: false;
  status: PairingStatus;
  createdAt: string;
  expiresAt: string;
}

export type AuditDecision = "permitted" | "denied";
export type LifecycleState = "completed" | "rejected" | "timed-out" | "unknown";

export interface AuditEventRecord {
  id: string;
  timestamp: string;
  deviceId: string;
  deviceName: string;
  toolGroup: string;
  action: string;
  risk: OperationRisk;
  command?: string;
  path?: string;
  decision: AuditDecision;
  reason: string;
  actor: string;
  lifecycleState: LifecycleState;
}

export type McpGroupStatus = "enabled" | "policy-gated" | "disabled";

export interface McpToolGroupRecord {
  id: string;
  name: string;
  status: McpGroupStatus;
  risk: OperationRisk;
  toolsCount: number;
  requiresApproval: boolean;
}

export type ApprovalStatus = "pending" | "approved" | "rejected";

export interface ApprovalExecutionPayload {
  command?: string;
  path?: string;
  content?: string;
  oldText?: string;
  newText?: string;
  query?: string;
  pattern?: string;
  processId?: string;
  url?: string;
  selector?: string;
  text?: string;
  sessionId?: string;
  fullPage?: boolean;
}

export interface ApprovalRequestRecord {
  id: string;
  createdAt: string;
  resolvedAt?: string;
  deviceId: string;
  deviceName: string;
  toolName: string;
  risk: OperationRisk;
  command?: string;
  path?: string;
  jobId?: string;
  payload?: ApprovalExecutionPayload;
  requestedBy: string;
  status: ApprovalStatus;
  reason: string;
}

export interface McpClientTokenRecord {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt?: string;
  revokedAt?: string;
  status: "active" | "revoked";
}

export type JobStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export interface JobRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  deviceId: string;
  deviceName: string;
  toolName: string;
  risk: OperationRisk;
  status: JobStatus;
  actor: string;
  summary: string;
  output?: string;
}

export interface PlatformOverviewResponse {
  totalDevices: number;
  onlineDevices: number;
  readOnlyDevices: number;
  activePairingCodes: number;
  totalAuditEvents: number;
  deniedOperations: number;
  pendingApprovals: number;
  runningJobs: number;
  devices: DeviceRecord[];
  pairingSessions: PairingSessionRecord[];
  recentAuditEvents: AuditEventRecord[];
  mcpToolGroups: McpToolGroupRecord[];
  approvalRequests: ApprovalRequestRecord[];
  mcpTokens: McpClientTokenRecord[];
  jobs: JobRecord[];
}