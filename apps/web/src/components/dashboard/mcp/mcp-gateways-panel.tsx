"use client";

import * as React from "react";
import type {
  GatewayInjectionMode,
  GatewayRoutingMode,
  McpClientTokenRecord,
  McpGatewayRecord,
  OperationRisk,
  ServiceConnectionRecord,
} from "@myshell/contracts";
import {
  Check,
  Copy,
  Link2,
  Plus,
  Route,
  Server,
  Shield,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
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
import { SemanticStatus } from "../status-label";

interface McpGatewaysPanelProps {
  onUpdated?: (() => Promise<void> | void) | undefined;
}

export function McpGatewaysPanel({ onUpdated }: McpGatewaysPanelProps) {
  const { locale, dir } = useLocale();
  const ar = locale === "ar";

  const [gateways, setGateways] = React.useState<McpGatewayRecord[]>([]);
  const [tokens, setTokens] = React.useState<McpClientTokenRecord[]>([]);
  const [services, setServices] = React.useState<ServiceConnectionRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  // Create gateway modal
  const [createOpen, setCreateOpen] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [routingMode, setRoutingMode] = React.useState<GatewayRoutingMode>("full");
  const [injectionMode, setInjectionMode] = React.useState<GatewayInjectionMode>("sanitize");
  const [aiFirewallEnabled, setAiFirewallEnabled] = React.useState(false);
  const [rateLimitPerMin, setRateLimitPerMin] = React.useState("120");
  const [selectedTokenIds, setSelectedTokenIds] = React.useState<string[]>([]);

  // Bind upstream service modal
  const [bindGateway, setBindGateway] = React.useState<McpGatewayRecord | null>(null);
  const [bindServiceId, setBindServiceId] = React.useState("");
  const [bindPrefix, setBindPrefix] = React.useState("github");
  const [bindAllowedTools, setBindAllowedTools] = React.useState("");
  const [bindBlockedTools, setBindBlockedTools] = React.useState("");
  const [bindMaxRisk, setBindMaxRisk] = React.useState<OperationRisk>("write");
  const [bindingBusy, setBindingBusy] = React.useState(false);

  const [origin, setOrigin] = React.useState("https://shell.momken.com");
  React.useEffect(() => {
    if (typeof window !== "undefined" && window.location.origin) {
      setOrigin(window.location.origin);
    }
  }, []);

  const loadAll = React.useCallback(async () => {
    setLoading(true);
    try {
      const [gwRes, tokRes, svcRes] = await Promise.all([
        authFetch("/v1/mcp/gateways", { cache: "no-store" }),
        authFetch("/v1/tokens", { cache: "no-store" }),
        authFetch("/v1/services", { cache: "no-store" }),
      ]);
      if (gwRes.ok) {
        const d = (await gwRes.json()) as { gateways?: McpGatewayRecord[] };
        setGateways(Array.isArray(d.gateways) ? d.gateways : []);
      }
      if (tokRes.ok) {
        const d = (await tokRes.json()) as { tokens?: McpClientTokenRecord[] };
        setTokens(Array.isArray(d.tokens) ? d.tokens : []);
      }
      if (svcRes.ok) {
        const d = (await svcRes.json()) as { connections?: ServiceConnectionRecord[] };
        const list = Array.isArray(d.connections) ? d.connections : [];
        setServices(list);
        if (!bindServiceId && list[0]?.id) {
          setBindServiceId(list[0].id);
        }
      }
    } catch {
      toast.error(ar ? "تعذر تحميل البوابات الافتراضية." : "Unable to load virtual gateways.");
    } finally {
      setLoading(false);
    }
  }, [ar, bindServiceId]);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCopyUrl = async (gw: McpGatewayRecord) => {
    const url = `${origin}/mcp/gw/${gw.slug}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(gw.id);
      toast.success(ar ? "تم نسخ رابط البوابة" : "Gateway endpoint copied");
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      toast.error(ar ? "تعذر النسخ" : "Copy failed");
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      const rateLimit = Number(rateLimitPerMin);
      const res = await authFetch("/v1/mcp/gateways", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          ...(slug.trim() ? { slug: slug.trim() } : {}),
          description: description.trim(),
          routingMode,
          injectionMode,
          aiFirewallEnabled,
          ...(Number.isFinite(rateLimit) && rateLimit > 0 ? { rateLimitPerMin: rateLimit } : {}),
          allowedTokenIds: selectedTokenIds,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || "Failed to create gateway");
      }
      setCreateOpen(false);
      setName("");
      setSlug("");
      setDescription("");
      setSelectedTokenIds([]);
      await loadAll();
      await onUpdated?.();
      toast.success(ar ? "تم إنشاء البوابة الافتراضية" : "Virtual gateway created");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "تعذر الإنشاء" : "Create failed");
    } finally {
      setCreating(false);
    }
  };

  const handleToggleRouting = async (gw: McpGatewayRecord) => {
    setBusyId(gw.id);
    const nextMode: GatewayRoutingMode = gw.routingMode === "meta-tools" ? "full" : "meta-tools";
    try {
      const res = await authFetch(`/v1/mcp/gateways/${encodeURIComponent(gw.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ routingMode: nextMode }),
      });
      if (!res.ok) throw new Error("Update failed");
      await loadAll();
      toast.success(
        nextMode === "meta-tools"
          ? ar
            ? "تم تفعيل وضع Meta-Tools Router"
            : "Switched to Meta-Tools Router mode"
          : ar
            ? "تم تفعيل الفهرس الكامل للأدوات"
            : "Switched to Full Tool Catalog mode",
      );
    } catch {
      toast.error(ar ? "تعذر تحديث البوابة" : "Failed to update gateway");
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleEnabled = async (gw: McpGatewayRecord) => {
    setBusyId(gw.id);
    try {
      const res = await authFetch(`/v1/mcp/gateways/${encodeURIComponent(gw.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: !gw.enabled }),
      });
      if (!res.ok) throw new Error("Failed");
      await loadAll();
    } catch {
      toast.error(ar ? "تعذر تغيير حالة البوابة" : "Failed to toggle gateway");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (gw: McpGatewayRecord) => {
    setBusyId(gw.id);
    try {
      const res = await authFetch(`/v1/mcp/gateways/${encodeURIComponent(gw.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Delete failed");
      await loadAll();
      await onUpdated?.();
      toast.success(ar ? "تم حذف البوابة" : "Gateway removed");
    } catch {
      toast.error(ar ? "تعذر الحذف" : "Delete failed");
    } finally {
      setBusyId(null);
    }
  };

  const handleBindService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bindGateway || !bindServiceId) return;
    setBindingBusy(true);
    try {
      const allowedTools = bindAllowedTools
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const blockedTools = bindBlockedTools
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await authFetch(`/v1/mcp/gateways/${encodeURIComponent(bindGateway.id)}/servers`, {
        method: "POST",
        body: JSON.stringify({
          serviceId: bindServiceId,
          toolPrefix: bindPrefix.trim() || "svc",
          allowedTools,
          blockedTools,
          maxRisk: bindMaxRisk,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || "Failed to bind service");
      }
      setBindGateway(null);
      setBindAllowedTools("");
      setBindBlockedTools("");
      await loadAll();
      toast.success(ar ? "تم ربط الخدمة بالبوابة" : "Service bound to gateway");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ar ? "تعذر الربط" : "Bind failed");
    } finally {
      setBindingBusy(false);
    }
  };

  const handleRemoveBinding = async (gatewayId: string, serviceId: string) => {
    setBusyId(`${gatewayId}:${serviceId}`);
    try {
      const res = await authFetch(
        `/v1/mcp/gateways/${encodeURIComponent(gatewayId)}/servers/${encodeURIComponent(serviceId)}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error("Failed");
      await loadAll();
      toast.success(ar ? "تم فصل الخدمة عن البوابة" : "Service binding removed");
    } catch {
      toast.error(ar ? "تعذر فصل الخدمة" : "Failed to remove binding");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="space-y-5" dir={dir}>
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <Route className="size-4 text-primary shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-foreground">
              {ar ? "بوابات MCP الافتراضية وموجّه الأدوات (Tool Router)" : "Virtual MCP Gateways & Opt-In Tool Router"}
            </h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {ar
                ? "أنشئ نقاط نهاية معزولة عبر /mcp/gw/:slug لكل فريق أو عميل، مع خيار الفهرس الكامل أو وضع Meta-Tools (4 أدوات ذكية) وربط الخدمات الخارجية وجدار الحماية."
                : "Create isolated /mcp/gw/:slug endpoints per agent or team. Keep the full catalog by default or enable Meta-Tools Router mode (4 compact tools) with token allowlists and upstream service bindings."}
            </p>
          </div>
        </div>
        <Button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="min-h-[38px] whitespace-nowrap shrink-0"
        >
          <Plus className="size-4" aria-hidden="true" />
          <span>{ar ? "بوابة افتراضية جديدة" : "New Virtual Gateway"}</span>
        </Button>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-xl border border-border bg-muted/30" />
          ))}
        </div>
      ) : gateways.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-border bg-card px-6 py-12 text-center">
          <Route className="size-8 text-muted-foreground/60" aria-hidden="true" />
          <div className="space-y-1 max-w-md">
            <p className="text-sm font-medium text-foreground">
              {ar ? "لا توجد بوابات افتراضية مخصصة بعد" : "No custom virtual gateways created yet"}
            </p>
            <p className="text-xs text-muted-foreground">
              {ar
                ? "لا تزال نقطة /mcp الرئيسية مفعّلة بالكامل كخيار افتراضي. أنشئ بوابة مخصصة لتطبيق قوائم سماح الرموز أو وضع Meta-Tools."
                : "Your workspace /mcp endpoint remains active with the full 140-tool catalog. Create a virtual gateway to scope tokens, bind services, or enable Meta-Tools routing."}
            </p>
          </div>
          <Button type="button" onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" aria-hidden="true" />
            <span>{ar ? "إنشاء أول بوابة" : "Create First Gateway"}</span>
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {gateways.map((gw) => {
            const busy = busyId === gw.id;
            const bindings = gw.servers ?? [];
            const endpointUrl = `${origin}/mcp/gw/${gw.slug}`;
            return (
              <article key={gw.id} className="rounded-xl border border-border bg-card p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-sm font-semibold text-foreground truncate">{gw.name}</h4>
                      <SemanticStatus
                        tone={gw.enabled ? "success" : "neutral"}
                        icon={gw.enabled ? "check" : "offline"}
                        label={gw.enabled ? (ar ? "نشط" : "Enabled") : ar ? "معطّل" : "Disabled"}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <code dir="ltr" className="font-mono text-foreground/90">
                        /mcp/gw/{gw.slug}
                      </code>
                      <span aria-hidden="true">·</span>
                      <span>
                        {gw.routingMode === "meta-tools"
                          ? ar
                            ? "موجّه Meta-Tools (4)"
                            : "Meta-Tools Router (4)"
                          : ar
                            ? "الفهرس الكامل"
                            : "Full Catalog"}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {ar ? "الحقن:" : "Injection:"} <strong className="text-foreground">{gw.injectionMode}</strong>
                      </span>
                      {gw.rateLimitPerMin !== undefined && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{gw.rateLimitPerMin} req/min</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleCopyUrl(gw)}
                      className="h-8 gap-1.5 text-xs whitespace-nowrap"
                    >
                      {copiedId === gw.id ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                      <span>{copiedId === gw.id ? (ar ? "تم النسخ" : "Copied") : (ar ? "نسخ الرابط" : "Copy URL")}</span>
                    </Button>
                  </div>
                </div>

                {gw.description && (
                  <p className="text-xs text-muted-foreground">{gw.description}</p>
                )}

                <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-[11px] font-mono text-muted-foreground flex items-center justify-between gap-2" dir="ltr">
                  <span className="truncate">{endpointUrl}</span>
                  {gw.aiFirewallEnabled && (
                    <span className="inline-flex items-center gap-1 text-primary shrink-0">
                      <Shield className="size-3" aria-hidden="true" />
                      AI Guard
                    </span>
                  )}
                </div>

                {/* Upstream service bindings */}
                <div className="space-y-2 border-t border-border pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted-foreground inline-flex items-center gap-1.5">
                      <Server className="size-3.5" aria-hidden="true" />
                      <span>
                        {ar ? "الخدمات المرتبطة:" : "Bound Upstream Services:"}{" "}
                        <strong className="font-mono text-foreground">{bindings.length}</strong>
                      </span>
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={services.length === 0}
                      onClick={() => setBindGateway(gw)}
                      className="h-7 px-2.5 text-[11px] gap-1 whitespace-nowrap"
                    >
                      <Link2 className="size-3" aria-hidden="true" />
                      <span>{ar ? "ربط خدمة" : "Bind Service"}</span>
                    </Button>
                  </div>

                  {bindings.length > 0 && (
                    <ul className="divide-y divide-border rounded-lg border border-border">
                      {bindings.map((b) => (
                        <li key={b.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <code dir="ltr" className="font-mono font-semibold text-foreground">
                                {b.toolPrefix}.*
                              </code>
                              <span aria-hidden="true">·</span>
                              <span className="text-muted-foreground truncate">
                                {b.serviceName ?? b.serviceId}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="text-muted-foreground">max:{b.maxRisk}</span>
                            </div>
                          </div>
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            disabled={busyId === `${gw.id}:${b.serviceId}`}
                            onClick={() => void handleRemoveBinding(gw.id, b.serviceId)}
                            aria-label={ar ? "فصل الخدمة" : "Remove binding"}
                            className="size-7 text-destructive hover:text-destructive shrink-0"
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {gw.allowedTokenIds.length > 0
                      ? ar
                        ? `رموز مسموحة: ${gw.allowedTokenIds.length}`
                        : `${gw.allowedTokenIds.length} allowlisted token(s)`
                      : ar
                        ? "مفتوحة لجميع رموز مساحة العمل"
                        : "Open to all workspace MCP tokens"}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void handleToggleRouting(gw)}
                      className="h-8 text-xs whitespace-nowrap"
                    >
                      {gw.routingMode === "meta-tools"
                        ? ar
                          ? "تبديل للفهرس الكامل"
                          : "Use Full Catalog"
                        : ar
                          ? "تبديل لـ Meta-Tools"
                          : "Use Meta-Tools"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void handleToggleEnabled(gw)}
                      className="h-8 text-xs whitespace-nowrap"
                    >
                      {gw.enabled ? (ar ? "تعطيل" : "Disable") : ar ? "تفعيل" : "Enable"}
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void handleDelete(gw)}
                      aria-label={ar ? `حذف ${gw.name}` : `Delete ${gw.name}`}
                      className="size-8 text-destructive hover:text-destructive"
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create Virtual Gateway Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{ar ? "إنشاء بوابة MCP افتراضية" : "Create Virtual MCP Gateway"}</DialogTitle>
            <DialogDescription>
              {ar
                ? "خصّص نقطة /mcp/gw/:slug مستقلة بنمط التوجيه وقواعد الحقن وقائمة سماح الرموز."
                : "Configure an isolated /mcp/gw/:slug endpoint with routing mode, prompt-injection handling, and token allowlisting."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreate(e)} className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="gw-name" className="text-xs font-medium">
                  {ar ? "اسم البوابة" : "Gateway Name"}
                </Label>
                <Input
                  id="gw-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={ar ? "بوابة التطوير السريع" : "Engineering Agent Gateway"}
                  className="min-h-[38px]"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gw-slug" className="text-xs font-medium">
                  {ar ? "المعرّف المختصر (Slug)" : "Slug (URL Path)"}
                </Label>
                <Input
                  id="gw-slug"
                  dir="ltr"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="eng-ops"
                  className="min-h-[38px] font-mono text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="gw-routing" className="text-xs font-medium">
                  {ar ? "نمط التوجيه" : "Routing Mode"}
                </Label>
                <Select value={routingMode} onValueChange={(v) => setRoutingMode(v as GatewayRoutingMode)}>
                  <SelectTrigger id="gw-routing" className="min-h-[38px] w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="full">{ar ? "الفهرس الكامل" : "Full Catalog"}</SelectItem>
                    <SelectItem value="meta-tools">{ar ? "موجّه Meta-Tools (4)" : "Meta-Tools Router"}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gw-inj" className="text-xs font-medium">
                  {ar ? "معالجة حقن الأوامر" : "Injection Guard"}
                </Label>
                <Select value={injectionMode} onValueChange={(v) => setInjectionMode(v as GatewayInjectionMode)}>
                  <SelectTrigger id="gw-inj" className="min-h-[38px] w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="sanitize">{ar ? "تنقية تلقائية (Sanitize)" : "Sanitize"}</SelectItem>
                    <SelectItem value="warn">{ar ? "تحذير وتسجيل (Warn)" : "Warn Only"}</SelectItem>
                    <SelectItem value="block">{ar ? "حظر فوري (Block)" : "Block"}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="gw-rate" className="text-xs font-medium">
                  {ar ? "حد الطلبات/دقيقة" : "Rate Limit / min"}
                </Label>
                <Input
                  id="gw-rate"
                  type="number"
                  min={1}
                  max={5000}
                  dir="ltr"
                  value={rateLimitPerMin}
                  onChange={(e) => setRateLimitPerMin(e.target.value)}
                  className="min-h-[38px] font-mono text-xs"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 rounded-lg border border-border px-3 py-2.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={aiFirewallEnabled}
                onChange={(e) => setAiFirewallEnabled(e.target.checked)}
              />
              <span>
                {ar
                  ? "تفعيل المقيّم الدلالي الاختياري لجدار الحماية عند توفر مفتاح الذكاء الاصطناعي على الخادم"
                  : "Enable optional AI semantic firewall stage (runs automatically when server AI evaluation is configured)"}
              </span>
            </label>

            {tokens.length > 0 && (
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">
                  {ar ? "قائمة سماح الرموز (اتركها فارغة للسماح بالكل)" : "Token Allowlist (leave empty to allow all workspace tokens)"}
                </Label>
                <div className="max-h-28 overflow-y-auto divide-y divide-border rounded-lg border border-border">
                  {tokens.map((tok) => {
                    const checked = selectedTokenIds.includes(tok.id);
                    return (
                      <label key={tok.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs cursor-pointer">
                        <span className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setSelectedTokenIds((prev) =>
                                e.target.checked ? [...prev, tok.id] : prev.filter((id) => id !== tok.id),
                              );
                            }}
                          />
                          <span className="truncate">{tok.name}</span>
                        </span>
                        <code dir="ltr" className="font-mono text-[11px] text-muted-foreground shrink-0">
                          {tok.prefix}
                        </code>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="gw-desc" className="text-xs font-medium">
                {ar ? "وصف (اختياري)" : "Description (optional)"}
              </Label>
              <Input
                id="gw-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={ar ? "مخصصة لوكيل المراقبة..." : "Dedicated endpoint for production triage agents"}
                className="min-h-[38px] text-xs"
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                {ar ? "إلغاء" : "Cancel"}
              </Button>
              <Button type="submit" disabled={creating || !name.trim()}>
                {creating ? (ar ? "جارٍ الإنشاء..." : "Creating...") : ar ? "إنشاء البوابة" : "Create Gateway"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Bind Upstream Service Dialog */}
      <Dialog open={Boolean(bindGateway)} onOpenChange={(open) => { if (!open) setBindGateway(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{ar ? "ربط خدمة خارجية بالبوابة" : "Bind Upstream Service to Gateway"}</DialogTitle>
            <DialogDescription>
              {bindGateway
                ? ar
                  ? `ستظهر أدوات الخدمة تحت البادئة المحددة داخل /mcp/gw/${bindGateway.slug}.`
                  : `Expose service tools under the configured prefix on /mcp/gw/${bindGateway.slug}.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleBindService(e)} className="space-y-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="bind-svc" className="text-xs font-medium">
                {ar ? "اتصال الخدمة" : "Service Connection"}
              </Label>
              <Select value={bindServiceId} onValueChange={setBindServiceId}>
                <SelectTrigger id="bind-svc" className="min-h-[38px] w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {services.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name} ({s.transport})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="bind-prefix" className="text-xs font-medium">
                  {ar ? "بادئة الأدوات (Prefix)" : "Tool Namespace Prefix"}
                </Label>
                <Input
                  id="bind-prefix"
                  dir="ltr"
                  required
                  value={bindPrefix}
                  onChange={(e) => setBindPrefix(e.target.value)}
                  placeholder="github"
                  className="min-h-[38px] font-mono text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bind-risk" className="text-xs font-medium">
                  {ar ? "أقصى مستوى مخاطرة" : "Max Allowed Risk"}
                </Label>
                <Select value={bindMaxRisk} onValueChange={(v) => setBindMaxRisk(v as OperationRisk)}>
                  <SelectTrigger id="bind-risk" className="min-h-[38px] w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="read">read</SelectItem>
                    <SelectItem value="write">write</SelectItem>
                    <SelectItem value="destructive">destructive</SelectItem>
                    <SelectItem value="privileged">privileged</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="bind-allow" className="text-xs font-medium">
                {ar ? "الأدوات المسموحة (مفصولة بفاصلة، اختياري)" : "Allowed tools (comma-separated, optional)"}
              </Label>
              <Input
                id="bind-allow"
                dir="ltr"
                value={bindAllowedTools}
                onChange={(e) => setBindAllowedTools(e.target.value)}
                placeholder="list_issues, get_repo"
                className="min-h-[38px] font-mono text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="bind-block" className="text-xs font-medium">
                {ar ? "الأدوات المحظورة (مفصولة بفاصلة، اختياري)" : "Blocked tools (comma-separated, optional)"}
              </Label>
              <Input
                id="bind-block"
                dir="ltr"
                value={bindBlockedTools}
                onChange={(e) => setBindBlockedTools(e.target.value)}
                placeholder="delete_repo, force_push"
                className="min-h-[38px] font-mono text-xs"
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setBindGateway(null)}>
                {ar ? "إلغاء" : "Cancel"}
              </Button>
              <Button type="submit" disabled={bindingBusy || !bindServiceId}>
                {bindingBusy ? (ar ? "جارٍ الربط..." : "Binding...") : ar ? "حفظ الربط" : "Save Binding"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
