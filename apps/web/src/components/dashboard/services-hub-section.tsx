"use client";

import * as React from "react";
import type {
  DeviceRecord,
  SecretVaultRecord,
  ServiceAuthType,
  ServiceConnectionKind,
  ServiceConnectionRecord,
  ServiceTransport,
} from "@myshell/contracts";
import {
  Activity,
  Bot,
  Boxes,
  Database,
  Edit3,
  Globe,
  Network,
  Play,
  Plus,
  Search,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { authFetch, useLocale } from "@/components/providers";
import { SemanticStatus } from "./status-label";

interface ServicesHubSectionProps {
  devices: DeviceRecord[];
  onUpdated: () => Promise<void>;
}

const SERVICE_KINDS: ServiceConnectionKind[] = [
  "coolify",
  "docker",
  "database",
  "nginx",
  "api",
  "mcp",
  "other",
];

const AUTH_TYPES: ServiceAuthType[] = ["none", "bearer", "api-key", "basic"];

function isMcpEndpoint(kind: ServiceConnectionKind, endpointUrl: string): boolean {
  if (kind === "mcp") return true;
  try {
    return /\/mcp(?:\/|$)/i.test(new URL(endpointUrl).pathname);
  } catch {
    return false;
  }
}

type DiscoveredMcpTool = {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
};

export function ServicesHubSection({ devices, onUpdated }: ServicesHubSectionProps) {
  const { t, locale } = useLocale();
  const [connections, setConnections] = React.useState<ServiceConnectionRecord[]>([]);
  const [secrets, setSecrets] = React.useState<SecretVaultRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [kindFilter, setKindFilter] = React.useState<"all" | ServiceConnectionKind>("all");
  const [editConnectionId] = React.useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const value = new URLSearchParams(window.location.search).get("edit");
    return value && /^[a-zA-Z0-9_-]{2,128}$/.test(value) ? value : null;
  });
  const [appIdFilter] = React.useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const value = new URLSearchParams(window.location.search).get("appId");
    return value && /^[a-z0-9-]{2,64}$/i.test(value) ? value : null;
  });

  // Create / Edit modal state
  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<ServiceConnectionRecord | null>(null);
  const [name, setName] = React.useState("");
  const [kind, setKind] = React.useState<ServiceConnectionKind>("coolify");
  const [transport, setTransport] = React.useState<ServiceTransport>(() => {
    if (typeof window === "undefined") return "device-tunnel";
    const value = new URLSearchParams(window.location.search).get("transport");
    return value === "direct-http" || value === "device-tunnel" ? value : "device-tunnel";
  });
  const [deviceId, setDeviceId] = React.useState(devices[0]?.id ?? "");
  const [endpointUrl, setEndpointUrl] = React.useState(() => {
    if (typeof window === "undefined") return "http://127.0.0.1:8000/api/v1";
    const value = new URLSearchParams(window.location.search).get("baseUrl");
    if (!value) return "http://127.0.0.1:8000/api/v1";
    try {
      const parsed = new URL(value);
      return parsed.protocol === "https:" || parsed.protocol === "http:" ? value : "http://127.0.0.1:8000/api/v1";
    } catch {
      return "http://127.0.0.1:8000/api/v1";
    }
  });
  const [authType, setAuthType] = React.useState<ServiceAuthType>("bearer");
  const [authHeaderName, setAuthHeaderName] = React.useState("");
  const [vaultSecretId, setVaultSecretId] = React.useState<string>("none");
  const [tokenInput, setTokenInput] = React.useState("");
  const [aiEnabled, setAiEnabled] = React.useState(true);
  const [allowedToolsText, setAllowedToolsText] = React.useState("");
  const [discoveredTools, setDiscoveredTools] = React.useState<DiscoveredMcpTool[]>([]);
  const [discoveringTools, setDiscoveringTools] = React.useState(false);
  const [discoveryCompleted, setDiscoveryCompleted] = React.useState(false);
  const [description, setDescription] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  // Testing / Invoking state
  const [testingId, setTestingId] = React.useState<string | null>(null);
  const [testFeedback, setTestFeedback] = React.useState<Record<string, { ok: boolean; message: string }>>({});
  const [invokeTarget, setInvokeTarget] = React.useState<ServiceConnectionRecord | null>(null);
  const [invokeMethod, setInvokeMethod] = React.useState<"GET" | "POST" | "PUT" | "PATCH" | "DELETE">("GET");
  const [invokePath, setInvokePath] = React.useState("");
  const [invokeMcpTool, setInvokeMcpTool] = React.useState("");
  const [invokeBody, setInvokeBody] = React.useState("");
  const [invoking, setInvoking] = React.useState(false);
  const [invokeOutput, setInvokeOutput] = React.useState<{
    allowed: boolean;
    reason: string;
    httpStatus?: number;
    executionMode?: string;
    output?: string;
  } | null>(null);

  const loadData = React.useCallback(async () => {
    try {
      const [svcRes, vaultRes] = await Promise.all([
        authFetch(`/v1/services${appIdFilter ? `?appId=${encodeURIComponent(appIdFilter)}` : ""}`, { cache: "no-store" }),
        authFetch("/v1/vault", { cache: "no-store" }),
      ]);
      if (svcRes.ok) {
        const d = (await svcRes.json()) as { connections?: ServiceConnectionRecord[] };
        setConnections(Array.isArray(d.connections) ? d.connections : []);
      }
      if (vaultRes.ok) {
        const d = (await vaultRes.json()) as { secrets?: SecretVaultRecord[] };
        setSecrets(Array.isArray(d.secrets) ? d.secrets : []);
      }
    } catch {
      toast.error(t.empty.error);
    } finally {
      setLoading(false);
    }
  }, [t.empty.error, appIdFilter]);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  React.useEffect(() => {
    if (!deviceId && devices[0]?.id) {
      setDeviceId(devices[0].id);
    }
  }, [devices, deviceId]);

  const selectedAllowedToolNames = React.useMemo(
    () => new Set(allowedToolsText.split(/[\n,]+/).map((value) => value.trim()).filter(Boolean)),
    [allowedToolsText],
  );

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return connections.filter((conn) => {
      if (appIdFilter && conn.appId !== appIdFilter) return false;
      if (kindFilter !== "all" && conn.kind !== kindFilter) return false;
      if (q) {
        const hay = `${conn.name} ${conn.endpointUrl} ${conn.kind} ${conn.description ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [connections, search, kindFilter, appIdFilter]);

  const openCreate = () => {
    setEditing(null);
    setName("");
    setKind("coolify");
    setTransport(devices.length > 0 ? "device-tunnel" : "direct-http");
    setDeviceId(devices[0]?.id ?? "");
    setEndpointUrl(devices.length > 0 ? "http://127.0.0.1:8000/api/v1" : "https://api.example.com");
    setAuthType("bearer");
    setAuthHeaderName("");
    setVaultSecretId("none");
    setTokenInput("");
    setAiEnabled(true);
    setAllowedToolsText("");
    setDiscoveredTools([]);
    setDiscoveringTools(false);
    setDiscoveryCompleted(false);
    setDescription("");
    setModalOpen(true);
  };

  const openEdit = (conn: ServiceConnectionRecord) => {
    setEditing(conn);
    setName(conn.name);
    setKind(conn.kind);
    setTransport(conn.transport);
    setDeviceId(conn.deviceId ?? devices[0]?.id ?? "");
    setEndpointUrl(conn.endpointUrl);
    setAuthType(conn.authType);
    setAuthHeaderName(conn.authHeaderName ?? "");
    setVaultSecretId(conn.vaultSecretId ?? "none");
    setTokenInput("");
    setAiEnabled(conn.aiEnabled);
    setAllowedToolsText((conn.allowedTools ?? []).join("\n"));
    setDiscoveredTools([]);
    setDiscoveringTools(false);
    setDiscoveryCompleted(false);
    setDescription(conn.description ?? "");
    setModalOpen(true);
  };

  React.useEffect(() => {
    if (!editConnectionId || !connections.length) return;
    const target = connections.find((connection) => connection.id === editConnectionId);
    if (target) openEdit(target);
  }, [connections, editConnectionId]);
  const applyKindDefaultUrl = (nextKind: ServiceConnectionKind) => {
    setKind(nextKind);
    if (editing) return;
    if (nextKind === "coolify") setEndpointUrl("http://127.0.0.1:8000/api/v1");
    else if (nextKind === "docker") setEndpointUrl("http://127.0.0.1:2375/containers/json");
    else if (nextKind === "nginx") setEndpointUrl("http://127.0.0.1:80");
    else if (nextKind === "database") setEndpointUrl("http://127.0.0.1:5432");
    else if (nextKind === "mcp") setEndpointUrl("http://127.0.0.1:3100/mcp");
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !endpointUrl.trim()) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: name.trim(),
        kind,
        ...(appIdFilter ? { appId: appIdFilter } : editing?.appId ? { appId: editing.appId } : {}),
        transport,
        endpointUrl: endpointUrl.trim(),
        authType,
        aiEnabled,
      };
      if (transport === "device-tunnel") {
        payload.deviceId = deviceId;
      } else if (editing) {
        payload.deviceId = null;
      }
      if (authHeaderName.trim()) payload.authHeaderName = authHeaderName.trim();
      if (vaultSecretId !== "none") {
        payload.vaultSecretId = vaultSecretId;
      } else if (editing) {
        payload.vaultSecretId = null;
      }
      if (tokenInput.trim()) payload.token = tokenInput.trim();
      if (isMcpEndpoint(kind, endpointUrl)) {
        const names = allowedToolsText.split(/[\n,]+/).map((value) => value.trim()).filter(Boolean);
        if (names.length > 200 || names.some((value) => !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/.test(value))) {
          toast.error(locale === "ar" ? "تحقق من أسماء الأدوات (حتى 200 أداة)." : "Check tool names (up to 200 tools).");
          return;
        }
        payload.allowedTools = [...new Set(names)];
      }
      if (description.trim()) payload.description = description.trim();

      const res = await authFetch(
        editing ? `/v1/services/${encodeURIComponent(editing.id)}` : "/v1/services",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        const reason = (t.reasons as Record<string, string>)[data.error ?? ""] ?? data.error ?? t.empty.error;
        toast.error(reason);
        return;
      }
      setModalOpen(false);
      setTokenInput("");
      await loadData();
      await onUpdated();
      toast.success(t.actions.save);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (conn: ServiceConnectionRecord) => {
    setTestingId(conn.id);
    setTestFeedback((current) => { const next = { ...current }; delete next[conn.id]; return next; });
    try {
      const res = await authFetch(`/v1/services/${encodeURIComponent(conn.id)}/test`, { method: "POST" });
      const data = await res.json().catch(() => ({})) as { ok?: boolean; status?: string; message?: string; error?: string };
      const message = data.message || data.error || (res.ok ? t.empty.error : `${res.status} ${res.statusText}`);
      const ok = res.ok && data.ok === true;
      setTestFeedback((current) => ({ ...current, [conn.id]: { ok, message } }));
      await loadData();
      await onUpdated();
      if (ok) toast.success(`${conn.name}: ${message}`);
      else toast.error(`${conn.name}: ${message}`);
    } catch {
      const message = locale === "ar" ? "تعذر الوصول إلى خدمة الاختبار. تحقق من الشبكة وحاول مجدداً." : "Could not reach the test service. Check the network and try again.";
      setTestFeedback((current) => ({ ...current, [conn.id]: { ok: false, message } }));
      toast.error(`${conn.name}: ${message}`);
    } finally {
      setTestingId(null);
    }
  };

  const handleDiscoverTools = async () => {
    if (!editing || !isMcpEndpoint(editing.kind, editing.endpointUrl)) return;
    setDiscoveringTools(true);
    setDiscoveryCompleted(false);
    try {
      const res = await authFetch(
        `/v1/services/${encodeURIComponent(editing.id)}/discover-tools`,
        { method: "POST" },
      );
      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        tools?: DiscoveredMcpTool[];
      };
      setDiscoveryCompleted(true);
      if (!res.ok || !data.ok) {
        toast.error(data.message ?? t.servicesHub.discoveryFailed);
        return;
      }
      const tools = Array.isArray(data.tools) ? data.tools : [];
      setDiscoveredTools(tools);
      toast.success(`${tools.length} ${t.servicesHub.discoveredTools}`);
    } catch {
      toast.error(t.servicesHub.discoveryFailed);
    } finally {
      setDiscoveringTools(false);
    }
  };

  const toggleAllowedTool = (toolName: string, checked: boolean) => {
    const next = new Set(
      allowedToolsText.split(/[\n,]+/).map((value) => value.trim()).filter(Boolean),
    );
    if (checked) next.add(toolName);
    else next.delete(toolName);
    setAllowedToolsText([...next].join("\n"));
  };

  const handleDelete = async (conn: ServiceConnectionRecord) => {
    try {
      const res = await authFetch(`/v1/services/${encodeURIComponent(conn.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed");
      await loadData();
      await onUpdated();
      toast.success(t.actions.delete);
    } catch {
      toast.error(t.empty.error);
    }
  };

  const openInvoke = (conn: ServiceConnectionRecord) => {
    setInvokeTarget(conn);
    setInvokeMethod(isMcpEndpoint(conn.kind, conn.endpointUrl) ? "POST" : "GET");
    setInvokePath("");
    setInvokeMcpTool(isMcpEndpoint(conn.kind, conn.endpointUrl) ? conn.allowedTools?.[0] ?? "" : "");
    setInvokeBody(isMcpEndpoint(conn.kind, conn.endpointUrl) ? "{}" : "");
    setInvokeOutput(null);
  };

  const handleInvoke = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invokeTarget) return;
    setInvoking(true);
    try {
      let parsedBody: unknown;
      if (invokeBody.trim()) {
        try {
          parsedBody = JSON.parse(invokeBody);
        } catch {
          parsedBody = invokeBody;
        }
      }
      const requestPayload: Record<string, unknown> = {
        method: invokeMethod,
        path: invokePath.trim(),
      };
      if (isMcpEndpoint(invokeTarget.kind, invokeTarget.endpointUrl) && invokeMcpTool.trim()) {
        const mcpArguments = parsedBody ?? {};
        if (typeof mcpArguments !== "object" || mcpArguments === null || Array.isArray(mcpArguments)) {
          toast.error(t.servicesHub.invalidMcpArguments);
          return;
        }
        requestPayload.mcpToolName = invokeMcpTool.trim();
        requestPayload.mcpArguments = mcpArguments;
      } else if (parsedBody !== undefined) {
        requestPayload.body = parsedBody;
      }
      const res = await authFetch(`/v1/services/${encodeURIComponent(invokeTarget.id)}/invoke`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestPayload),
      });
      const data = (await res.json()) as {
        allowed: boolean;
        reason: string;
        httpStatus?: number;
        executionMode?: string;
        output?: string;
      };
      setInvokeOutput(data);
      await loadData();
    } catch {
      toast.error(t.empty.error);
    } finally {
      setInvoking(false);
    }
  };

  const deviceNameById = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const d of devices) map.set(d.id, d.name);
    return map;
  }, [devices]);

  const kindIcon = (k: ServiceConnectionKind) => {
    if (k === "docker") return Boxes;
    if (k === "database") return Database;
    if (k === "nginx") return Globe;
    if (k === "mcp") return Bot;
    if (k === "coolify") return Server;
    return Network;
  };

  const statusTone = (status: ServiceConnectionRecord["status"]) => {
    if (status === "healthy") return "success";
    if (status === "error" || status === "unreachable") return "danger";
    return "neutral";
  };

  return (
    <section className="space-y-5">
      {/* Write-Only & AI MCP Hint Strip */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border bg-card px-4 py-3.5">
        <div className="flex items-start gap-3 min-w-0">
          <ShieldCheck className="size-4 text-primary shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <p className="text-xs sm:text-sm text-foreground font-medium">
              {t.servicesHub.mcpSnippetHint}
            </p>
            <p className="text-xs text-muted-foreground">{t.servicesHub.writeOnlyBanner}</p>\n            {appIdFilter && <p className="text-xs font-medium text-primary">{locale === "ar" ? `تصفية حسب التطبيق: ${appIdFilter}` : `App scope: ${appIdFilter}`}</p>}
          </div>
        </div>
        <Button type="button" onClick={openCreate} className="min-h-[40px] whitespace-nowrap shrink-0">
          <Plus className="size-4" aria-hidden="true" />
          <span>{t.servicesHub.addService}</span>
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.servicesHub.searchPlaceholder}
            aria-label={t.servicesHub.searchPlaceholder}
            className="min-h-[42px] ps-9"
          />
        </div>

        <div role="group" aria-label={t.filters.serviceKindFilterLabel} className="inline-flex max-w-full overflow-x-auto items-center gap-1 rounded-lg bg-muted p-1">
          {(["all", ...SERVICE_KINDS] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKindFilter(k)}
              aria-pressed={kindFilter === k}
              className={`min-h-[36px] px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                kindFilter === k
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {k === "all" ? t.filters.all : t.servicesHub.kinds[k]}
            </button>
          ))}
        </div>
      </div>

      <p className="text-xs text-muted-foreground tabular-nums" role="status" aria-live="polite">
        {filtered.length} / {connections.length} {t.filters.matchingResults}
      </p>

      {/* Connections Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="h-44 rounded-xl border bg-muted/40 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border bg-card px-6 py-12 text-center">
          <Network className="size-8 text-muted-foreground/60" aria-hidden="true" />
          <p className="text-sm text-muted-foreground max-w-md">{t.servicesHub.empty}</p>
          <Button type="button" onClick={openCreate} className="min-h-[42px]">
            <Plus className="size-4" aria-hidden="true" />
            <span>{t.servicesHub.addService}</span>
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filtered.map((conn) => {
            const Icon = kindIcon(conn.kind);
            return (
              <Card key={conn.id} className="gap-3 py-4 shadow-none">
                <CardHeader className="px-5 pb-0">
                  <div className="flex items-start justify-between gap-3 min-w-0">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/50">
                        <Icon className="size-4 text-primary" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 space-y-0.5">
                        <CardTitle className="text-sm font-semibold truncate">{conn.name}</CardTitle>
                        <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-1.5">
                          <span>{t.servicesHub.kinds[conn.kind]}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {conn.transport === "device-tunnel"
                              ? deviceNameById.get(conn.deviceId ?? "") ?? conn.deviceId ?? "tunnel"
                              : "Direct HTTP"}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{conn.aiEnabled ? t.servicesHub.aiReadyLabel : t.servicesHub.aiDisabledLabel}</span>
                          {isMcpEndpoint(conn.kind, conn.endpointUrl) && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{t.servicesHub.allowedToolsCount.replace("{count}", String(conn.allowedTools?.length ?? 0))}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                    <SemanticStatus
                      tone={statusTone(conn.status)}
                      icon={conn.status === "healthy" ? "check" : conn.status === "unknown" ? "clock" : "denied"}
                      label={t.servicesHub.statuses[conn.status]}
                    />
                  </div>
                </CardHeader>

                <CardContent className="px-5 space-y-3">
                  <div className="rounded-lg border bg-muted/30 px-3 py-2 space-y-1">
                    <code dir="ltr" className="block font-mono text-xs break-all">
                      {conn.endpointUrl}
                    </code>
                    <div className="text-[11px] text-muted-foreground flex flex-wrap items-center gap-1.5">
                      <span>{t.servicesHub.authTypes[conn.authType]}</span>
                      {conn.hasToken && (
                        <>
                          <span aria-hidden="true">·</span>
                          <code dir="ltr" className="font-mono text-foreground">
                            {conn.tokenMasked ?? "••••"}
                          </code>
                        </>
                      )}
                      {conn.lastStatusMessage && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span dir="ltr" className="font-mono truncate max-w-[220px]">
                            {conn.lastStatusMessage}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {(() => {
                    const feedback = testFeedback[conn.id];
                    if (!feedback) return null;
                    return (
                      <p role="status" aria-live="polite" className={`rounded-md px-3 py-2 text-xs ${feedback.ok ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-destructive/10 text-destructive"}`}>
                        {feedback.message}
                      </p>
                    );
                  })()}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={testingId === conn.id}
                        onClick={() => void handleTest(conn)}
                        className="min-h-[36px] whitespace-nowrap"
                      >
                        <Activity className="size-3.5" aria-hidden="true" />
                        <span>{t.actions.test}</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => openInvoke(conn)}
                        className="min-h-[36px] whitespace-nowrap"
                      >
                        <Play className="size-3.5" aria-hidden="true" />
                        <span>{t.actions.invoke}</span>
                      </Button>
                    </div>

                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`${t.actions.edit} ${conn.name}`}
                        onClick={() => openEdit(conn)}
                      >
                        <Edit3 className="size-4" />
                      </Button>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`${t.actions.delete} ${conn.name}`}
                        onClick={() => void handleDelete(conn)}
                        className="text-destructive hover:text-destructive"
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Register / Edit Service Connection Dialog */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editing ? t.servicesHub.editService : t.servicesHub.addService}</DialogTitle>
            <DialogDescription>{t.servicesHub.writeOnlyBanner}</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="svc-name" className="text-xs font-medium">
                  {t.servicesHub.nameLabel}
                </Label>
                <Input
                  id="svc-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t.servicesHub.namePlaceholder}
                  className="min-h-[42px] text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="svc-kind" className="text-xs font-medium">
                  {t.servicesHub.kindLabel}
                </Label>
                <Select value={kind} onValueChange={(v) => applyKindDefaultUrl(v as ServiceConnectionKind)}>
                  <SelectTrigger id="svc-kind" className="min-h-[42px] w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SERVICE_KINDS.map((k) => (
                      <SelectItem key={k} value={k}>
                        {t.servicesHub.kinds[k]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="svc-transport" className="text-xs font-medium">
                  {t.servicesHub.transportLabel}
                </Label>
                <Select value={transport} onValueChange={(v) => setTransport(v as ServiceTransport)}>
                  <SelectTrigger id="svc-transport" className="min-h-[42px] w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="device-tunnel">{t.servicesHub.transportTunnel}</SelectItem>
                    <SelectItem value="direct-http">{t.servicesHub.transportDirect}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {transport === "device-tunnel" && (
                <div className="space-y-1.5">
                  <Label htmlFor="svc-device" className="text-xs font-medium">
                    {t.servicesHub.deviceLabel}
                  </Label>
                  <Select value={deviceId} onValueChange={setDeviceId}>
                    <SelectTrigger id="svc-device" className="min-h-[42px] w-full">
                      <SelectValue placeholder={t.servicesHub.selectDevice} />
                    </SelectTrigger>
                    <SelectContent>
                      {devices.map((d) => (
                        <SelectItem key={d.id} value={d.id}>
                          {d.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="svc-url" className="text-xs font-medium">
                {t.servicesHub.endpointLabel}
              </Label>
              <Input
                id="svc-url"
                dir="ltr"
                required
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder={t.servicesHub.endpointPlaceholder}
                className="min-h-[42px] font-mono text-xs"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="svc-auth-type" className="text-xs font-medium">
                  {t.servicesHub.authTypeLabel}
                </Label>
                <Select value={authType} onValueChange={(v) => setAuthType(v as ServiceAuthType)}>
                  <SelectTrigger id="svc-auth-type" className="min-h-[42px] w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {AUTH_TYPES.map((a) => (
                      <SelectItem key={a} value={a}>
                        {t.servicesHub.authTypes[a]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {authType === "api-key" && (
                <div className="space-y-1.5">
                  <Label htmlFor="svc-auth-header" className="text-xs font-medium">
                    {t.servicesHub.authHeaderLabel}
                  </Label>
                  <Input
                    id="svc-auth-header"
                    dir="ltr"
                    value={authHeaderName}
                    onChange={(e) => setAuthHeaderName(e.target.value)}
                    placeholder="X-API-Key"
                    className="min-h-[42px] font-mono text-xs"
                  />
                </div>
              )}
            </div>

            {authType !== "none" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="svc-vault-secret" className="text-xs font-medium">
                    {t.servicesHub.vaultSecretLabel}
                  </Label>
                  <Select value={vaultSecretId} onValueChange={setVaultSecretId}>
                    <SelectTrigger id="svc-vault-secret" className="min-h-[42px] w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t.servicesHub.noVaultSecret}</SelectItem>
                      {secrets.map((sec) => (
                        <SelectItem key={sec.id} value={sec.id}>
                          {sec.name} ({sec.maskedHint})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {vaultSecretId === "none" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="svc-token" className="text-xs font-medium">
                      {t.servicesHub.tokenInputLabel}
                    </Label>
                    <Input
                      id="svc-token"
                      type="password"
                      dir="ltr"
                      autoComplete="new-password"
                      value={tokenInput}
                      onChange={(e) => setTokenInput(e.target.value)}
                      placeholder={editing?.hasToken ? t.servicesHub.tokenKeepHint : "sk_..."}
                      className="min-h-[42px] font-mono text-xs"
                    />
                  </div>
                )}
              </div>
            )}

            {isMcpEndpoint(kind, endpointUrl) && (
              <div className="space-y-1.5">
                <Label htmlFor="svc-allowed-tools" className="text-xs font-medium">
                  {locale === "ar" ? "الأدوات المسموح بها" : "Allowed MCP tools"}
                </Label>
                <textarea
                  id="svc-allowed-tools"
                  dir="ltr"
                  rows={4}
                  value={allowedToolsText}
                  onChange={(e) => setAllowedToolsText(e.target.value)}
                  placeholder={locale === "ar" ? "read_resource\nget_status" : "read_resource\nget_status"}
                  className="min-h-[104px] w-full rounded-md border bg-background px-3 py-2 font-mono text-xs"
                  aria-describedby="svc-allowed-tools-help"
                />
                <p id="svc-allowed-tools-help" className="text-xs text-muted-foreground">
                  {locale === "ar"
                    ? "أدخل اسم كل أداة في سطر مستقل. اترك الحقل فارغًا لمنع جميع استدعاءات الأدوات حتى تكتشفها وتسمح بها صراحةً."
                    : "Enter one tool name per line. Leave empty to deny all tool calls until tools are discovered and explicitly allowed."}
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  {editing ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={discoveringTools}
                      onClick={() => void handleDiscoverTools()}
                      className="min-h-[36px]"
                    >
                      <Bot className="size-3.5" aria-hidden="true" />
                      <span>{discoveringTools ? t.servicesHub.discoveringTools : t.servicesHub.discoverTools}</span>
                    </Button>
                  ) : (
                    <p className="text-xs text-muted-foreground">{t.servicesHub.saveBeforeDiscovery}</p>
                  )}
                  {discoveryCompleted && (
                    <span className="text-xs text-muted-foreground">
                      {discoveredTools.length} {t.servicesHub.discoveredTools}
                    </span>
                  )}
                </div>
                {discoveredTools.length > 0 ? (
                  <div className="max-h-56 space-y-2 overflow-y-auto rounded-lg border p-2.5">
                    <p className="text-xs font-medium">{t.servicesHub.discoveredTools}</p>
                    {discoveredTools.map((tool) => (
                      <div key={tool.name} className="rounded-md border bg-muted/20 px-2.5 py-2">
                        <label className="flex items-start gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedAllowedToolNames.has(tool.name)}
                            onChange={(event) => toggleAllowedTool(tool.name, event.target.checked)}
                            className="mt-0.5 size-4 shrink-0 accent-primary"
                          />
                          <span className="min-w-0 space-y-0.5">
                            <span dir="ltr" className="block break-all font-mono text-xs font-medium">{tool.name}</span>
                            {tool.description && (
                              <span className="block text-xs text-muted-foreground">{tool.description}</span>
                            )}
                          </span>
                        </label>
                        {tool.inputSchema && (
                          <details className="ms-6 mt-1.5">
                            <summary className="cursor-pointer text-[11px] text-muted-foreground">
                              {t.servicesHub.viewToolSchema}
                            </summary>
                            <pre dir="ltr" className="mt-1 max-h-32 overflow-auto rounded bg-background p-2 text-[10px] whitespace-pre-wrap break-words">
                              {JSON.stringify(tool.inputSchema, null, 2)}
                            </pre>
                          </details>
                        )}
                      </div>
                    ))}
                  </div>
                ) : discoveryCompleted ? (
                  <p className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">
                    {t.servicesHub.noToolsDiscovered}
                  </p>
                ) : null}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="svc-desc" className="text-xs font-medium">
                {t.servicesHub.descriptionLabel}
              </Label>
              <Input
                id="svc-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="min-h-[42px] text-xs"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5">
              <Label htmlFor="svc-ai-switch" className="text-xs font-medium cursor-pointer">
                {t.servicesHub.aiEnabledLabel}
              </Label>
              <Switch id="svc-ai-switch" checked={aiEnabled} onCheckedChange={setAiEnabled} />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setModalOpen(false)} className="min-h-[42px]">
                {t.actions.cancel}
              </Button>
              <Button type="submit" disabled={saving} className="min-h-[42px]">
                {t.actions.save}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Live Proxy Invoke Dialog */}
      <Dialog open={Boolean(invokeTarget)} onOpenChange={(o) => !o && setInvokeTarget(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t.servicesHub.invokeTitle}</DialogTitle>
            <DialogDescription>
              {invokeTarget ? `${invokeTarget.name} (${invokeTarget.endpointUrl})` : t.servicesHub.invokeDesc}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleInvoke(e)} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="space-y-1.5">
                <Label htmlFor="invoke-method" className="text-xs font-medium">
                  {t.servicesHub.methodLabel}
                </Label>
                <Select value={invokeMethod} onValueChange={(v) => setInvokeMethod(v as typeof invokeMethod)}>
                  <SelectTrigger id="invoke-method" className="min-h-[40px] w-full font-mono text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(["GET", "POST", "PUT", "PATCH", "DELETE"] as const).map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="sm:col-span-2 space-y-1.5">
                <Label htmlFor="invoke-path" className="text-xs font-medium">
                  {t.servicesHub.pathLabel}
                </Label>
                <Input
                  id="invoke-path"
                  dir="ltr"
                  value={invokePath}
                  onChange={(e) => setInvokePath(e.target.value)}
                  placeholder="/applications"
                  className="min-h-[40px] font-mono text-xs"
                />
              </div>
            </div>

            {invokeTarget && isMcpEndpoint(invokeTarget.kind, invokeTarget.endpointUrl) && (
              <div className="space-y-1.5">
                <Label htmlFor="invoke-mcp-tool" className="text-xs font-medium">
                  {t.servicesHub.mcpToolNameLabel}
                </Label>
                {invokeTarget.allowedTools?.length ? (
                  <Select value={invokeMcpTool} onValueChange={setInvokeMcpTool}>
                    <SelectTrigger id="invoke-mcp-tool" className="min-h-[40px] w-full font-mono text-xs">
                      <SelectValue placeholder={t.servicesHub.selectAllowedTool} />
                    </SelectTrigger>
                    <SelectContent>
                      {invokeTarget.allowedTools.map((toolName) => (
                        <SelectItem key={toolName} value={toolName}>
                          {toolName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
                    {t.servicesHub.noToolsAllowed}
                  </p>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="invoke-body" className="text-xs font-medium">
                {invokeTarget && isMcpEndpoint(invokeTarget.kind, invokeTarget.endpointUrl) ? t.servicesHub.mcpArgumentsLabel : t.servicesHub.payloadBodyLabel}
              </Label>
              <textarea
                id="invoke-body"
                dir="ltr"
                rows={3}
                value={invokeBody}
                onChange={(e) => setInvokeBody(e.target.value)}
                placeholder='{"limit": 10}'
                className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-xs font-mono outline-none focus-visible:border-ring"
              />
            </div>

            <Button
              type="submit"
              disabled={invoking || (Boolean(invokeTarget && isMcpEndpoint(invokeTarget.kind, invokeTarget.endpointUrl)) && !invokeMcpTool.trim())}
              className="w-full min-h-[42px]"
            >
              <Terminal className="size-4" aria-hidden="true" />
              <span>{t.servicesHub.runInvoke}</span>
            </Button>
          </form>

          {invokeOutput && (
            <div className="space-y-2 border-t pt-3">
              <div className="flex items-center justify-between text-xs font-mono" dir="ltr">
                <span>
                  {invokeOutput.allowed ? "PERMITTED" : `DENIED (${invokeOutput.reason})`}
                </span>
                <span>
                  {invokeOutput.executionMode ?? "direct"}{" "}
                  {invokeOutput.httpStatus ? `· HTTP ${invokeOutput.httpStatus}` : ""}
                </span>
              </div>
              {invokeOutput.output && (
                <pre
                  dir="ltr"
                  className="max-h-60 overflow-auto rounded-md border bg-muted/40 p-3 text-[11px] font-mono leading-relaxed whitespace-pre-wrap break-words"
                >
                  {invokeOutput.output}
                </pre>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
