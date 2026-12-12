export interface LivenessStatus {
  status: "ok";
  service: "myshell-api";
  version: "0.1.0";
}

export interface ReadinessStatus {
  status: "ready" | "not_ready";
  checks: Readonly<Record<string, boolean>>;
}

export function getLivenessStatus(): LivenessStatus {
  return {
    status: "ok",
    service: "myshell-api",
    version: "0.1.0",
  };
}

/**
 * Readiness is fail-closed: at least one dependency must be registered and
 * every registered check must pass before traffic should be routed here.
 */
export function getReadinessStatus(
  checks: Readonly<Record<string, boolean>>,
): ReadinessStatus {
  const entries = Object.entries(checks);
  const ready = entries.length > 0 && entries.every(([, isReady]) => isReady);
  return {
    status: ready ? "ready" : "not_ready",
    checks: { ...checks },
  };
}
