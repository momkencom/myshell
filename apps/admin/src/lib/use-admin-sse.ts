"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AdminDeviceResourceAlert,
  AdminOperationalStatus,
  AdminStreamAuditEvent,
  AdminStreamJobRecord,
  AdminStreamSnapshot,
} from "@/lib/admin-types";
import { computeReconnectDelayMs } from "@/lib/sse-backoff";

export type AdminSseConnectionState =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected"
  | "paused";

export interface UseAdminEventStreamOptions {
  enabled: boolean;
  onAuditEvents?: (events: AdminStreamAuditEvent[]) => void;
  onResourceAlerts?: (alerts: AdminDeviceResourceAlert[]) => void;
}

export interface AdminEventStreamValue {
  connectionState: AdminSseConnectionState;
  attempt: number;
  nextRetryMs: number | null;
  lastEventAt: string | null;
  jobs: AdminStreamJobRecord[];
  alerts: AdminDeviceResourceAlert[];
  status: AdminOperationalStatus | null;
  auditEvents: AdminStreamAuditEvent[];
  unreadAuditCount: number;
  clearUnreadAudit: () => void;
  paused: boolean;
  setPaused: (paused: boolean) => void;
  reconnectNow: () => void;
  hasSnapshot: boolean;
}

export function useAdminEventStream(options: UseAdminEventStreamOptions): AdminEventStreamValue {
  const { enabled, onAuditEvents, onResourceAlerts } = options;

  const [paused, setPaused] = useState(false);
  const [connectNonce, setConnectNonce] = useState(0);
  const [connectionState, setConnectionState] = useState<AdminSseConnectionState>(
    enabled ? "connecting" : "disconnected",
  );
  const [attempt, setAttempt] = useState(0);
  const [nextRetryMs, setNextRetryMs] = useState<number | null>(null);
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);
  const [hasSnapshot, setHasSnapshot] = useState(false);
  const [jobs, setJobs] = useState<AdminStreamJobRecord[]>([]);
  const [alerts, setAlerts] = useState<AdminDeviceResourceAlert[]>([]);
  const [status, setStatus] = useState<AdminOperationalStatus | null>(null);
  const [auditEvents, setAuditEvents] = useState<AdminStreamAuditEvent[]>([]);
  const [unreadAuditCount, setUnreadAuditCount] = useState(0);

  const onAuditRef = useRef(onAuditEvents);
  const onAlertsRef = useRef(onResourceAlerts);
  const attemptRef = useRef(0);
  const prevAlertIdsRef = useRef<Set<string>>(new Set());
  const initializedAlertsRef = useRef(false);

  useEffect(() => {
    onAuditRef.current = onAuditEvents;
  }, [onAuditEvents]);

  useEffect(() => {
    onAlertsRef.current = onResourceAlerts;
  }, [onResourceAlerts]);

  const clearUnreadAudit = useCallback(() => {
    setUnreadAuditCount(0);
  }, []);

  const reconnectNow = useCallback(() => {
    attemptRef.current = 0;
    setAttempt(0);
    setNextRetryMs(null);
    setPaused(false);
    setConnectNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!enabled) {
      setConnectionState("disconnected");
      setNextRetryMs(null);
      setAttempt(0);
      attemptRef.current = 0;
      initializedAlertsRef.current = false;
      prevAlertIdsRef.current = new Set();
      return;
    }

    if (paused) {
      setConnectionState("paused");
      setNextRetryMs(null);
      return;
    }

    let disposed = false;
    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const clearRetry = () => {
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const connect = () => {
      if (disposed) return;
      clearRetry();
      setConnectionState(attemptRef.current > 0 ? "reconnecting" : "connecting");

      const es = new EventSource("/v1/admin/events/stream", { withCredentials: true });
      source = es;

      const markConnected = (ts?: string) => {
        attemptRef.current = 0;
        setAttempt(0);
        setNextRetryMs(null);
        setConnectionState("connected");
        setLastEventAt(ts ?? new Date().toISOString());
      };

      const processAlerts = (nextAlerts: AdminDeviceResourceAlert[]) => {
        setAlerts(nextAlerts);
        const nextIds = new Set(nextAlerts.map((a) => a.id));
        if (initializedAlertsRef.current) {
          const fresh = nextAlerts.filter((a) => !prevAlertIdsRef.current.has(a.id));
          if (fresh.length > 0) {
            onAlertsRef.current?.(fresh);
          }
        } else {
          initializedAlertsRef.current = true;
        }
        prevAlertIdsRef.current = nextIds;
      };

      es.onopen = () => {
        if (disposed) return;
        markConnected();
      };

      es.addEventListener("snapshot", (event) => {
        if (disposed) return;
        try {
          const payload = JSON.parse((event as MessageEvent<string>).data) as AdminStreamSnapshot;
          setJobs(Array.isArray(payload.jobs) ? payload.jobs : []);
          processAlerts(Array.isArray(payload.alerts) ? payload.alerts : []);
          setStatus(payload.status ?? null);
          setAuditEvents(Array.isArray(payload.auditEvents) ? payload.auditEvents : []);
          setHasSnapshot(true);
          markConnected(payload.timestamp);
        } catch {
          // ignore malformed snapshot
        }
      });

      es.addEventListener("jobs_update", (event) => {
        if (disposed) return;
        try {
          const payload = JSON.parse((event as MessageEvent<string>).data) as {
            jobs?: AdminStreamJobRecord[];
            timestamp?: string;
          };
          if (Array.isArray(payload.jobs)) setJobs(payload.jobs);
          setLastEventAt(payload.timestamp ?? new Date().toISOString());
        } catch {
          // ignore malformed event
        }
      });

      es.addEventListener("resource_alert", (event) => {
        if (disposed) return;
        try {
          const payload = JSON.parse((event as MessageEvent<string>).data) as {
            alerts?: AdminDeviceResourceAlert[];
            timestamp?: string;
          };
          if (Array.isArray(payload.alerts)) processAlerts(payload.alerts);
          setLastEventAt(payload.timestamp ?? new Date().toISOString());
        } catch {
          // ignore malformed event
        }
      });

      es.addEventListener("status_update", (event) => {
        if (disposed) return;
        try {
          const payload = JSON.parse((event as MessageEvent<string>).data) as {
            status?: AdminOperationalStatus;
            timestamp?: string;
          };
          if (payload.status) setStatus(payload.status);
          setLastEventAt(payload.timestamp ?? new Date().toISOString());
        } catch {
          // ignore malformed event
        }
      });

      es.addEventListener("audit_event", (event) => {
        if (disposed) return;
        try {
          const payload = JSON.parse((event as MessageEvent<string>).data) as {
            events?: AdminStreamAuditEvent[];
            auditEvents?: AdminStreamAuditEvent[];
            timestamp?: string;
          };
          if (Array.isArray(payload.auditEvents)) {
            setAuditEvents(payload.auditEvents);
          } else if (Array.isArray(payload.events) && payload.events.length > 0) {
            setAuditEvents((prev) => {
              const seen = new Set(prev.map((p) => p.id));
              const merged = [...payload.events!.filter((e) => !seen.has(e.id)), ...prev];
              return merged.slice(0, 50);
            });
          }
          if (Array.isArray(payload.events) && payload.events.length > 0) {
            setUnreadAuditCount((c) => c + payload.events!.length);
            onAuditRef.current?.(payload.events);
          }
          setLastEventAt(payload.timestamp ?? new Date().toISOString());
        } catch {
          // ignore malformed event
        }
      });

      es.onerror = () => {
        if (disposed) return;
        // Explicitly close native EventSource so we control exponential backoff timing
        es.close();
        if (source === es) source = null;

        const currentAttempt = attemptRef.current;
        const delayMs = computeReconnectDelayMs(currentAttempt);
        attemptRef.current = currentAttempt + 1;
        setAttempt(currentAttempt + 1);
        setNextRetryMs(delayMs);
        setConnectionState("reconnecting");

        retryTimer = setTimeout(() => {
          connect();
        }, delayMs);
      };
    };

    connect();

    return () => {
      disposed = true;
      clearRetry();
      if (source) {
        source.close();
        source = null;
      }
    };
  }, [enabled, paused, connectNonce]);

  return {
    connectionState,
    attempt,
    nextRetryMs,
    lastEventAt,
    jobs,
    alerts,
    status,
    auditEvents,
    unreadAuditCount,
    clearUnreadAudit,
    paused,
    setPaused,
    reconnectNow,
    hasSnapshot,
  };
}
