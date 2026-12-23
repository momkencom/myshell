import type { Platform } from "@myshell/contracts";

export type AgentEnrollmentMetadata = {
  name?: string;
  hostname?: string;
  platform?: Platform;
};

export type AgentEnrollmentMetadataResult =
  | { ok: true; value: AgentEnrollmentMetadata }
  | { ok: false; error: "invalid-agent-name" | "invalid-agent-hostname" | "invalid-agent-platform" };

function normalizeLabel(
  value: unknown,
  maxLength: number,
): { ok: true; value?: string } | { ok: false } {
  if (value === undefined || value === null) return { ok: true };
  if (typeof value !== "string") return { ok: false };
  const normalized = value.trim();
  if (!normalized) return { ok: true };
  if (normalized.length > maxLength || /[\u0000-\u001f\u007f]/.test(normalized)) {
    return { ok: false };
  }
  return { ok: true, value: normalized };
}

/** Validate untrusted metadata before it is persisted during public Agent enrollment. */
export function normalizeAgentEnrollmentMetadata(input: {
  name?: unknown;
  hostname?: unknown;
  platform?: unknown;
}): AgentEnrollmentMetadataResult {
  const name = normalizeLabel(input.name, 64);
  if (!name.ok) return { ok: false, error: "invalid-agent-name" };

  const hostname = normalizeLabel(input.hostname, 255);
  if (!hostname.ok) return { ok: false, error: "invalid-agent-hostname" };

  let platform: Platform | undefined;
  if (input.platform !== undefined && input.platform !== null) {
    if (input.platform !== "linux" && input.platform !== "windows" && input.platform !== "darwin") {
      return { ok: false, error: "invalid-agent-platform" };
    }
    platform = input.platform;
  }

  return {
    ok: true,
    value: {
      ...(name.value ? { name: name.value } : {}),
      ...(hostname.value ? { hostname: hostname.value } : {}),
      ...(platform ? { platform } : {}),
    },
  };
}
