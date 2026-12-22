"use client";

import * as React from "react";
import Link from "next/link";
import type {
  DeviceRecord,
  McpClientTokenRecord,
  McpGatewayAuthMode,
  McpGatewayDefaultDecision,
  McpGatewayRecord,
  McpGatewayServerBindingRecord,
  McpGroupStatus,
  McpToolGroupRecord,
  OperationRisk,
  ServiceConnectionRecord,
} from "@myshell/contracts";
import {
  Blocks,
  Check,
  Copy,
  KeyRound,
  Layers,
  Plug,
  Plus,
  RefreshCw,
  Server,
  Shield,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { McpGatewayAuditPanel } from "./mcp-gateway-audit-panel";
import { McpGatewayInspectorPanel } from "./mcp-gateway-inspector-panel";
import { SemanticStatus } from "./status-label";

interface McpSectionProps {
  toolGroups: McpToolGroupRecord[];
  tokens: McpClientTokenRecord[];
  devices: DeviceRecord[];
  onUpdated: () => Promise<void>;
}

interface MarketplaceAppLite {
  id: string;
  name: string;
  installed?: boolean;
  accountsCount?: number;
}

const AVAILABLE_SCOPES = [
  "devices:read",
  "files:read",
  "files:write",
  "processes:read",
  "browser:read",
  "browser:write",
  "jobs:read",
  "jobs:write",
  "terminal:exec",
  "security:read",
  "services:read",
  "services:invoke",
  "env:read",
  "toolkit:read",
] as const;

const RISK_LEVELS: OperationRisk[] = ["read", "write", "destructive", "privileged"];

type SnippetClient = "claude" | "cursor" | "vscode" | "http";

export function McpSection({ toolGroups, tokens, devices, onUpdated }: McpSectionProps) {
  const { t, locale } = useLocale();
  const isAr = locale === "ar";
  const descriptions = t.mcpDescriptions as Record<string, string>;

  const [gateways, setGateways] = React.useState<McpGatewayRecord[]>([]);
  const [selectedGatewayId, setSelectedGatewayId] = React.useState<string>("");
  const [services, setServices] = React.useState<ServiceConnectionRecord[]>([]);
  const [apps, setApps] = React.useState<MarketplaceAppLite[]>([]);
  const [loadingGateways, setLoadingGateways] = React.useState(true);
  const [auditRefreshSignal, setAuditRefreshSignal] = React.useState(0);

  // Create virtual gateway panel state
  const [showCreateForm, setShowCreateForm] = React.useState(false);
  const [newGwName, setNewGwName] = React.useState("");
  const [newGwSlug, setNewGwSlug] = React.useState("");
  const [newGwDesc, setNewGwDesc] = React.useState("");
  const [newGwMaxRisk, setNewGwMaxRisk] = React.useState<OperationRisk>("write");
  const [creatingGw, setCreatingGw] = React.useState(false);
  const [deletingGwId, setDeletingGwId] = React.useState<string | null>(null);
  const [confirmDeleteGwId, setConfirmDeleteGwId] = React.useState<string | null>(null);

  // Quick Connect snippet state
  const [originUrl, setOriginUrl] = React.useState("https://your-myshell-host");
  const [snippetClient, setSnippetClient] = React.useState<SnippetClient>("claude");
  const [copiedId, setCopiedId] = React.useState<string | null>(null);

  // Attach upstream server state
  const [attachServiceId, setAttachServiceId] = React.useState("");
  const [attachPrefix, setAttachPrefix] = React.useState("");
  const [attachMaxRisk, setAttachMaxRisk] = React.useState<OperationRisk>("write");
  const [attachingServer, setAttachingServer] = React.useState(false);
  const [syncingServerId, setSyncingServerId] = React.useState<string | null>(null);
  const autoSyncInFlightRef = React.useRef(false);
  const [savingServerId, setSavingServerId] = React.useState<string | null>(null);
  const [expandedServerId, setExpandedServerId] = React.useState<string | null>(null);

  // Gateway policy draft state
  const [policyEnabled, setPolicyEnabled] = React.useState(true);
  const [policyAuthMode, setPolicyAuthMode] = React.useState<McpGatewayAuthMode>("oauth-or-bearer");
  const [policyDefaultDecision, setPolicyDefaultDecision] =
    React.useState<McpGatewayDefaultDecision>("allow");
  const [policyMaxRisk, setPolicyMaxRisk] = React.useState<OperationRisk>("write");
  const [policyRateLimit, setPolicyRateLimit] = React.useState("60");
  const [policyRequireApproval, setPolicyRequireApproval] = React.useState<OperationRisk[]>([
    "destructive",
    "privileged",
  ]);
  const [policyAllowedTokens, setPolicyAllowedTokens] = React.useState<string[]>([]);
  const [policyBuiltInGroups, setPolicyBuiltInGroups] = React.useState<string[]>([]);
  const [policyIncludeApps, setPolicyIncludeApps] = React.useState<string[]>([]);
  const [savingPolicy, setSavingPolicy] = React.useState(false);

  // Client token state
  const [tokenName, setTokenName] = React.useState("");
  const [selectedScopes, setSelectedScopes] = React.useState<string[]>([
    "devices:read",
    "files:read",
    "jobs:read",
    "security:read",
    "services:read",
    "services:invoke",
  ]);
  const [creatingToken, setCreatingToken] = React.useState(false);
  const [issuedRawToken, setIssuedRawToken] = React.useState<string | null>(null);
  const [copiedToken, setCopiedToken] = React.useState(false);
  const [updatingGroup, setUpdatingGroup] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (typeof window !== "undefined" && window.location.origin) {
      setOriginUrl(window.location.origin);
    }
  }, []);

  const loadGatewayWorkspace = React.useCallback(async () => {
    setLoadingGateways(true);
    try {
      const [gwRes, svcRes, appsRes] = await Promise.all([
        authFetch("/v1/mcp-gateway/gateways"),
        authFetch("/v1/services"),
        authFetch("/v1/apps/marketplace"),
      ]);
      if (gwRes.ok) {
        const data = (await gwRes.json()) as { gateways?: McpGatewayRecord[] };
        const list = data.gateways ?? [];
        setGateways(list);
        setSelectedGatewayId((prev) => {
          if (prev && list.some((g) => g.id === prev)) return prev;
          return list.find((g) => g.slug === "default")?.id ?? list[0]?.id ?? "";
        });
      }
      if (svcRes.ok) {
        const data = (await svcRes.json()) as { connections?: ServiceConnectionRecord[] };
        const list = data.connections ?? [];
        setServices(list);
      }
      if (appsRes.ok) {
        const data = (await appsRes.json()) as { apps?: MarketplaceAppLite[] };
        setApps(data.apps ?? []);
      }
    } catch {
      toast.error(t.empty.error);
    } finally {
      setLoadingGateways(false);
    }
  }, [t.empty.error]);

  React.useEffect(() => {
    void loadGatewayWorkspace();
  }, [loadGatewayWorkspace]);

  const activeGateway = React.useMemo(
    () => gateways.find((g) => g.id === selectedGatewayId) ?? gateways[0] ?? null,
    [gateways, selectedGatewayId],
  );

  // Refresh upstream MCP tool schemas in the background while this workspace is open.
  // Manual Sync Tools remains available; background refresh skips hidden tabs and
  // never overlaps another automatic refresh cycle.
  React.useEffect(() => {
    if (!activeGateway) return;
    const refreshEnabledServers = async () => {
      if (
        autoSyncInFlightRef.current ||
        (typeof document !== "undefined" && document.visibilityState !== "visible")
      ) {
        return;
      }
      const servers = activeGateway.servers.filter((server) => server.enabled);
      if (servers.length === 0) return;
      autoSyncInFlightRef.current = true;
      try {
        const results = await Promise.all(
          servers.map(async (server) => {
            try {
              const response = await authFetch(
                `/v1/mcp-gateway/gateways/${encodeURIComponent(activeGateway.id)}/servers/${encodeURIComponent(server.id)}/sync`,
                { method: "POST" },
              );
              return response.ok;
            } catch {
              return false;
            }
          }),
        );
        if (results.some(Boolean)) {
          await loadGatewayWorkspace();
        }
      } finally {
        autoSyncInFlightRef.current = false;
      }
    };
    const timer = window.setInterval(() => void refreshEnabledServers(), 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [activeGateway, loadGatewayWorkspace]);

  React.useEffect(() => {
    if (!activeGateway) return;
    setPolicyEnabled(activeGateway.enabled);
    setPolicyAuthMode(activeGateway.authMode);
    setPolicyDefaultDecision(activeGateway.defaultDecision);
    setPolicyMaxRisk(activeGateway.maxRisk);
    setPolicyRateLimit(String(activeGateway.rateLimitPerMin));
    setPolicyRequireApproval(activeGateway.requireApprovalFor);
    setPolicyAllowedTokens(activeGateway.allowedTokenIds);
    setPolicyBuiltInGroups(activeGateway.includeBuiltInGroups);
    setPolicyIncludeApps(activeGateway.includeAppIds);
  }, [activeGateway]);

  const availableServicesToAttach = React.useMemo(() => {
    const attachedIds = new Set((activeGateway?.servers ?? []).map((s) => s.serviceId));
    return services.filter((svc) => !attachedIds.has(svc.id));
  }, [services, activeGateway]);

  React.useEffect(() => {
    if (!attachServiceId && availableServicesToAttach[0]) {
      setAttachServiceId(availableServicesToAttach[0].id);
      setAttachPrefix(
        availableServicesToAttach[0].name
          .toLowerCase()
          .replace(/[^a-z0-9_]+/g, "_")
          .replace(/^_+|_+$/g, "")
          .slice(0, 24) || "upstream",
      );
    } else if (
      attachServiceId &&
      !availableServicesToAttach.some((s) => s.id === attachServiceId)
    ) {
      const next = availableServicesToAttach[0];
      setAttachServiceId(next?.id ?? "");
      if (next) {
        setAttachPrefix(
          next.name
            .toLowerCase()
            .replace(/[^a-z0-9_]+/g, "_")
            .replace(/^_+|_+$/g, "")
            .slice(0, 24) || "upstream",
        );
      } else {
        setAttachPrefix("");
      }
    }
  }, [availableServicesToAttach, attachServiceId]);

  const refreshAll = async () => {
    await Promise.all([loadGatewayWorkspace(), onUpdated()]);
    setAuditRefreshSignal((n) => n + 1);
  };

  const handleCopyValue = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      toast.success(t.actions.copied);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      toast.error(t.empty.error);
    }
  };

  const handleCreateGateway = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGwName.trim()) return;
    setCreatingGw(true);
    try {
      const res = await authFetch("/v1/mcp-gateway/gateways", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newGwName.trim(),
          ...(newGwSlug.trim() ? { slug: newGwSlug.trim() } : {}),
          ...(newGwDesc.trim() ? { description: newGwDesc.trim() } : {}),
          maxRisk: newGwMaxRisk,
        }),
      });
      const json = (await res.json()) as { gateway?: McpGatewayRecord; error?: string };
      if (!res.ok || !json.gateway) {
        throw new Error(json.error || "Failed");
      }
      toast.success(isAr ? "تم إنشاء البوابة بنجاح" : "Virtual gateway created");
      setNewGwName("");
      setNewGwSlug("");
      setNewGwDesc("");
      setShowCreateForm(false);
      await loadGatewayWorkspace();
      setSelectedGatewayId(json.gateway.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.empty.error);
    } finally {
      setCreatingGw(false);
    }
  };

  const handleDeleteGateway = async (gwId: string) => {
    setDeletingGwId(gwId);
    try {
      const res = await authFetch(`/v1/mcp-gateway/gateways/${encodeURIComponent(gwId)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed");
      setConfirmDeleteGwId(null);
      toast.success(isAr ? "تم حذف البوابة" : "Gateway deleted");
      await loadGatewayWorkspace();
    } catch {
      toast.error(t.empty.error);
    } finally {
      setDeletingGwId(null);
    }
  };

  const handleSaveGatewayPolicy = async (customPatch?: Record<string, unknown>) => {
    if (!activeGateway) return;
    setSavingPolicy(true);
    try {
      const rateLimit = Number(policyRateLimit);
      const payload = customPatch ?? {
        enabled: policyEnabled,
        authMode: policyAuthMode,
        defaultDecision: policyDefaultDecision,
        maxRisk: policyMaxRisk,
        rateLimitPerMin: Number.isFinite(rateLimit) && rateLimit >= 1 ? Math.round(rateLimit) : 60,
        requireApprovalFor: policyRequireApproval,
        allowedTokenIds: policyAllowedTokens,
        includeBuiltInGroups: policyBuiltInGroups,
        includeAppIds: policyIncludeApps,
      };
      const res = await authFetch(
        `/v1/mcp-gateway/gateways/${encodeURIComponent(activeGateway.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      if (!res.ok) throw new Error("Failed");
      toast.success(isAr ? "تم حفظ إعدادات البوابة" : "Gateway configuration saved");
      await loadGatewayWorkspace();
    } catch {
      toast.error(t.empty.error);
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleAttachServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeGateway || !attachServiceId) return;
    setAttachingServer(true);
    try {
      const res = await authFetch(
        `/v1/mcp-gateway/gateways/${encodeURIComponent(activeGateway.id)}/servers`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            serviceId: attachServiceId,
            ...(attachPrefix.trim() ? { toolPrefix: attachPrefix.trim() } : {}),
            maxRisk: attachMaxRisk,
          }),
        },
      );
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed");
      toast.success(isAr ? "تم ربط الخادم بالبوابة" : "Upstream server attached");
      await loadGatewayWorkspace();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.empty.error);
    } finally {
      setAttachingServer(false);
    }
  };

  const handleSyncServerTools = async (serverId: string) => {
    if (!activeGateway) return;
    setSyncingServerId(serverId);
    try {
      const res = await authFetch(
        `/v1/mcp-gateway/gateways/${encodeURIComponent(activeGateway.id)}/servers/${encodeURIComponent(serverId)}/sync`,
        { method: "POST" },
      );
      const json = (await res.json()) as { ok?: boolean; message?: string; tools?: unknown[] };
      if (!res.ok) throw new Error("Failed");
      if (json.ok) {
        toast.success(
          isAr
            ? `تمت مزامنة ${json.tools?.length ?? 0} أداة`
            : `Synced ${json.tools?.length ?? 0} upstream tools`,
        );
      } else {
        toast.error(json.message || t.servicesHub.discoveryFailed);
      }
      await loadGatewayWorkspace();
    } catch {
      toast.error(t.servicesHub.discoveryFailed);
    } finally {
      setSyncingServerId(null);
    }
  };

  const handleUpdateServerBinding = async (
    serverId: string,
    patch: {
      enabled?: boolean;
      maxRisk?: OperationRisk;
      allowedTools?: string[];
      blockedTools?: string[];
      requireApprovalTools?: string[];
    },
  ) => {
    if (!activeGateway) return;
    setSavingServerId(serverId);
    try {
      const res = await authFetch(
        `/v1/mcp-gateway/gateways/${encodeURIComponent(activeGateway.id)}/servers/${encodeURIComponent(serverId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        },
      );
      if (!res.ok) throw new Error("Failed");
      toast.success(isAr ? "تم تحديث قواعد الخادم" : "Upstream server rules updated");
      await loadGatewayWorkspace();
    } catch {
      toast.error(t.empty.error);
    } finally {
      setSavingServerId(null);
    }
  };

  const handleDetachServer = async (serverId: string) => {
    if (!activeGateway) return;
    setSavingServerId(serverId);
    try {
      const res = await authFetch(
        `/v1/mcp-gateway/gateways/${encodeURIComponent(activeGateway.id)}/servers/${encodeURIComponent(serverId)}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error("Failed");
      toast.success(isAr ? "تم فصل الخادم من البوابة" : "Upstream server detached");
      await loadGatewayWorkspace();
    } catch {
      toast.error(t.empty.error);
    } finally {
      setSavingServerId(null);
    }
  };

  const handleGroupStatusChange = async (groupId: string, status: McpGroupStatus) => {
    setUpdatingGroup(groupId);
    try {
      const res = await authFetch(`/v1/mcp/tools/${encodeURIComponent(groupId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error("Failed");
      await onUpdated();
      toast.success(`${groupId}: ${t.statusLabels[status]}`);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setUpdatingGroup(null);
    }
  };

  const handleIssueToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingToken(true);
    try {
      const res = await authFetch("/v1/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: tokenName.trim() || "MCP Gateway Client",
          scopes: selectedScopes.length > 0 ? selectedScopes : ["devices:read"],
        }),
      });
      if (!res.ok) throw new Error("Failed");
      const data = (await res.json()) as { rawToken: string };
      setIssuedRawToken(data.rawToken);
      setTokenName("");
      await onUpdated();
    } catch {
      toast.error(t.empty.error);
    } finally {
      setCreatingToken(false);
    }
  };

  const handleRevokeToken = async (id: string) => {
    try {
      const res = await authFetch(`/v1/tokens/${encodeURIComponent(id)}/revoke`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("Failed");
      await onUpdated();
      toast.success(t.actions.revokeToken);
    } catch {
      toast.error(t.empty.error);
    }
  };

  const toggleScope = (scope: string) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  };

  const toggleStringItem = (list: string[], setList: (next: string[]) => void, value: string) => {
    setList(list.includes(value) ? list.filter((i) => i !== value) : [...list, value]);
  };

  const endpointPath =
    activeGateway && activeGateway.slug !== "default"
      ? `/mcp/gw/${activeGateway.slug}`
      : "/mcp";
  const endpointUrl = `${originUrl}${endpointPath}`;
  const oauthMetaUrl =
    activeGateway && activeGateway.slug !== "default"
      ? `${originUrl}/.well-known/oauth-protected-resource/mcp/gw/${activeGateway.slug}`
      : `${originUrl}/.well-known/oauth-protected-resource`;

  const clientSnippet = React.useMemo(() => {
    const serverKey = activeGateway?.slug && activeGateway.slug !== "default" ? `myshell-${activeGateway.slug}` : "myshell-gateway";
    if (snippetClient === "claude") {
      return `claude mcp add --transport http ${serverKey} ${endpointUrl}`;
    }
    if (snippetClient === "cursor") {
      return JSON.stringify(
        {
          mcpServers: {
            [serverKey]: {
              url: endpointUrl,
              headers: {
                Authorization: "Bearer YOUR_MYSHELL_TOKEN",
              },
            },
          },
        },
        null,
        2,
      );
    }
    if (snippetClient === "vscode") {
      return JSON.stringify(
        {
          servers: {
            [serverKey]: {
              type: "http",
              url: endpointUrl,
              headers: {
                Authorization: "Bearer YOUR_MYSHELL_TOKEN",
              },
            },
          },
        },
        null,
        2,
      );
    }
    return `curl -X POST ${endpointUrl} \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer YOUR_MYSHELL_TOKEN" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`;
  }, [activeGateway?.slug, endpointUrl, snippetClient]);

  return (
    <section className="space-y-5">
      {/* Top Virtual Gateway Selector & Controls */}
      <Card className="gap-4 py-4 shadow-none">
        <CardContent className="px-5 space-y-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-3 min-w-0">
              <div className="space-y-1 min-w-[240px]">
                <Label className="text-[11px] font-medium text-muted-foreground">
                  {t.gateway.selectorLabel}
                </Label>
                <Select
                  value={activeGateway?.id ?? ""}
                  onValueChange={setSelectedGatewayId}
                  disabled={loadingGateways || gateways.length === 0}
                >
                  <SelectTrigger className="min-h-[42px] w-full sm:min-w-[280px] text-xs font-medium">
                    <SelectValue placeholder={t.empty.loading} />
                  </SelectTrigger>
                  <SelectContent>
                    {gateways.map((gw) => (
                      <SelectItem key={gw.id} value={gw.id}>
                        {gw.name} ({gw.slug === "default" ? "/mcp" : `/mcp/gw/${gw.slug}`})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {activeGateway && (
                <div className="flex flex-wrap items-center gap-2 pt-4">
                  <SemanticStatus
                    tone={activeGateway.enabled ? "success" : "danger"}
                    icon={activeGateway.enabled ? "check" : "denied"}
                    label={activeGateway.enabled ? t.statusLabels.enabled : t.statusLabels.disabled}
                  />
                  <code dir="ltr" className="rounded border bg-muted/40 px-2 py-1 font-mono text-[11px]">
                    {endpointPath}
                  </code>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void refreshAll()}
                className="min-h-[40px] whitespace-nowrap shrink-0 text-xs"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                <span>{t.actions.refresh}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => setShowCreateForm((v) => !v)}
                className="min-h-[40px] whitespace-nowrap shrink-0 text-xs"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>{t.gateway.createBtn}</span>
              </Button>
              {activeGateway && activeGateway.slug !== "default" && (
                confirmDeleteGwId === activeGateway.id ? (
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      disabled={deletingGwId === activeGateway.id}
                      onClick={() => void handleDeleteGateway(activeGateway.id)}
                      className="min-h-[40px] whitespace-nowrap shrink-0 text-xs"
                    >
                      {t.actions.confirmRevoke}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setConfirmDeleteGwId(null)}
                      className="min-h-[40px] whitespace-nowrap shrink-0 text-xs"
                    >
                      {t.actions.cancel}
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setConfirmDeleteGwId(activeGateway.id)}
                    className="min-h-[40px] text-destructive hover:text-destructive whitespace-nowrap shrink-0 text-xs"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    <span>{t.gateway.deleteGatewayBtn}</span>
                  </Button>
                )
              )}
            </div>
          </div>

          {showCreateForm && (
            <form
              onSubmit={handleCreateGateway}
              className="rounded-lg border bg-muted/20 p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">{t.gateway.createTitle}</h3>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => setShowCreateForm(false)}
                  aria-label={t.actions.close}
                >
                  <X className="size-4" />
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">{t.gateway.nameLabel}</Label>
                  <Input
                    required
                    value={newGwName}
                    onChange={(e) => setNewGwName(e.target.value)}
                    placeholder={t.gateway.namePlaceholder}
                    className="min-h-[40px] text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">{t.gateway.slugLabel}</Label>
                  <Input
                    dir="ltr"
                    value={newGwSlug}
                    onChange={(e) => setNewGwSlug(e.target.value)}
                    placeholder={t.gateway.slugPlaceholder}
                    className="min-h-[40px] font-mono text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">{t.gateway.maxRiskLabel}</Label>
                  <Select
                    value={newGwMaxRisk}
                    onValueChange={(v) => setNewGwMaxRisk(v as OperationRisk)}
                  >
                    <SelectTrigger className="min-h-[40px] w-full text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {RISK_LEVELS.map((r) => (
                        <SelectItem key={r} value={r}>
                          {t.risks[r]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="flex flex-col sm:flex-row gap-3">
                <Input
                  value={newGwDesc}
                  onChange={(e) => setNewGwDesc(e.target.value)}
                  placeholder={t.gateway.descPlaceholder}
                  className="min-h-[40px] flex-1 text-xs"
                />
                <Button
                  type="submit"
                  disabled={creatingGw}
                  className="min-h-[40px] whitespace-nowrap shrink-0 text-xs"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>{t.actions.create}</span>
                </Button>
              </div>
            </form>
          )}

          {activeGateway && (
            <div className="grid grid-cols-2 gap-3 border-t pt-3.5 sm:grid-cols-4">
              <div className="min-w-0">
                <div className="text-[11px] text-muted-foreground">{t.gateway.endpointStat}</div>
                <code dir="ltr" className="mt-0.5 block truncate font-mono text-xs font-semibold rtl:text-right">
                  {endpointPath}
                </code>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">{t.gateway.upstreamsStat}</div>
                <div className="mt-0.5 text-sm font-semibold tabular-nums">
                  {activeGateway.servers.length}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">{t.gateway.callsStat}</div>
                <div className="mt-0.5 text-sm font-semibold tabular-nums">
                  {activeGateway.totalCalls}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">{t.gateway.blockedStat}</div>
                <div className="mt-0.5 text-sm font-semibold tabular-nums">
                  {activeGateway.deniedCalls}
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Main 5-Tab Gateway Workspace */}
      <Tabs defaultValue="upstreams" className="space-y-5">
        <TabsList className="group-data-[orientation=horizontal]/tabs:h-auto p-1 flex-wrap">
          <TabsTrigger value="upstreams" className="min-h-[38px] px-3.5 text-xs">
            {t.gateway.tabUpstreams}
          </TabsTrigger>
          <TabsTrigger value="policy" className="min-h-[38px] px-3.5 text-xs">
            {t.gateway.tabPolicy}
          </TabsTrigger>
          <TabsTrigger value="audit" className="min-h-[38px] px-3.5 text-xs">
            {t.gateway.tabAudit}
          </TabsTrigger>
          <TabsTrigger value="inspector" className="min-h-[38px] px-3.5 text-xs">
            {t.gateway.tabInspector}
          </TabsTrigger>
          <TabsTrigger value="groups" className="min-h-[38px] px-3.5 text-xs">
            {t.tokens.tabGroups}
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Gateways & Upstreams */}
        <TabsContent value="upstreams" className="mt-0 space-y-6">
          {/* Quick Connect Card */}
          <Card className="gap-4 py-5 shadow-none">
            <CardHeader className="px-5 pb-0">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Plug className="size-4 text-primary" aria-hidden="true" />
                <span>{t.gateway.connectAgentTitle}</span>
              </CardTitle>
              <p className="text-xs text-muted-foreground">{t.gateway.connectAgentDesc}</p>
            </CardHeader>
            <CardContent className="px-5 space-y-4">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-lg border bg-muted/25 p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {t.tokens.endpointLabel}
                    </span>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      onClick={() => void handleCopyValue("endpoint", endpointUrl)}
                      aria-label={t.actions.copyUrl}
                      className="size-7"
                    >
                      {copiedId === "endpoint" ? (
                        <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Copy className="size-3.5" />
                      )}
                    </Button>
                  </div>
                  <code dir="ltr" className="block font-mono text-xs break-all">
                    {endpointUrl}
                  </code>
                </div>

                <div className="rounded-lg border bg-muted/25 p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {t.gateway.oauthMetaLabel}
                    </span>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      onClick={() => void handleCopyValue("oauth", oauthMetaUrl)}
                      aria-label={t.actions.copyUrl}
                      className="size-7"
                    >
                      {copiedId === "oauth" ? (
                        <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Copy className="size-3.5" />
                      )}
                    </Button>
                  </div>
                  <code dir="ltr" className="block font-mono text-xs break-all">
                    {oauthMetaUrl}
                  </code>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {(["claude", "cursor", "vscode", "http"] as const).map((client) => (
                      <Button
                        key={client}
                        type="button"
                        size="sm"
                        variant={snippetClient === client ? "default" : "outline"}
                        onClick={() => setSnippetClient(client)}
                        className="min-h-[34px] whitespace-nowrap shrink-0 text-xs"
                      >
                        {t.gateway.clientSnippets[client]}
                      </Button>
                    ))}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleCopyValue("snippet", clientSnippet)}
                    className="min-h-[34px] whitespace-nowrap shrink-0 text-xs"
                  >
                    {copiedId === "snippet" ? (
                      <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                    <span>{copiedId === "snippet" ? t.actions.copied : t.actions.copyCode}</span>
                  </Button>
                </div>
                <pre
                  dir="ltr"
                  className="overflow-x-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed"
                >
                  {clientSnippet}
                </pre>
              </div>
            </CardContent>
          </Card>

          {/* Attached Upstream MCP Servers */}
          {activeGateway && (
            <Card className="gap-4 py-5 shadow-none">
              <CardHeader className="px-5 pb-0">
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <Server className="size-4 text-primary" aria-hidden="true" />
                  <span>{t.gateway.upstreamsTitle}</span>
                </CardTitle>
                <p className="text-xs text-muted-foreground">{t.gateway.upstreamsDesc}</p>
              </CardHeader>
              <CardContent className="px-5 space-y-4">
                {services.length === 0 ? (
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-lg border border-dashed p-4 text-xs text-muted-foreground">
                    <span>{t.gateway.noServicesHint}</span>
                    <Link
                      href="/services"
                      className="inline-flex min-h-[36px] items-center justify-center rounded-md border bg-background px-3 font-medium text-foreground hover:bg-accent whitespace-nowrap shrink-0"
                    >
                      {t.nav.services}
                    </Link>
                  </div>
                ) : availableServicesToAttach.length > 0 ? (
                  <form
                    onSubmit={handleAttachServer}
                    className="grid grid-cols-1 gap-3 rounded-lg border bg-muted/20 p-3.5 md:grid-cols-12 items-end"
                  >
                    <div className="space-y-1.5 md:col-span-5">
                      <Label className="text-xs">{t.gateway.attachServiceLabel}</Label>
                      <Select
                        value={attachServiceId}
                        onValueChange={(val) => {
                          setAttachServiceId(val);
                          const svc = availableServicesToAttach.find((s) => s.id === val);
                          if (svc) {
                            setAttachPrefix(
                              svc.name
                                .toLowerCase()
                                .replace(/[^a-z0-9_]+/g, "_")
                                .replace(/^_+|_+$/g, "")
                                .slice(0, 24) || "upstream",
                            );
                          }
                        }}
                      >
                        <SelectTrigger className="min-h-[40px] w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {availableServicesToAttach.map((svc) => (
                            <SelectItem key={svc.id} value={svc.id}>
                              {svc.name} ({svc.kind})
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5 md:col-span-3">
                      <Label className="text-xs">{t.gateway.attachPrefixLabel}</Label>
                      <Input
                        dir="ltr"
                        value={attachPrefix}
                        onChange={(e) => setAttachPrefix(e.target.value)}
                        placeholder="github_mcp"
                        className="min-h-[40px] font-mono text-xs"
                      />
                    </div>
                    <div className="space-y-1.5 md:col-span-2">
                      <Label className="text-xs">{t.gateway.maxRiskLabel}</Label>
                      <Select
                        value={attachMaxRisk}
                        onValueChange={(v) => setAttachMaxRisk(v as OperationRisk)}
                      >
                        <SelectTrigger className="min-h-[40px] w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {RISK_LEVELS.map((r) => (
                            <SelectItem key={r} value={r}>
                              {t.risks[r]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="md:col-span-2">
                      <Button
                        type="submit"
                        disabled={attachingServer}
                        className="min-h-[40px] w-full whitespace-nowrap shrink-0 text-xs"
                      >
                        <Plus className="size-3.5" aria-hidden="true" />
                        <span>{t.gateway.attachBtn}</span>
                      </Button>
                    </div>
                  </form>
                ) : null}

                {activeGateway.servers.length === 0 ? (
                  <div className="rounded-lg border border-dashed py-8 px-4 text-center text-xs text-muted-foreground">
                    {t.gateway.noUpstreams}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {activeGateway.servers.map((srv) => (
                      <GatewayServerBindingRow
                        key={srv.id}
                        binding={srv}
                        expanded={expandedServerId === srv.id}
                        onToggleExpand={() =>
                          setExpandedServerId((prev) => (prev === srv.id ? null : srv.id))
                        }
                        syncing={syncingServerId === srv.id}
                        saving={savingServerId === srv.id}
                        onSync={() => void handleSyncServerTools(srv.id)}
                        onUpdate={(patch) => void handleUpdateServerBinding(srv.id, patch)}
                        onDetach={() => void handleDetachServer(srv.id)}
                      />
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Built-in Tool Groups & Marketplace Apps Scope Filters */}
          {activeGateway && (
            <Card className="gap-4 py-5 shadow-none">
              <CardHeader className="px-5 pb-0">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-base font-semibold">
                      <Layers className="size-4 text-primary" aria-hidden="true" />
                      <span>{t.gateway.scopeFilterTitle}</span>
                    </CardTitle>
                    <p className="text-xs text-muted-foreground mt-1">
                      {t.gateway.scopeFilterDesc}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={savingPolicy}
                    onClick={() =>
                      void handleSaveGatewayPolicy({
                        includeBuiltInGroups: policyBuiltInGroups,
                        includeAppIds: policyIncludeApps,
                      })
                    }
                    className="min-h-[38px] whitespace-nowrap shrink-0 text-xs"
                  >
                    {t.actions.save}
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="px-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
                <div className="space-y-2">
                  <Label className="text-xs font-medium">{t.gateway.builtInGroupsLabel}</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {toolGroups.map((grp) => {
                      const active = policyBuiltInGroups.includes(grp.id);
                      return (
                        <button
                          key={grp.id}
                          type="button"
                          onClick={() =>
                            toggleStringItem(policyBuiltInGroups, setPolicyBuiltInGroups, grp.id)
                          }
                          dir="ltr"
                          className={`min-h-[34px] rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
                            active
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-input bg-background text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {grp.id}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-xs font-medium">{t.gateway.connectedAppsLabel}</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {apps.map((app) => {
                      const active = policyIncludeApps.includes(app.id);
                      return (
                        <button
                          key={app.id}
                          type="button"
                          onClick={() =>
                            toggleStringItem(policyIncludeApps, setPolicyIncludeApps, app.id)
                          }
                          dir="ltr"
                          className={`min-h-[34px] rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
                            active
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-input bg-background text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {app.name}
                          {app.accountsCount ? ` (${app.accountsCount})` : ""}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* Tab 2: Policy & Client Auth */}
        <TabsContent value="policy" className="mt-0 space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {activeGateway && (
              <Card className="lg:col-span-6 min-w-0 gap-4 py-5 shadow-none">
                <CardHeader className="px-5 pb-0">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold">
                    <Shield className="size-4 text-primary" aria-hidden="true" />
                    <span>{t.gateway.policyTitle}</span>
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">{t.gateway.policyDesc}</p>
                </CardHeader>
                <CardContent className="px-5 space-y-4">
                  <label className="flex items-center justify-between gap-3 rounded-lg border bg-muted/20 px-4 py-3 cursor-pointer">
                    <span className="text-xs font-semibold">{t.gateway.killSwitchLabel}</span>
                    <input
                      type="checkbox"
                      checked={policyEnabled}
                      onChange={(e) => setPolicyEnabled(e.target.checked)}
                      className="size-4 accent-primary"
                    />
                  </label>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label className="text-xs">{t.gateway.authModeLabel}</Label>
                      <Select
                        value={policyAuthMode}
                        onValueChange={(v) => setPolicyAuthMode(v as McpGatewayAuthMode)}
                      >
                        <SelectTrigger className="min-h-[42px] w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="oauth-or-bearer">
                            {t.gateway.authModes["oauth-or-bearer"]}
                          </SelectItem>
                          <SelectItem value="bearer">{t.gateway.authModes.bearer}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs">{t.gateway.defaultDecisionLabel}</Label>
                      <Select
                        value={policyDefaultDecision}
                        onValueChange={(v) =>
                          setPolicyDefaultDecision(v as McpGatewayDefaultDecision)
                        }
                      >
                        <SelectTrigger className="min-h-[42px] w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="allow">
                            {t.gateway.defaultDecisions.allow}
                          </SelectItem>
                          <SelectItem value="deny">
                            {t.gateway.defaultDecisions.deny}
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs">{t.gateway.maxRiskLabel}</Label>
                      <Select
                        value={policyMaxRisk}
                        onValueChange={(v) => setPolicyMaxRisk(v as OperationRisk)}
                      >
                        <SelectTrigger className="min-h-[42px] w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {RISK_LEVELS.map((r) => (
                            <SelectItem key={r} value={r}>
                              {t.risks[r]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs">{t.gateway.rateLimitLabel}</Label>
                      <Input
                        dir="ltr"
                        type="number"
                        min={1}
                        max={1000}
                        value={policyRateLimit}
                        onChange={(e) => setPolicyRateLimit(e.target.value)}
                        className="min-h-[42px] font-mono text-xs tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">{t.gateway.approvalTiersLabel}</Label>
                    <div className="flex flex-wrap gap-2">
                      {RISK_LEVELS.map((risk) => {
                        const active = policyRequireApproval.includes(risk);
                        return (
                          <button
                            key={risk}
                            type="button"
                            onClick={() =>
                              setPolicyRequireApproval((prev) =>
                                prev.includes(risk)
                                  ? prev.filter((r) => r !== risk)
                                  : [...prev, risk],
                              )
                            }
                            className={`min-h-[36px] rounded-md border px-3 text-xs transition-colors whitespace-nowrap shrink-0 ${
                              active
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-input bg-background text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {t.risks[risk]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">{t.gateway.allowedTokensLabel}</Label>
                    <div className="flex flex-wrap gap-1.5">
                      {tokens
                        .filter((tok) => tok.status === "active")
                        .map((tok) => {
                          const active = policyAllowedTokens.includes(tok.id);
                          return (
                            <button
                              key={tok.id}
                              type="button"
                              onClick={() =>
                                toggleStringItem(
                                  policyAllowedTokens,
                                  setPolicyAllowedTokens,
                                  tok.id,
                                )
                              }
                              className={`min-h-[34px] rounded-md border px-2.5 text-xs transition-colors whitespace-nowrap shrink-0 ${
                                active
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-input bg-background text-muted-foreground hover:text-foreground"
                              }`}
                            >
                              {tok.name} ({tok.prefix}...)
                            </button>
                          );
                        })}
                    </div>
                  </div>

                  <Button
                    type="button"
                    disabled={savingPolicy}
                    onClick={() => void handleSaveGatewayPolicy()}
                    className="w-full min-h-[44px]"
                  >
                    <Shield className="size-4" aria-hidden="true" />
                    <span>{t.gateway.savePolicyBtn}</span>
                  </Button>
                </CardContent>
              </Card>
            )}

            {/* MCP Client Tokens */}
            <Card className="lg:col-span-6 min-w-0 gap-4 py-5 shadow-none">
              <CardHeader className="px-5 pb-0">
                <CardTitle className="text-base font-semibold">{t.tokens.title}</CardTitle>
                <p className="text-xs text-muted-foreground">{t.tokens.desc}</p>
              </CardHeader>
              <CardContent className="px-5 space-y-4">
                <form onSubmit={handleIssueToken} className="space-y-3">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <Input
                      value={tokenName}
                      onChange={(e) => setTokenName(e.target.value)}
                      placeholder={t.tokens.namePlaceholder}
                      className="min-h-[44px] flex-1"
                    />
                    <Button
                      type="submit"
                      disabled={creatingToken}
                      className="min-h-[44px] whitespace-nowrap shrink-0"
                    >
                      <KeyRound className="size-4" aria-hidden="true" />
                      <span>{t.actions.issueToken}</span>
                    </Button>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">{t.tokens.scopesLabel}</Label>
                    <div className="flex flex-wrap gap-1.5">
                      {AVAILABLE_SCOPES.map((scope) => {
                        const active = selectedScopes.includes(scope);
                        return (
                          <button
                            key={scope}
                            type="button"
                            onClick={() => toggleScope(scope)}
                            dir="ltr"
                            className={`min-h-[34px] px-2.5 py-1 rounded-md border font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
                              active
                                ? "bg-primary text-primary-foreground border-primary"
                                : "bg-background text-muted-foreground hover:text-foreground border-input"
                            }`}
                          >
                            {scope}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </form>

                {issuedRawToken && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 space-y-2 dark:border-amber-900/60 dark:bg-amber-950/30">
                    <div className="text-xs font-medium text-amber-900 dark:text-amber-200">
                      {t.tokens.onceWarning}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <code dir="ltr" className="min-w-0 font-mono text-xs break-all">
                        {issuedRawToken}
                      </code>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await handleCopyValue("raw-token", issuedRawToken);
                          setCopiedToken(true);
                          window.setTimeout(() => setCopiedToken(false), 1600);
                        }}
                        className="min-h-[38px] shrink-0"
                      >
                        {copiedToken ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                        <span>{copiedToken ? t.actions.copied : t.actions.copyCode}</span>
                      </Button>
                    </div>
                  </div>
                )}

                <div className="divide-y border rounded-lg">
                  {tokens.map((tok) => (
                    <div
                      key={tok.id}
                      className="flex items-center justify-between gap-3 px-4 py-3 min-h-[56px]"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{tok.name}</div>
                        <div dir="ltr" className="text-[11px] text-muted-foreground font-mono truncate rtl:text-right">
                          {tok.prefix}... · {tok.scopes.join(", ")}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <SemanticStatus
                          tone={tok.status === "active" ? "success" : "danger"}
                          icon={tok.status === "active" ? "check" : "denied"}
                          label={t.statusLabels[tok.status]}
                        />
                        {tok.status === "active" && (
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            onClick={() => void handleRevokeToken(tok.id)}
                            aria-label={t.actions.revokeToken}
                            className="size-9 text-destructive hover:text-destructive"
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* Tab 3: Gateway Audit Trail */}
        <TabsContent value="audit" className="mt-0">
          <McpGatewayAuditPanel
            gateways={gateways}
            activeGatewayId={activeGateway?.id ?? ""}
            refreshSignal={auditRefreshSignal}
          />
        </TabsContent>

        {/* Tab 4: Live Inspector & Policy Simulator */}
        <TabsContent value="inspector" className="mt-0">
          {activeGateway && (
            <McpGatewayInspectorPanel
              gateway={activeGateway}
              tokens={tokens}
              devices={devices}
              initialBearerToken={issuedRawToken ?? ""}
              onExecuted={refreshAll}
            />
          )}
        </TabsContent>

        {/* Tab 5: Built-in Tool Groups */}
        <TabsContent value="groups" className="mt-0">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {toolGroups.map((group) => (
              <Card key={group.id} className="gap-3 py-4 shadow-none">
                <CardHeader className="px-5 pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="flex items-center gap-2 text-sm font-semibold font-mono">
                      <Blocks className="size-4 text-muted-foreground" aria-hidden="true" />
                      <span>{group.name}</span>
                    </CardTitle>
                    <SemanticStatus
                      tone={
                        group.status === "enabled"
                          ? "success"
                          : group.status === "policy-gated"
                            ? "warning"
                            : "danger"
                      }
                      icon={
                        group.status === "enabled"
                          ? "check"
                          : group.status === "policy-gated"
                            ? "lock"
                            : "denied"
                      }
                      label={t.statusLabels[group.status]}
                    />
                  </div>
                </CardHeader>
                <CardContent className="px-5 space-y-3">
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {descriptions[group.id] ?? group.name}
                  </p>
                  <div className="flex items-center justify-between gap-2 border-t pt-2.5 text-xs text-muted-foreground tabular-nums">
                    <span>
                      {t.table.toolsCount}: {group.toolsCount} · {t.risks[group.risk]}
                    </span>
                    <Select
                      value={group.status}
                      disabled={updatingGroup === group.id}
                      onValueChange={(v) =>
                        void handleGroupStatusChange(group.id, v as McpGroupStatus)
                      }
                    >
                      <SelectTrigger className="h-8 w-auto min-w-[120px] text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="enabled">{t.statusLabels.enabled}</SelectItem>
                        <SelectItem value="policy-gated">
                          {t.statusLabels["policy-gated"]}
                        </SelectItem>
                        <SelectItem value="disabled">{t.statusLabels.disabled}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </section>
  );
}

interface GatewayServerBindingRowProps {
  binding: McpGatewayServerBindingRecord;
  expanded: boolean;
  onToggleExpand: () => void;
  syncing: boolean;
  saving: boolean;
  onSync: () => void;
  onUpdate: (patch: {
    enabled?: boolean;
    maxRisk?: OperationRisk;
    allowedTools?: string[];
    blockedTools?: string[];
    requireApprovalTools?: string[];
  }) => void;
  onDetach: () => void;
}

function GatewayServerBindingRow({
  binding,
  expanded,
  onToggleExpand,
  syncing,
  saving,
  onSync,
  onUpdate,
  onDetach,
}: GatewayServerBindingRowProps) {
  const { t, locale } = useLocale();
  const isAr = locale === "ar";

  const [allowedDraft, setAllowedDraft] = React.useState<string[]>(binding.allowedTools);
  const [blockedDraft, setBlockedDraft] = React.useState<string[]>(binding.blockedTools);
  const [approvalDraft, setApprovalDraft] = React.useState<string[]>(
    binding.requireApprovalTools,
  );
  const [maxRiskDraft, setMaxRiskDraft] = React.useState<OperationRisk>(binding.maxRisk);

  React.useEffect(() => {
    setAllowedDraft(binding.allowedTools);
    setBlockedDraft(binding.blockedTools);
    setApprovalDraft(binding.requireApprovalTools);
    setMaxRiskDraft(binding.maxRisk);
  }, [binding]);

  const toggleDraft = (list: string[], setList: (next: string[]) => void, name: string) => {
    setList(list.includes(name) ? list.filter((i) => i !== name) : [...list, name]);
  };

  return (
    <div className="rounded-lg border">
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">{binding.serviceName}</span>
            <code dir="ltr" className="rounded border bg-muted/40 px-1.5 py-0.5 font-mono text-[11px]">
              {binding.toolPrefix}__*
            </code>
            <SemanticStatus
              tone={binding.enabled && binding.aiEnabled ? "success" : "danger"}
              icon={binding.enabled && binding.aiEnabled ? "check" : "denied"}
              label={
                binding.enabled && binding.aiEnabled
                  ? t.statusLabels.enabled
                  : t.statusLabels.disabled
              }
            />
          </div>
          <div dir="ltr" className="font-mono text-[11px] text-muted-foreground truncate rtl:text-right">
            {binding.serviceKind} · {binding.serviceTransport} · {binding.serviceEndpointUrl}
          </div>
          <div className="text-[11px] text-muted-foreground tabular-nums">
            {binding.discoveredTools.length} {t.servicesHub.discoveredTools} ·{" "}
            {t.gateway.maxRiskLabel}: {t.risks[binding.maxRisk]}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={syncing}
            onClick={onSync}
            className="min-h-[36px] whitespace-nowrap shrink-0 text-xs"
          >
            <RefreshCw className={`size-3.5 ${syncing ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>{syncing ? t.gateway.syncingBtn : t.gateway.syncToolsBtn}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={saving}
            onClick={() => onUpdate({ enabled: !binding.enabled })}
            className="min-h-[36px] whitespace-nowrap shrink-0 text-xs"
          >
            {binding.enabled ? (isAr ? "تعطيل" : "Disable") : isAr ? "تفعيل" : "Enable"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onToggleExpand}
            className="min-h-[36px] whitespace-nowrap shrink-0 text-xs"
          >
            {expanded
              ? isAr
                ? "إخفاء الأدوات"
                : "Hide Rules"
              : isAr
                ? `قواعد الأدوات (${binding.discoveredTools.length})`
                : `Tool Rules (${binding.discoveredTools.length})`}
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            disabled={saving}
            onClick={onDetach}
            aria-label={t.gateway.detachBtn}
            className="size-9 text-destructive hover:text-destructive"
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>

      {expanded && (
        <div className="border-t bg-muted/15 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Label className="text-xs">{t.gateway.maxRiskLabel}:</Label>
              <Select
                value={maxRiskDraft}
                onValueChange={(v) => setMaxRiskDraft(v as OperationRisk)}
              >
                <SelectTrigger className="h-8 w-[140px] text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RISK_LEVELS.map((r) => (
                    <SelectItem key={r} value={r}>
                      {t.risks[r]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={() =>
                onUpdate({
                  maxRisk: maxRiskDraft,
                  allowedTools: allowedDraft,
                  blockedTools: blockedDraft,
                  requireApprovalTools: approvalDraft,
                })
              }
              className="min-h-[36px] whitespace-nowrap shrink-0 text-xs"
            >
              {t.gateway.saveServerRules}
            </Button>
          </div>

          {binding.discoveredTools.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {isAr
                ? "اضغط «مزامنة الأدوات» لاكتشاف أدوات هذا الخادم من نقطة نهايته."
                : "Click Sync Tools to discover available tools from this upstream MCP server."}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-md border bg-background">
              <table className="w-full min-w-[540px] text-start text-xs">
                <thead className="border-b bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-start font-medium">{t.gateway.toolNameCol}</th>
                    <th className="px-3 py-2 text-start font-medium">{t.gateway.riskCol}</th>
                    <th className="px-3 py-2 text-center font-medium">{t.gateway.allowCol}</th>
                    <th className="px-3 py-2 text-center font-medium">{t.gateway.blockCol}</th>
                    <th className="px-3 py-2 text-center font-medium">{t.gateway.approvalCol}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {binding.discoveredTools.map((tool) => (
                    <tr key={tool.name} className="hover:bg-muted/20">
                      <td className="px-3 py-2">
                        <code dir="ltr" className="font-mono font-medium block rtl:text-right">
                          {binding.toolPrefix}__{tool.name}
                        </code>
                        {tool.description && (
                          <span className="block max-w-md truncate text-[11px] text-muted-foreground">
                            {tool.description}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {t.risks[tool.risk ?? "write"]}
                      </td>
                      <td className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Allow ${tool.name}`}
                          checked={allowedDraft.includes(tool.name)}
                          onChange={() => toggleDraft(allowedDraft, setAllowedDraft, tool.name)}
                          className="size-4 accent-primary"
                        />
                      </td>
                      <td className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Block ${tool.name}`}
                          checked={blockedDraft.includes(tool.name)}
                          onChange={() => toggleDraft(blockedDraft, setBlockedDraft, tool.name)}
                          className="size-4 accent-destructive"
                        />
                      </td>
                      <td className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Require approval for ${tool.name}`}
                          checked={approvalDraft.includes(tool.name)}
                          onChange={() => toggleDraft(approvalDraft, setApprovalDraft, tool.name)}
                          className="size-4 accent-primary"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
