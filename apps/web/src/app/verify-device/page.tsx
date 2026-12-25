"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { DeviceVerificationMethod, DeviceVerificationRecord } from "@myshell/contracts";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Fingerprint,
  Globe,
  KeyRound,
  Loader2,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authFetch, useAuth, useLocale } from "@/components/providers";

function formatMethodLabel(method: DeviceVerificationMethod, ar: boolean): string {
  switch (method) {
    case "qr_code":
      return ar ? "رمز QR طرفي" : "Terminal QR code";
    case "pairing_code":
      return ar ? "رمز إقران لمرة واحدة" : "Pairing code";
    case "setup_key":
      return ar ? "مفتاح إعداد" : "Setup key";
    case "token":
      return ar ? "رمز وصول مباشر" : "Headless token";
    case "ed25519_challenge":
      return ar ? "تحدي مفتاح Ed25519" : "Ed25519 key challenge";
    case "web_url":
    default:
      return ar ? "رابط تحقق عبر الويب" : "Web verification URL";
  }
}

function VerifyDeviceContent() {
  const searchParams = useSearchParams();
  const { user, authLoading } = useAuth();
  const { locale, dir } = useLocale();
  const ar = locale === "ar";
  const initialCode = searchParams.get("code")?.trim() ?? "";

  const [codeInput, setCodeInput] = React.useState(initialCode);
  const [activeCode, setActiveCode] = React.useState(initialCode);
  const [verification, setVerification] = React.useState<DeviceVerificationRecord | null>(null);
  const [deviceName, setDeviceName] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [submitting, setSubmitting] = React.useState<"approve" | "deny" | null>(null);
  const [approvedDeviceId, setApprovedDeviceId] = React.useState<string | null>(null);
  const [copiedCode, setCopiedCode] = React.useState(false);

  const handleCopyCode = async () => {
    if (!verification?.userCode) return;
    try {
      await navigator.clipboard.writeText(verification.userCode);
      setCopiedCode(true);
      toast.success(ar ? "تم نسخ رمز التحقق." : "Verification code copied.");
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      toast.error(ar ? "تعذر نسخ رمز التحقق." : "Could not copy verification code.");
    }
  };

  const lookupCode = React.useCallback(async (raw: string) => {
    const cleaned = raw.trim();
    if (!cleaned) return;
    setLoading(true);
    setError("");
    setApprovedDeviceId(null);
    try {
      const res = await authFetch(
        `/v1/devices/verify/lookup?code=${encodeURIComponent(cleaned)}`,
        { cache: "no-store" },
      );
      if (res.status === 401) {
        setError(ar ? "يرجى تسجيل الدخول أولاً للموافقة على الجهاز." : "Sign in first to verify and approve this device.");
        setVerification(null);
        return;
      }
      if (res.status === 404) {
        setError(ar ? "رمز التحقق غير موجود أو انتهت صلاحيته." : "Verification code not found or no longer available.");
        setVerification(null);
        return;
      }
      if (!res.ok) {
        setError(ar ? "تعذر التحقق من رمز الجهاز." : "Could not load verification request.");
        setVerification(null);
        return;
      }
      const data = (await res.json()) as { verification: DeviceVerificationRecord };
      setVerification(data.verification);
      setDeviceName(data.verification.label || data.verification.hostname || "");
      setActiveCode(data.verification.userCode);
      if (data.verification.status === "approved" && data.verification.deviceId) {
        setApprovedDeviceId(data.verification.deviceId);
      }
    } catch {
      setError(ar ? "تعذر الاتصال بالخادم." : "Unable to reach the server.");
      setVerification(null);
    } finally {
      setLoading(false);
    }
  }, [ar]);

  React.useEffect(() => {
    if (!authLoading && user && initialCode) {
      setCodeInput(initialCode);
      void lookupCode(initialCode);
    }
  }, [authLoading, user, initialCode, lookupCode]);

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void lookupCode(codeInput);
  };

  const handleApprove = async () => {
    if (!verification) return;
    setSubmitting("approve");
    setError("");
    try {
      const res = await authFetch("/v1/devices/verify/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: verification.userCode,
          name: deviceName.trim() || verification.label || verification.hostname,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        verification?: DeviceVerificationRecord;
        device?: { id: string };
        error?: string;
      };
      if (!res.ok || !payload.verification) {
        throw new Error(payload.error || "approve-failed");
      }
      setVerification(payload.verification);
      setApprovedDeviceId(payload.device?.id ?? payload.verification.deviceId ?? null);
      toast.success(ar ? "تمت الموافقة على الجهاز بنجاح." : "Device verified and approved.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "approve-failed";
      setError(
        msg === "verification-expired"
          ? ar
            ? "انتهت صلاحية رمز التحقق."
            : "This verification request has expired."
          : ar
            ? "تعذرت الموافقة على الجهاز."
            : "Could not approve this device.",
      );
    } finally {
      setSubmitting(null);
    }
  };

  const handleDeny = async () => {
    if (!verification) return;
    setSubmitting("deny");
    setError("");
    try {
      const res = await authFetch("/v1/devices/verify/deny", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: verification.userCode }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        verification?: DeviceVerificationRecord;
        error?: string;
      };
      if (!res.ok || !payload.verification) {
        throw new Error(payload.error || "deny-failed");
      }
      setVerification(payload.verification);
      toast.success(ar ? "تم رفض طلب التحقق." : "Verification request denied.");
    } catch {
      setError(ar ? "تعذر رفض طلب التحقق." : "Could not deny this verification request.");
    } finally {
      setSubmitting(null);
    }
  };

  const BackIcon = dir === "rtl" ? ArrowRight : ArrowLeft;
  const MethodIcon =
    verification?.verificationMethod === "qr_code"
      ? QrCode
      : verification?.verificationMethod === "ed25519_challenge"
        ? Fingerprint
        : verification?.verificationMethod === "pairing_code"
          ? KeyRound
          : verification?.verificationMethod === "token"
            ? Terminal
            : Globe;

  return (
    <main className="min-h-screen bg-background text-foreground px-4 py-10 sm:py-16">
      <div className="mx-auto max-w-lg space-y-6">
        <div className="flex items-center justify-between gap-3">
          <Link
            href="/devices"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <BackIcon className="size-4" aria-hidden="true" />
            <span>{ar ? "العودة إلى الأجهزة" : "Back to devices"}</span>
          </Link>
        </div>

        <div className="rounded-xl border bg-card p-6 sm:p-7 space-y-6">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-lg border bg-muted/50 text-foreground shrink-0">
                <ShieldCheck className="size-4" aria-hidden="true" />
              </div>
              <h1 className="text-xl font-semibold tracking-tight">
                {ar ? "التحقق من الجهاز" : "Verify device"}
              </h1>
            </div>
            <p className="text-sm text-muted-foreground leading-relaxed">
              {ar
                ? "راجع تفاصيل الخادم وبصمة المفتاح قبل ربطه بمساحة العمل الخاصة بك."
                : "Confirm the host details and key fingerprint before authorizing this agent on your workspace."}
            </p>
          </div>

          {authLoading ? (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              <span>{ar ? "جارٍ التحقق من الجلسة..." : "Checking session..."}</span>
            </div>
          ) : !user ? (
            <div className="rounded-lg border bg-muted/30 p-4 space-y-3">
              <div className="flex items-start gap-2.5 text-sm">
                <ShieldAlert className="size-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-muted-foreground">
                  {ar
                    ? "يجب تسجيل الدخول إلى لوحة MyShell للموافقة على ربط الجهاز."
                    : "You need to sign in to MyShell before approving a device connection."}
                </p>
              </div>
              <Button asChild className="w-full min-h-[42px]">
                <Link href="/">{ar ? "تسجيل الدخول" : "Sign in"}</Link>
              </Button>
            </div>
          ) : (
            <>
              <form onSubmit={handleLookupSubmit} className="space-y-2.5">
                <Label htmlFor="verify-code-input" className="text-xs font-medium">
                  {ar ? "رمز التحقق" : "Verification code"}
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="verify-code-input"
                    dir="ltr"
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                    placeholder="2HYD-3DJD3"
                    className="font-mono tabular-nums min-h-[42px] flex-1"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <Button
                    type="submit"
                    variant="outline"
                    disabled={loading || !codeInput.trim()}
                    className="min-h-[42px] shrink-0"
                  >
                    {loading ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <span>{ar ? "بحث" : "Look up"}</span>
                    )}
                  </Button>
                </div>
              </form>

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-sm text-destructive"
                >
                  <AlertTriangle className="size-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              {verification && (
                <div className="space-y-5 border-t pt-5">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                        <MethodIcon className="size-3.5" aria-hidden="true" />
                        <span>{formatMethodLabel(verification.verificationMethod, ar)}</span>
                      </span>
                      <span
                        className={`font-medium ${
                          verification.status === "pending"
                            ? "text-amber-700 dark:text-amber-400"
                            : verification.status === "approved" || verification.status === "consumed"
                              ? "text-emerald-700 dark:text-emerald-400"
                              : "text-destructive"
                        }`}
                      >
                        {verification.status === "pending"
                          ? ar
                            ? "بانتظار الموافقة"
                            : "Pending approval"
                          : verification.status === "approved" || verification.status === "consumed"
                            ? ar
                              ? "تمت الموافقة"
                              : "Approved"
                            : verification.status === "denied"
                              ? ar
                                ? "مرفوض"
                                : "Denied"
                              : ar
                                ? "منتهي الصلاحية"
                                : "Expired"}
                      </span>
                    </div>

                    <div className="rounded-lg border bg-muted/30 p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <div
                          dir="ltr"
                          className="font-mono text-lg font-semibold tracking-wider text-foreground tabular-nums select-all"
                        >
                          {verification.userCode}
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void handleCopyCode()}
                          className="min-h-[34px] whitespace-nowrap shrink-0"
                          aria-label={ar ? "نسخ رمز التحقق" : "Copy verification code"}
                        >
                          {copiedCode ? (
                            <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                          ) : (
                            <Copy className="size-3.5" aria-hidden="true" />
                          )}
                          <span>{copiedCode ? (ar ? "تم النسخ" : "Copied") : (ar ? "نسخ الرمز" : "Copy code")}</span>
                        </Button>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                        <span dir="ltr" className="font-mono text-foreground">{verification.hostname}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono uppercase">{verification.platform}/{verification.arch}</span>
                        {verification.ipHint && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span dir="ltr" className="font-mono tabular-nums">{verification.ipHint}</span>
                          </>
                        )}
                      </div>
                      {verification.publicKeyFingerprint && (
                        <div className="flex items-start gap-2 border-t pt-2.5 text-xs">
                          <Fingerprint className="size-3.5 text-muted-foreground shrink-0 mt-0.5" aria-hidden="true" />
                          <div className="min-w-0">
                            <div className="text-muted-foreground">
                              {ar ? "بصمة مفتاح الجهاز (Ed25519)" : "Device public key fingerprint (Ed25519)"}
                            </div>
                            <div dir="ltr" className="font-mono text-foreground tabular-nums break-all">
                              {verification.publicKeyFingerprint}
                            </div>
                          </div>
                        </div>
                      )}
                      <div className="text-[11px] text-muted-foreground tabular-nums">
                        {ar ? "ينتهي في: " : "Expires: "}
                        {new Intl.DateTimeFormat(ar ? "ar" : "en", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        }).format(new Date(verification.expiresAt))}
                      </div>
                    </div>
                  </div>

                  {verification.status === "pending" && (
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <Label htmlFor="verify-device-name" className="text-xs font-medium">
                          {ar ? "اسم الجهاز في لوحة التحكم" : "Device display name"}
                        </Label>
                        <Input
                          id="verify-device-name"
                          value={deviceName}
                          onChange={(e) => setDeviceName(e.target.value)}
                          placeholder={verification.hostname}
                          className="min-h-[42px]"
                        />
                      </div>

                      <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={submitting !== null}
                          onClick={() => void handleDeny()}
                          className="min-h-[42px] sm:flex-1"
                        >
                          {submitting === "deny" ? (
                            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <XCircle className="size-4" aria-hidden="true" />
                          )}
                          <span>{ar ? "رفض" : "Deny"}</span>
                        </Button>
                        <Button
                          type="button"
                          disabled={submitting !== null}
                          onClick={() => void handleApprove()}
                          className="min-h-[42px] sm:flex-1"
                        >
                          {submitting === "approve" ? (
                            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <CheckCircle2 className="size-4" aria-hidden="true" />
                          )}
                          <span>{ar ? "موافقة وربط الجهاز" : "Approve device"}</span>
                        </Button>
                      </div>
                    </div>
                  )}

                  {(verification.status === "approved" || verification.status === "consumed") && (
                    <div className="space-y-3">
                      <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3.5 py-3 text-sm text-emerald-800 dark:text-emerald-300">
                        <CheckCircle2 className="size-4 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>
                          {ar
                            ? "تم ربط الجهاز بنجاح. يمكنك الآن العودة للطرفية لإكمال بدء الخدمة."
                            : "This device is verified. You can return to your terminal to finish starting the agent."}
                        </span>
                      </div>
                      {approvedDeviceId && (
                        <Button asChild variant="outline" className="w-full min-h-[42px]">
                          <Link href={`/devices/${encodeURIComponent(approvedDeviceId)}`}>
                            {ar ? "فتح صفحة الجهاز" : "Open device"}
                          </Link>
                        </Button>
                      )}
                    </div>
                  )}

                  {(verification.status === "denied" || verification.status === "expired") && (
                    <p className="text-xs text-muted-foreground">
                      {ar
                        ? "شغّل myshell-agent verify-device مرة أخرى على الخادم لإنشاء طلب جديد."
                        : "Run myshell-agent verify-device again on the host to start a new verification request."}
                    </p>
                  )}
                </div>
              )}

              {!verification && !loading && !error && !activeCode && (
                <p className="text-xs text-muted-foreground border-t pt-4 leading-relaxed">
                  {ar
                    ? "شغّل الأمر التالي على الخادم البعيد لعرض رمز التحقق:"
                    : "Run this command on your remote host to generate a verification code:"}
                  <code dir="ltr" className="mt-2 block rounded-md border bg-muted/50 px-3 py-2 font-mono text-[11px] break-all">
                    myshell-agent verify-device --qr
                  </code>
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
}

export default function VerifyDevicePage() {
  return (
    <React.Suspense
      fallback={
        <main className="min-h-screen bg-background flex items-center justify-center p-6">
          <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden="true" />
        </main>
      }
    >
      <VerifyDeviceContent />
    </React.Suspense>
  );
}
