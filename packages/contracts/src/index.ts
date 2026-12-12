export type Platform = "linux" | "windows" | "darwin";
export type DeviceMode = "read-only" | "restricted" | "full";
export type OperationRisk = "read" | "write" | "destructive" | "privileged";
export interface CorrelationEnvelope<T> { requestId: string; deviceId: string; expiresAt: string; payload: T; }