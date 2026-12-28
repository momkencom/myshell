"use client";

import * as React from "react";
import type { McpClientTokenRecord, TrustLevel } from "@myshell/contracts";
import { Copy, KeyRound, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { authFetch } from "@/components/providers";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { READ_ONLY_PRESET, STANDARD_PRESET, type TokenPreset } from "./types";

interface TokensTabProps {
  ar: boolean;
  tokens: McpClientTokenRecord[];
  tokenPresets: TokenPreset[];
  allCatalogScopes: string[];
  mcpEndpointUrl: string;
  onCopy: (value: string, label: string) => Promise<void>;
  onPostJson: (url: string, body: unknown, successMsg: string) => Promise<boolean>;
  onReload: () => Promise<void>;
}

export function TokensTab({
  ar,
  tokens,
  tokenPresets,
  allCatalogScopes,
  mcpEndpointUrl,
  onCopy,
  onPostJson,
  onReload,
}: TokensTabProps) {
  const [issueOpen, setIssueOpen] = React.useState(false);
  const [revokeTarget, setRevokeTarget] = React.useState<McpClientTokenRecord | null>(null);

  const [tokenName, setTokenName] = React.useState("");
  const [tokenExpiryDays, setTokenExpiryDays] = React.useState<string>("90");
  const [tokenRateLimit, setTokenRateLimit] = React.useState<string>("180");
  const [tokenTrustLevel, setTokenTrustLevel] = React.useState<string>("default");
  const [updatingTokenTrustId, setUpdatingTokenTrustId] = React.useState<string | null>(null);
  const [rateDrafts, setRateDrafts] = React.useState<Record<string, string>>({});
  const [updatingRateId, setUpdatingRateId] = React.useState<string | null>(null);
  const [selectedScopes, setSelectedScopes] = React.useState<string[]>(READ_ONLY_PRESET);
  const scopesTouchedRef = React.useRef(false);
  const [revealedToken, setRevealedToken] = React.useState<{ name: string; rawToken: string } | null>(null);
  const [issuingToken, setIssuingToken] = React.useState(false);

  React.useEffect(() => {
    if (!scopesTouchedRef.current && allCatalogScopes.length > 0) {
      setSelectedScopes([...allCatalogScopes]);
    }
  }, [allCatalogScopes]);

  const toggleScope = (scope: string) => {
    scopesTouchedRef.current = true;
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((item) => item !== scope) : [...prev, scope],
    );
  };

  const handleIssueToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedScopes.length === 0) {
      toast.error(ar ? "اختر صلاحية واحدة على الأقل" : "Select at least one scope");
      return;
    }
    setIssuingToken(true);
    try {
      const parsedExpiry = tokenExpiryDays === "never" ? null : Number(tokenExpiryDays);
      const parsedRate = Math.max(5, Math.min(3000, Number(tokenRateLimit) || 180));
      const res = await authFetch("/v1/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: tokenName.trim() || "MCP Client",
          scopes: selectedScopes,
          expiresInDays: parsedExpiry,
          rateLimitPerMin: parsedRate,
          ...(tokenTrustLevel !== "default" ? { trustLevel: Number(tokenTrustLevel) as TrustLevel } : {}),
        }),
      });
      const data = (await res.json()) as {
        token?: McpClientTokenRecord;
        rawToken?: string;
        error?: string;
      };
      if (!res.ok || !data.rawToken || !data.token) {
        toast.error(data.error ?? (ar ? "تعذر إصدار الرمز" : "Could not issue token"));
        return;
      }
      setRevealedToken({ name: data.token.name, rawToken: data.rawToken });
      setTokenName("");
      setTokenTrustLevel("default");
      setIssueOpen(false);
      toast.success(ar ? "تم إصدار رمز MCP بنجاح" : "MCP client token created");
      await onReload();
    } finally {
      setIssuingToken(false);
    }
  };

  const handleUpdateTokenTrustLevel = async (id: string, rawValue: string) => {
    const nextTrust: TrustLevel | null =
      rawValue === "default" ? null : (Number(rawValue) as TrustLevel);
    setUpdatingTokenTrustId(id);
    try {
      const res = await authFetch(`/v1/tokens/${encodeURIComponent(id)}/trust`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trustLevel: nextTrust }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "تعذر تحديث مستوى الثقة" : "Failed to update trust level"));
        return;
      }
      toast.success(
        nextTrust === null
          ? ar
            ? "تمت استعادة مستوى الثقة الافتراضي للعميل"
            : "Client trust reverted to default"
          : ar
            ? `تم تحديث مستوى ثقة العميل إلى L${nextTrust}`
            : `Client trust updated to L${nextTrust}`,
      );
      await onReload();
    } finally {
      setUpdatingTokenTrustId(null);
    }
  };

  const handleUpdateTokenRateLimit = async (id: string, currentRate: number) => {
    const raw = Number(rateDrafts[id] ?? currentRate);
    if (!Number.isFinite(raw) || raw < 5 || raw > 3000) {
      toast.error(ar ? "أدخل قيمة بين 5 و3000 طلب/دقيقة" : "Enter a value between 5 and 3000 req/min");
      return;
    }
    const nextRate = Math.floor(raw);
    setUpdatingRateId(id);
    try {
      const res = await authFetch(`/v1/tokens/${encodeURIComponent(id)}/rate-limit`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rateLimitPerMin: nextRate }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "تعذر تحديث حد الطلبات" : "Failed to update rate limit"));
        return;
      }
      toast.success(
        ar
          ? `تم تحديث حد الطلبات إلى ${nextRate}/دقيقة وتصفير العداد`
          : `Rate limit updated to ${nextRate}/min and window reset`,
      );
      setRateDrafts((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await onReload();
    } finally {
      setUpdatingRateId(null);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    await onPostJson(
      `/v1/tokens/${encodeURIComponent(revokeTarget.id)}/revoke`,
      {},
      ar ? "تم إلغاء الرمز" : "Token revoked",
    );
    setRevokeTarget(null);
  };

  const mcpClientConfigJson = React.useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            myshell: {
              url: mcpEndpointUrl,
              headers: {
                Authorization: `Bearer ${revealedToken?.rawToken ?? "msh_tok_YOUR_TOKEN"}`,
              },
            },
          },
        },
        null,
        2,
      ),
    [mcpEndpointUrl, revealedToken],
  );

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">{ar ? "الرموز الصادرة" : "Issued Client Tokens"}</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {ar
                  ? "أنشئ رموز Bearer محددة الصلاحيات لعملاء MCP."
                  : "Manage scoped Bearer tokens for Claude, Codex, ChatGPT, Gemini, or Cursor."}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              onClick={() => setIssueOpen(true)}
            >
              <Plus className="size-3.5" />
              {ar ? "إصدار رمز" : "Issue Token"}
            </Button>
          </div>

          {revealedToken && (
            <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2 font-medium text-emerald-700 dark:text-emerald-300">
                <span>
                  {ar
                    ? `تم إنشاء الرمز (${revealedToken.name}) — انسخه الآن:`
                    : `Token created (${revealedToken.name}) — copy now:`}
                </span>
                <button
                  type="button"
                  onClick={() => setRevealedToken(null)}
                  className="rounded p-0.5 hover:bg-emerald-500/20"
                  aria-label="Dismiss revealed token"
                >
                  <X className="size-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-2">
                <code className="flex-1 overflow-x-auto rounded border border-border bg-background px-2.5 py-1.5 font-mono text-[11px]">
                  <bdi dir="ltr">{revealedToken.rawToken}</bdi>
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void onCopy(revealedToken.rawToken, ar ? "تم نسخ الرمز" : "Token copied")}
                >
                  <Copy className="size-3.5" />
                  {ar ? "نسخ" : "Copy"}
                </Button>
              </div>
            </div>
          )}

          <ul className="divide-y divide-border">
            {tokens.map((tok) => (
              <li key={tok.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-foreground">{tok.name}</div>
                  <div className="mt-0.5 text-muted-foreground font-mono">
                    <bdi dir="ltr">{tok.prefix}…</bdi> · {tok.status} ·{" "}
                    <span className="tabular-nums">{tok.scopes.length}</span> {ar ? "صلاحيات" : "scopes"} ·{" "}
                    <span className="tabular-nums">{tok.rateLimitPerMin ?? 180}</span>/min
                    {tok.trustLevel ? ` · L${tok.trustLevel}` : ""}
                    {tok.expiresAt ? ` · ${ar ? "ينتهي" : "exp"} ${new Date(tok.expiresAt).toLocaleDateString()}` : ""}
                  </div>
                </div>
                {tok.status === "active" && (
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={5}
                        max={3000}
                        aria-label={ar ? `حد الطلبات للرمز ${tok.name}` : `Rate limit for ${tok.name}`}
                        value={rateDrafts[tok.id] ?? String(tok.rateLimitPerMin ?? 180)}
                        onChange={(e) =>
                          setRateDrafts((prev) => ({ ...prev, [tok.id]: e.target.value }))
                        }
                        className="h-8 w-20 rounded-md border border-border bg-background px-2 font-mono text-xs tabular-nums"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 whitespace-nowrap px-2 text-xs"
                        disabled={
                          updatingRateId === tok.id ||
                          (rateDrafts[tok.id] === undefined ||
                            Number(rateDrafts[tok.id]) === (tok.rateLimitPerMin ?? 180))
                        }
                        onClick={() => void handleUpdateTokenRateLimit(tok.id, tok.rateLimitPerMin ?? 180)}
                      >
                        {ar ? "تطبيق" : "Save"}
                      </Button>
                    </div>
                    <select
                      aria-label={ar ? `مستوى الثقة للرمز ${tok.name}` : `Trust level for ${tok.name}`}
                      disabled={updatingTokenTrustId === tok.id}
                      value={tok.trustLevel ? String(tok.trustLevel) : "default"}
                      onChange={(e) => void handleUpdateTokenTrustLevel(tok.id, e.target.value)}
                      className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                    >
                      <option value="default">{ar ? "ثقة: افتراضي" : "Trust: Default"}</option>
                      <option value="1">L1 · Strict</option>
                      <option value="2">L2 · Standard</option>
                      <option value="3">L3 · Guided</option>
                      <option value="4">L4 · Trusted</option>
                      <option value="5">L5 · Autonomous</option>
                    </select>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="whitespace-nowrap"
                      onClick={() => setRevokeTarget(tok)}
                    >
                      {ar ? "إلغاء" : "Revoke"}
                    </Button>
                  </div>
                )}
              </li>
            ))}
            {tokens.length === 0 && (
              <li className="py-4 text-xs text-muted-foreground">
                {ar ? "لا توجد رموز عميل مصدرة بعد." : "No client tokens issued yet."}
              </li>
            )}
          </ul>
        </div>

        <div className="rounded-lg border border-border bg-card p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              {ar ? "نقطة اتصال Streamable HTTP (/mcp)" : "Streamable HTTP Endpoint (/mcp)"}
            </h3>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="shrink-0 whitespace-nowrap"
              onClick={() => void onCopy(mcpClientConfigJson, ar ? "تم نسخ إعداد JSON" : "Config JSON copied")}
            >
              <Copy className="size-3.5" />
              {ar ? "نسخ الإعداد" : "Copy JSON"}
            </Button>
          </div>
          <div className="flex items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs">
            <code className="flex-1 truncate font-mono">
              <bdi dir="ltr">{mcpEndpointUrl}</bdi>
            </code>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={() => void onCopy(mcpEndpointUrl, ar ? "تم نسخ الرابط" : "URL copied")}
              aria-label="Copy MCP endpoint URL"
            >
              <Copy className="size-3.5" />
            </Button>
          </div>
          <pre
            dir="ltr"
            className="overflow-x-auto rounded-md border border-border bg-background p-2.5 font-mono text-[11px] leading-relaxed"
          >
            {mcpClientConfigJson}
          </pre>
        </div>
      </div>

      {/* Issue Token Dialog */}
      <Dialog open={issueOpen} onOpenChange={setIssueOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{ar ? "إصدار رمز عميل MCP" : "Issue Scoped MCP Token"}</DialogTitle>
            <DialogDescription>
              {ar
                ? "يظهر الرمز السري مرة واحدة فقط عند الإنشاء."
                : "Mint a scoped Bearer token for external MCP clients. The raw secret is shown once."}
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={(e) => void handleIssueToken(e)}>
            <div>
              <label className="mb-1 block text-xs font-medium">{ar ? "اسم العميل" : "Client label"}</label>
              <input
                required
                value={tokenName}
                onChange={(e) => setTokenName(e.target.value)}
                placeholder={ar ? "مثال: Claude Desktop" : "e.g. Claude Desktop"}
                maxLength={80}
                className="h-9 w-full rounded-md border border-border bg-background px-3 text-xs"
              />
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium">
                  {ar ? "الصلاحيات الممنوحة" : "Granted scopes"} (
                  <span className="font-mono tabular-nums">
                    {selectedScopes.length}/{allCatalogScopes.length || 25}
                  </span>
                  )
                </span>
                <div className="flex flex-wrap gap-1">
                  {tokenPresets.length > 0 ? (
                    tokenPresets.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          scopesTouchedRef.current = true;
                          setSelectedScopes(preset.scopes);
                          setTokenExpiryDays(
                            preset.defaultExpiryDays === null ? "never" : String(preset.defaultExpiryDays),
                          );
                          setTokenRateLimit(String(preset.defaultRateLimitPerMin));
                        }}
                        title={ar ? preset.descriptionAr : preset.description}
                        className="rounded border border-border bg-background px-2 py-0.5 text-[11px] hover:bg-muted"
                      >
                        {ar ? preset.labelAr : preset.label}
                      </button>
                    ))
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          scopesTouchedRef.current = true;
                          setSelectedScopes(
                            READ_ONLY_PRESET.filter(
                              (s) => allCatalogScopes.length === 0 || allCatalogScopes.includes(s),
                            ),
                          );
                        }}
                        className="rounded border border-border bg-background px-2 py-0.5 text-[11px] hover:bg-muted"
                      >
                        {ar ? "قراءة فقط" : "Read-only"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          scopesTouchedRef.current = true;
                          setSelectedScopes(
                            STANDARD_PRESET.filter(
                              (s) => allCatalogScopes.length === 0 || allCatalogScopes.includes(s),
                            ),
                          );
                        }}
                        className="rounded border border-border bg-background px-2 py-0.5 text-[11px] hover:bg-muted"
                      >
                        {ar ? "قياسي + موافقات" : "Standard"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          scopesTouchedRef.current = true;
                          setSelectedScopes(
                            allCatalogScopes.length ? [...allCatalogScopes] : STANDARD_PRESET,
                          );
                        }}
                        className="rounded border border-border bg-background px-2 py-0.5 text-[11px] hover:bg-muted"
                      >
                        {ar ? "الحزمة الكاملة" : "Full suite"}
                      </button>
                    </>
                  )}
                </div>
              </div>
              <div className="grid max-h-48 grid-cols-2 gap-1.5 overflow-y-auto rounded-md border border-border bg-background p-2.5 sm:grid-cols-3">
                {(allCatalogScopes.length ? allCatalogScopes : STANDARD_PRESET).map((scope) => {
                  const checked = selectedScopes.includes(scope);
                  return (
                    <label
                      key={scope}
                      className="flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 text-[11px] hover:bg-muted/50"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleScope(scope)}
                        className="size-3.5 accent-primary"
                      />
                      <span className="truncate font-mono">
                        <bdi dir="ltr">{scope}</bdi>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium">{ar ? "تاريخ الانتهاء" : "Expiry"}</label>
                <select
                  value={tokenExpiryDays}
                  onChange={(e) => setTokenExpiryDays(e.target.value)}
                  className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs"
                >
                  <option value="7">{ar ? "7 أيام" : "7 days"}</option>
                  <option value="30">{ar ? "30 يوماً" : "30 days"}</option>
                  <option value="90">{ar ? "90 يوماً" : "90 days"}</option>
                  <option value="365">{ar ? "سنة واحدة" : "1 year"}</option>
                  <option value="never">{ar ? "بدون انتهاء" : "Never"}</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">
                  {ar ? "الحد الأقصى (طلب/دقيقة)" : "Rate limit (req/min)"}
                </label>
                <input
                  type="number"
                  min={5}
                  max={3000}
                  value={tokenRateLimit}
                  onChange={(e) => setTokenRateLimit(e.target.value)}
                  className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs font-mono tabular-nums"
                />
                <div className="mt-1 flex flex-wrap gap-1">
                  {[120, 240, 600, 1200].map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setTokenRateLimit(String(val))}
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                        Number(tokenRateLimit) === val
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {val}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">
                  {ar ? "مستوى الثقة" : "Client Trust Level"}
                </label>
                <select
                  value={tokenTrustLevel}
                  onChange={(e) => setTokenTrustLevel(e.target.value)}
                  className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs"
                >
                  <option value="default">{ar ? "افتراضي" : "Default"}</option>
                  <option value="1">L1 · Strict</option>
                  <option value="2">L2 · Standard</option>
                  <option value="3">L3 · Guided</option>
                  <option value="4">L4 · Trusted</option>
                  <option value="5">L5 · Autonomous</option>
                </select>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setIssueOpen(false)}>
                {ar ? "إلغاء" : "Cancel"}
              </Button>
              <Button type="submit" size="sm" disabled={issuingToken}>
                <KeyRound className="size-3.5" />
                {ar ? "إصدار الرمز" : "Issue Token"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Revoke Token Confirmation Dialog */}
      <Dialog open={revokeTarget !== null} onOpenChange={(open) => !open && setRevokeTarget(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{ar ? "إلغاء رمز العميل؟" : "Revoke Client Token?"}</DialogTitle>
            <DialogDescription>
              {ar
                ? "سيتوقف العميل فوراً عن الاتصال باستخدام:"
                : "Clients using this token will lose MCP access immediately:"}{" "}
              <strong className="font-medium text-foreground">{revokeTarget?.name}</strong>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setRevokeTarget(null)}>
              {ar ? "تراجع" : "Cancel"}
            </Button>
            <Button type="button" variant="destructive" size="sm" onClick={() => void handleConfirmRevoke()}>
              {ar ? "تأكيد الإلغاء" : "Revoke Token"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
