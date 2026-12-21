"use client";

import * as React from "react";
import type { DeviceRecord } from "@myshell/contracts";
import { Copy, KeyRound, Pencil, RefreshCw, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLocale, authFetch } from "@/components/providers";

interface DeviceManagementActionsProps {
  device: DeviceRecord;
  onUpdated: () => Promise<void>;
}

export function DeviceManagementActions({ device, onUpdated }: DeviceManagementActionsProps) {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [name, setName] = React.useState(device.name);
  const [savingName, setSavingName] = React.useState(false);
  const [repairing, setRepairing] = React.useState(false);
  const [agentToken, setAgentToken] = React.useState("");

  React.useEffect(() => {
    setName(device.name);
    setAgentToken("");
  }, [device.id, device.name]);

  const saveName = async () => {
    const nextName = name.trim();
    if (!nextName || nextName.length > 64) {
      toast.error(ar ? "الاسم مطلوب وبحد أقصى 64 حرفًا" : "Name is required (64 characters max)");
      return;
    }
    if (nextName === device.name) return;
    setSavingName(true);
    try {
      const response = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: nextName }),
      });
      if (!response.ok) throw new Error("rename-failed");
      await onUpdated();
      toast.success(ar ? "تم تحديث اسم الجهاز" : "Device name updated");
    } catch {
      toast.error(ar ? "تعذر تحديث اسم الجهاز" : "Could not update device name");
    } finally {
      setSavingName(false);
    }
  };

  const repairAgent = async () => {
    setRepairing(true);
    setAgentToken("");
    try {
      const response = await authFetch(`/v1/devices/${encodeURIComponent(device.id)}/rotate-token`, {
        method: "POST",
      });
      if (!response.ok) throw new Error("repair-failed");
      const data = (await response.json()) as { agentToken?: string };
      if (!data.agentToken) throw new Error("missing-token");
      setAgentToken(data.agentToken);
      await onUpdated();
      toast.success(ar ? "تم إصدار رمز جديد للوكيل" : "A new agent credential was issued");
    } catch {
      toast.error(ar ? "تعذر إصلاح اتصال الوكيل" : "Could not repair the agent connection");
    } finally {
      setRepairing(false);
    }
  };

  const copyToken = async () => {
    try {
      await navigator.clipboard.writeText(agentToken);
      toast.success(ar ? "تم نسخ الرمز" : "Credential copied");
    } catch {
      toast.error(ar ? "تعذر نسخ الرمز؛ انسخه يدويًا" : "Copy failed; copy the credential manually");
    }
  };

  return (
    <section className="space-y-3">
      <div className="space-y-1.5">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Pencil className="size-4" aria-hidden="true" />
          {ar ? "إدارة الجهاز" : "Device management"}
        </div>
        <label htmlFor="device-display-name" className="text-xs text-muted-foreground">
          {ar ? "اسم الجهاز" : "Device name"}
        </label>
        <div className="flex gap-2">
          <Input
            id="device-display-name"
            value={name}
            maxLength={64}
            onChange={(event) => setName(event.target.value)}
            className="min-h-[42px]"
          />
          <Button
            type="button"
            onClick={() => void saveName()}
            disabled={savingName || !name.trim() || name.trim() === device.name}
            className="min-h-[42px] shrink-0"
          >
            <Save className="size-4" aria-hidden="true" />
            <span>{ar ? "حفظ" : "Save"}</span>
          </Button>
        </div>
      </div>

      <div className="rounded-lg border p-3 space-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <KeyRound className="size-4" aria-hidden="true" />
          {ar ? "إصلاح اتصال الوكيل" : "Repair agent connection"}
        </div>
        <p className="text-xs text-muted-foreground">
          {ar
            ? "إصدار رمز جديد يبطل الرمز السابق ويفصل الاتصال الحالي. حدّث إعدادات الوكيل بالرمز الجديد ثم أعد تشغيله."
            : "Issuing a new credential invalidates the old one and disconnects the current agent. Update the agent configuration with the new credential, then restart it."}
        </p>
        {agentToken && (
          <div className="space-y-2 rounded-lg border border-dashed p-3">
            <p className="text-xs font-medium">
              {ar
                ? "على الجهاز نفسه، حدّث الحزمة وشغّل الأمر التالي ثم الصق الرمز عند الطلب (تُعاد تشغيل الخدمة تلقائياً إذا كانت مثبتة):"
                : "On the device itself, run this command and paste the credential when prompted (auto-restarts the service if installed):"}
            </p>
            <div className="flex items-start gap-2">
              <code dir="ltr" className="block flex-1 break-all rounded bg-muted p-2 text-xs font-mono">
                {typeof window !== "undefined"
                  ? `mkdir -p ~/.myshell && curl -fsSL ${window.location.origin}/agent.mjs -o ~/.myshell/agent.mjs && chmod 700 ~/.myshell/agent.mjs && node ~/.myshell/agent.mjs --replace-token`
                  : "node ~/.myshell/agent.mjs --replace-token"}
              </code>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={async () => {
                  const cmd =
                    typeof window !== "undefined"
                      ? `mkdir -p ~/.myshell && curl -fsSL ${window.location.origin}/agent.mjs -o ~/.myshell/agent.mjs && chmod 700 ~/.myshell/agent.mjs && node ~/.myshell/agent.mjs --replace-token`
                      : "node ~/.myshell/agent.mjs --replace-token";
                  try {
                    await navigator.clipboard.writeText(cmd);
                    toast.success(ar ? "تم نسخ الأمر" : "Command copied");
                  } catch {
                    toast.error(ar ? "تعذر نسخ الأمر" : "Copy failed");
                  }
                }}
              >
                <Copy className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground" dir="ltr">
              Windows (PowerShell): <code>node &quot;$env:USERPROFILE\.myshell\agent.mjs&quot; --replace-token</code>
            </p>
            <p className="text-xs text-muted-foreground">
              {ar
                ? "يُحدّث الأمر ملف الاعتماد المحلي بصلاحيات 0600 دون تمرير الرمز في سجل الأوامر أو وسائط العملية."
                : "This securely updates the local credential file with mode 0600 without exposing the token in shell history or process arguments."}
            </p>
          </div>
        )}
        <Button
          type="button"
          variant="outline"
          onClick={() => void repairAgent()}
          disabled={repairing || device.status === "revoked"}
          className="w-full min-h-[42px]"
        >
          <RefreshCw className={`size-4 ${repairing ? "animate-spin" : ""}`} aria-hidden="true" />
          {ar ? "إصدار رمز إصلاح جديد" : "Issue repair credential"}
        </Button>
        {agentToken && (
          <div className="space-y-2 rounded-md bg-muted/60 p-3">
            <p className="text-xs font-medium">
              {ar ? "احفظ الرمز الآن؛ لن يظهر مرة أخرى." : "Save this credential now; it will not be shown again."}
            </p>
            <code dir="ltr" className="block break-all rounded border bg-background p-2 text-xs">
              {agentToken}
            </code>
            <Button type="button" variant="secondary" onClick={() => void copyToken()} className="w-full">
              <Copy className="size-4" aria-hidden="true" />
              {ar ? "نسخ الرمز" : "Copy credential"}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
