"use client";

import * as React from "react";
import { ExternalLink, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { CostRow, WebLinkRow } from "./types";

interface CostsTabProps {
  ar: boolean;
  costs: CostRow[];
  totalsByCurrency: Record<string, number>;
  links: WebLinkRow[];
  onPostJson: (url: string, body: unknown, successMsg: string) => Promise<boolean>;
  onDeleteItem: (url: string, successMsg: string) => Promise<void>;
}

export function CostsTab({
  ar,
  costs,
  totalsByCurrency,
  links,
  onPostJson,
  onDeleteItem,
}: CostsTabProps) {
  const [addCostOpen, setAddCostOpen] = React.useState(false);
  const [costLabel, setCostLabel] = React.useState("");
  const [costProvider, setCostProvider] = React.useState("");
  const [costAmount, setCostAmount] = React.useState("");
  const [costCurrency, setCostCurrency] = React.useState("USD");

  const [addLinkOpen, setAddLinkOpen] = React.useState(false);
  const [linkName, setLinkName] = React.useState("");
  const [linkUrl, setLinkUrl] = React.useState("");

  const [deleteTarget, setDeleteTarget] = React.useState<{
    kind: "cost" | "link";
    id: string;
    name: string;
  } | null>(null);

  const handleAddCost = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onPostJson(
      "/v1/mcp-suite/costs",
      { label: costLabel, provider: costProvider, monthlyAmount: Number(costAmount), currency: costCurrency },
      ar ? "تم حفظ التكلفة" : "Cost saved",
    );
    if (ok) {
      setCostLabel("");
      setCostProvider("");
      setCostAmount("");
      setAddCostOpen(false);
    }
  };

  const handleAddLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onPostJson(
      "/v1/mcp-suite/web-links",
      { name: linkName, url: linkUrl },
      ar ? "تم حفظ الرابط" : "Link saved",
    );
    if (ok) {
      setLinkName("");
      setLinkUrl("");
      setAddLinkOpen(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    if (deleteTarget.kind === "cost") {
      await onDeleteItem(
        `/v1/mcp-suite/costs/${encodeURIComponent(deleteTarget.id)}`,
        ar ? "تم حذف التكلفة" : "Cost deleted",
      );
    } else {
      await onDeleteItem(
        `/v1/mcp-suite/web-links/${encodeURIComponent(deleteTarget.id)}`,
        ar ? "تم حذف الرابط" : "Link deleted",
      );
    }
    setDeleteTarget(null);
  };

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">
                {ar ? "تكاليف الخوادم الشهرية" : "Monthly Server Costs"}
              </h3>
              <div className="mt-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                {Object.entries(totalsByCurrency).map(([cur, total], idx) => (
                  <span key={cur}>
                    {idx > 0 ? " · " : ""}
                    <bdi dir="ltr">{total.toFixed(2)} {cur}/mo</bdi>
                  </span>
                ))}
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              onClick={() => setAddCostOpen(true)}
            >
              <Plus className="size-3.5" />
              {ar ? "إضافة تكلفة" : "Add Cost"}
            </Button>
          </div>
          <ul className="divide-y divide-border">
            {costs.map((cost) => (
              <li key={cost.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-foreground">{cost.label}</div>
                  <div className="text-muted-foreground">
                    {cost.provider || "—"} · {cost.billingCycle}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono tabular-nums">
                    <bdi dir="ltr">{cost.monthlyAmount.toFixed(2)} {cost.currency}</bdi>
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setDeleteTarget({ kind: "cost", id: cost.id, name: cost.label })}
                    aria-label="Delete cost"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </li>
            ))}
            {costs.length === 0 && (
              <li className="py-4 text-xs text-muted-foreground">
                {ar ? "لم يتم تسجيل تكاليف بعد." : "No server costs tracked yet."}
              </li>
            )}
          </ul>
        </div>

        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              {ar ? "خزانة الروابط الداخلية" : "Internal Web Links"}
            </h3>
            <Button
              type="button"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              onClick={() => setAddLinkOpen(true)}
            >
              <Plus className="size-3.5" />
              {ar ? "إضافة رابط" : "Add Link"}
            </Button>
          </div>
          <ul className="divide-y divide-border">
            {links.map((link) => (
              <li key={link.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                <div className="min-w-0 flex-1">
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-foreground hover:underline"
                  >
                    <span>{link.name}</span>
                    <ExternalLink className="size-3 text-muted-foreground" />
                  </a>
                  <div className="truncate font-mono text-muted-foreground">
                    <bdi dir="ltr">{link.url}</bdi>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setDeleteTarget({ kind: "link", id: link.id, name: link.name })}
                  aria-label="Delete link"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </li>
            ))}
            {links.length === 0 && (
              <li className="py-4 text-xs text-muted-foreground">
                {ar ? "لا توجد روابط محفوظة بعد." : "No internal web links saved yet."}
              </li>
            )}
          </ul>
        </div>
      </div>

      {/* Add Cost Dialog */}
      <Dialog open={addCostOpen} onOpenChange={setAddCostOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{ar ? "إضافة تكلفة خادم شهرية" : "Add Monthly Server Cost"}</DialogTitle>
            <DialogDescription>
              {ar ? "تتبع مصاريف الخوادم والخدمات الشهرية عبر الأجهزة." : "Track recurring infrastructure expenses alongside fleet inventory."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleAddCost(e)} className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">{ar ? "الاسم أو الخطة" : "Server / Plan"}</label>
              <input
                required
                value={costLabel}
                onChange={(e) => setCostLabel(e.target.value)}
                placeholder={ar ? "مثال: خادم الإنتاج" : "e.g. Hetzner AX41"}
                className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">{ar ? "المزود" : "Provider"}</label>
              <input
                value={costProvider}
                onChange={(e) => setCostProvider(e.target.value)}
                placeholder="AWS · Hetzner · Cloudflare"
                className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2 space-y-1">
                <label className="text-xs font-medium">{ar ? "التكلفة الشهرية" : "Monthly Amount"}</label>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0"
                  value={costAmount}
                  onChange={(e) => setCostAmount(e.target.value)}
                  placeholder="12.00"
                  className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">{ar ? "العملة" : "Currency"}</label>
                <input
                  value={costCurrency}
                  onChange={(e) => setCostCurrency(e.target.value)}
                  maxLength={6}
                  className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs font-mono uppercase"
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setAddCostOpen(false)}>
                {ar ? "إلغاء" : "Cancel"}
              </Button>
              <Button type="submit" size="sm">
                <Plus className="size-3.5" />
                {ar ? "حفظ التكلفة" : "Save Cost"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add Link Dialog */}
      <Dialog open={addLinkOpen} onOpenChange={setAddLinkOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{ar ? "حفظ رابط داخلي" : "Save Internal Web Link"}</DialogTitle>
            <DialogDescription>
              {ar ? "احفظ اختصارات لوحات التحكم والخدمات الداخلية." : "Bookmark internal consoles, runbooks, and service endpoints."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleAddLink(e)} className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">{ar ? "اسم الموقع" : "Site Name"}</label>
              <input
                required
                value={linkName}
                onChange={(e) => setLinkName(e.target.value)}
                placeholder={ar ? "لوحة Grafana" : "Grafana Dashboard"}
                className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">{ar ? "الرابط" : "URL"}</label>
              <input
                required
                type="url"
                dir="ltr"
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://internal.example"
                className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs font-mono"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setAddLinkOpen(false)}>
                {ar ? "إلغاء" : "Cancel"}
              </Button>
              <Button type="submit" size="sm">
                <Plus className="size-3.5" />
                {ar ? "حفظ الرابط" : "Save Link"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {deleteTarget?.kind === "cost"
                ? ar ? "حذف سجل التكلفة؟" : "Delete Cost Entry?"
                : ar ? "حذف الرابط الداخلي؟" : "Delete Web Link?"}
            </DialogTitle>
            <DialogDescription>
              {ar ? "سيتم إزالة هذا السجل:" : "This entry will be removed:"}{" "}
              <strong className="font-medium text-foreground">{deleteTarget?.name}</strong>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setDeleteTarget(null)}>
              {ar ? "إلغاء" : "Cancel"}
            </Button>
            <Button type="button" variant="destructive" size="sm" onClick={() => void handleConfirmDelete()}>
              {ar ? "حذف" : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
