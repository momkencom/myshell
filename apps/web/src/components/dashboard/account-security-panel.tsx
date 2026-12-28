"use client";

import * as React from "react";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  Fingerprint,
  HardDrive,
  KeyRound,
  Laptop,
  Lock,
  LogOut,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale, useAuth } from "@/components/providers";
import {
  STORAGE_CHANGE_EVENT,
  STORAGE_KEYS,
  clearMyShellPreferences,
  listMyShellStorageEntries,
  removeStorageKey,
  type StorageEntrySummary,
} from "@/lib/local-storage";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { WorkspaceRbacPanel } from "./workspace-rbac-panel";

interface PasskeyItem {
  id: string;
  label: string;
  algorithm: number;
  transports: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

interface SessionItem {
  id: string;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const pad = "=".repeat((4 - (b64url.length % 4)) % 4);
  const base64 = (b64url + pad).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function bytesToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]!);
  return window.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function formatDate(iso: string | null, ar: boolean): string {
  if (!iso) return ar ? "لم يُستخدم بعد" : "Never used";
  try {
    return new Intl.DateTimeFormat(ar ? "ar" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function AccountSecurityPanel() {
  const { locale, dir } = useLocale();
  const isAr = locale === "ar";

  const { user } = useAuth();
  const [passkeys, setPasskeys] = React.useState<PasskeyItem[]>([]);
  const [sessions, setSessions] = React.useState<SessionItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [newLabel, setNewLabel] = React.useState("");
  const [registering, setRegistering] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [confirmPasskeyId, setConfirmPasskeyId] = React.useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = React.useState(false);

  // Password management state
  const [pwdMode, setPwdMode] = React.useState<"change" | "code" | "direct">("change");
  const [currentPassword, setCurrentPassword] = React.useState("");
  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [resetCode, setResetCode] = React.useState("");
  const [savingPassword, setSavingPassword] = React.useState(false);
  const [requestCodeLoading, setRequestCodeLoading] = React.useState(false);
  const [devCode, setDevCode] = React.useState<string | null>(null);
  const [copiedCode, setCopiedCode] = React.useState(false);
  const [showPasswords, setShowPasswords] = React.useState(false);
  const [storageEntries, setStorageEntries] = React.useState<StorageEntrySummary[]>([]);

  const refreshStorageEntries = React.useCallback(() => {
    setStorageEntries(listMyShellStorageEntries());
  }, []);

  React.useEffect(() => {
    refreshStorageEntries();
    window.addEventListener("storage", refreshStorageEntries);
    window.addEventListener(STORAGE_CHANGE_EVENT, refreshStorageEntries);
    return () => {
      window.removeEventListener("storage", refreshStorageEntries);
      window.removeEventListener(STORAGE_CHANGE_EVENT, refreshStorageEntries);
    };
  }, [refreshStorageEntries]);

  const resetPasswordForm = () => {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setResetCode("");
    setDevCode(null);
  };

  const handlePasswordChangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 12) {
      toast.error(isAr ? "يجب أن تكون كلمة المرور ١٢ حرفاً على الأقل." : "New password must be at least 12 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error(isAr ? "كلمتا المرور غير متطابقتين." : "Passwords do not match.");
      return;
    }

    setSavingPassword(true);
    try {
      if (pwdMode === "change") {
        if (!currentPassword) {
          toast.error(isAr ? "يرجى إدخال كلمة المرور الحالية." : "Current password is required.");
          setSavingPassword(false);
          return;
        }
        const res = await authFetch("/v1/auth/password/change", {
          method: "POST",
          body: JSON.stringify({ currentPassword, newPassword }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          if (data.error === "invalid-current-password") {
            throw new Error(isAr ? "كلمة المرور الحالية غير صحيحة." : "Current password is incorrect.");
          }
          if (data.error === "weak-password") {
            throw new Error(isAr ? "كلمة المرور ضعيفة (١٢ حرفاً كحد أدنى)." : "Weak password (min 12 chars).");
          }
          throw new Error(data.error ?? (isAr ? "تعذر تغيير كلمة المرور." : "Could not change password."));
        }
        toast.success(isAr ? "تم تحديث كلمة المرور وإنهاء الجلسات الأخرى بنجاح." : "Password updated! Other sessions signed out.");
        resetPasswordForm();
      } else if (pwdMode === "code") {
        if (!resetCode.trim() || resetCode.trim().length !== 6) {
          toast.error(isAr ? "يرجى إدخال رمز التحقق المكون من 6 أرقام." : "Please enter the 6-digit verification code.");
          setSavingPassword(false);
          return;
        }
        if (!user?.email) {
          toast.error(isAr ? "البريد الإلكتروني غير متاح." : "Email not found.");
          setSavingPassword(false);
          return;
        }
        const res = await authFetch("/v1/auth/password/reset", {
          method: "POST",
          body: JSON.stringify({ email: user.email, code: resetCode.trim(), newPassword }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          if (data.error === "invalid-reset-code") {
            throw new Error(isAr ? "رمز التحقق غير صحيح أو غير متطابق." : "Invalid verification code.");
          }
          if (data.error === "reset-code-expired-or-invalid") {
            throw new Error(isAr ? "انتهت صلاحية رمز التحقق (١٥ دقيقة)." : "Verification code has expired.");
          }
          if (data.error === "too-many-reset-attempts") {
            throw new Error(isAr ? "تم تجاوز الحد الأقصى للمحاولات." : "Too many attempts. Request a new code.");
          }
          throw new Error(data.error ?? (isAr ? "تعذر إعادة تعيين كلمة المرور." : "Could not reset password."));
        }
        toast.success(isAr ? "تمت إعادة تعيين كلمة المرور بنجاح." : "Password reset successfully!");
        resetPasswordForm();
      } else {
        // Direct authenticated reset
        const res = await authFetch("/v1/auth/password/reset-authenticated", {
          method: "POST",
          body: JSON.stringify({ newPassword }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          if (data.error === "weak-password") {
            throw new Error(isAr ? "كلمة المرور ضعيفة (١٢ حرفاً كحد أدنى)." : "Weak password (min 12 chars).");
          }
          throw new Error(data.error ?? (isAr ? "تعذر إعادة تعيين كلمة المرور." : "Could not reset password."));
        }
        toast.success(isAr ? "تمت إعادة تعيين كلمة المرور مباشرة بنجاح." : "Password reset directly for your account!");
        resetPasswordForm();
      }
      void loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : (isAr ? "حدث خطأ غير متوقع." : "An unexpected error occurred."));
    } finally {
      setSavingPassword(false);
    }
  };

  const handleRequestCode = async () => {
    if (!user?.email) {
      toast.error(isAr ? "البريد الإلكتروني للحساب غير متاح." : "Account email not available.");
      return;
    }
    setRequestCodeLoading(true);
    try {
      const res = await authFetch("/v1/auth/password/reset-request", {
        method: "POST",
        body: JSON.stringify({ email: user.email }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; code?: string; error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? (isAr ? "تعذر إرسال رمز التحقق." : "Could not request reset code."));
      }
      if (data.code) {
        setDevCode(data.code);
        setResetCode(data.code);
        toast.success(
          isAr
            ? `تم إنشاء رمز التحقق: ${data.code}`
            : `Reset code generated: ${data.code}`,
        );
      } else {
        toast.success(
          isAr
            ? "تم إرسال رمز التحقق إلى بريدك الإلكتروني (صالح لمدة ١٥ دقيقة)."
            : "Reset code sent to your email (valid for 15 minutes).",
        );
      }
      setPwdMode("code");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : (isAr ? "فشل طلب الرمز." : "Failed to request code."));
    } finally {
      setRequestCodeLoading(false);
    }
  };

  const supportsWebAuthn =
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential !== "undefined" &&
    Boolean(navigator.credentials?.create);

  const loadData = React.useCallback(async () => {
    setLoading(true);
    try {
      const [pkRes, sessRes] = await Promise.all([
        authFetch("/v1/auth/passkeys", { cache: "no-store" }),
        authFetch("/v1/auth/sessions", { cache: "no-store" }),
      ]);
      if (pkRes.ok) {
        const data = (await pkRes.json()) as { passkeys?: PasskeyItem[] };
        setPasskeys(Array.isArray(data.passkeys) ? data.passkeys : []);
      }
      if (sessRes.ok) {
        const data = (await sessRes.json()) as { sessions?: SessionItem[] };
        setSessions(Array.isArray(data.sessions) ? data.sessions : []);
      }
    } catch {
      toast.error(isAr ? "تعذر تحميل إعدادات الأمان." : "Unable to load security settings.");
    } finally {
      setLoading(false);
    }
  }, [isAr]);

  React.useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleRegisterPasskey = async () => {
    if (!supportsWebAuthn) {
      toast.error(
        isAr
          ? "متصفحك الحالي لا يدعم مفاتيح المرور (WebAuthn)."
          : "This browser does not support WebAuthn passkeys.",
      );
      return;
    }
    setRegistering(true);
    try {
      const optsRes = await authFetch("/v1/auth/passkeys/register/options", {
        method: "POST",
      });
      if (!optsRes.ok) {
        const err = (await optsRes.json().catch(() => ({}))) as { error?: string };
        toast.error(err.error ?? (isAr ? "تعذر بدء تسجيل مفتاح المرور." : "Could not start passkey setup."));
        return;
      }
      const { challengeId, publicKey } = (await optsRes.json()) as {
        challengeId: string;
        publicKey: {
          challenge: string;
          rp: PublicKeyCredentialRpEntity;
          user: { id: string; name: string; displayName: string };
          pubKeyCredParams: PublicKeyCredentialParameters[];
          timeout?: number;
          attestation?: AttestationConveyancePreference;
          authenticatorSelection?: AuthenticatorSelectionCriteria;
          excludeCredentials?: Array<{ id: string; type: "public-key"; transports?: AuthenticatorTransport[] }>;
        };
      };

      const creationOptions: PublicKeyCredentialCreationOptions = {
        challenge: toArrayBuffer(base64UrlToBytes(publicKey.challenge)),
        rp: publicKey.rp,
        user: {
          id: toArrayBuffer(base64UrlToBytes(publicKey.user.id)),
          name: publicKey.user.name,
          displayName: publicKey.user.displayName,
        },
        pubKeyCredParams: publicKey.pubKeyCredParams,
        ...(publicKey.timeout ? { timeout: publicKey.timeout } : {}),
        ...(publicKey.attestation ? { attestation: publicKey.attestation } : {}),
        ...(publicKey.authenticatorSelection
          ? { authenticatorSelection: publicKey.authenticatorSelection }
          : {}),
        ...(publicKey.excludeCredentials
          ? {
              excludeCredentials: publicKey.excludeCredentials.map((cred) => ({
                type: "public-key" as const,
                id: toArrayBuffer(base64UrlToBytes(cred.id)),
                ...(cred.transports ? { transports: cred.transports } : {}),
              })),
            }
          : {}),
      };

      const credential = (await navigator.credentials.create({
        publicKey: creationOptions,
      })) as PublicKeyCredential | null;
      if (!credential) {
        toast.error(isAr ? "تم إلغاء إضافة مفتاح المرور." : "Passkey creation was canceled.");
        return;
      }

      const response = credential.response as AuthenticatorAttestationResponse;
      const transports =
        typeof response.getTransports === "function" ? response.getTransports() : [];

      const verifyRes = await authFetch("/v1/auth/passkeys/register/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeId,
          label: newLabel.trim() || (isAr ? "مفتاح مرور شخصي" : "Personal Passkey"),
          credential: {
            id: credential.id,
            rawId: bytesToBase64Url(credential.rawId),
            response: {
              clientDataJSON: bytesToBase64Url(response.clientDataJSON),
              attestationObject: bytesToBase64Url(response.attestationObject),
              transports,
            },
          },
        }),
      });
      if (!verifyRes.ok) {
        const err = (await verifyRes.json().catch(() => ({}))) as { error?: string };
        toast.error(err.error ?? (isAr ? "فشل التحقق من مفتاح المرور." : "Could not verify passkey."));
        return;
      }
      setNewLabel("");
      toast.success(isAr ? "تمت إضافة مفتاح المرور بنجاح." : "Passkey added successfully.");
      await loadData();
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        toast.error(isAr ? "تم إلغاء طلب مفتاح المرور." : "Passkey request was canceled.");
      } else {
        toast.error(isAr ? "تعذر تسجيل مفتاح المرور." : "Unable to register passkey.");
      }
    } finally {
      setRegistering(false);
    }
  };

  const handleDeletePasskey = async (id: string) => {
    setBusyId(id);
    try {
      const res = await authFetch(`/v1/auth/passkeys/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        toast.error(isAr ? "تعذر حذف مفتاح المرور." : "Could not delete passkey.");
        return;
      }
      setConfirmPasskeyId(null);
      toast.success(isAr ? "تم حذف مفتاح المرور." : "Passkey removed.");
      await loadData();
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeSession = async (id: string) => {
    setBusyId(id);
    try {
      const res = await authFetch(`/v1/auth/sessions/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        toast.error(isAr ? "تعذر إنهاء الجلسة." : "Could not revoke session.");
        return;
      }
      toast.success(isAr ? "تم إنهاء الجلسة بنجاح." : "Session revoked.");
      await loadData();
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeOthers = async () => {
    setRevokingOthers(true);
    try {
      const res = await authFetch("/v1/auth/sessions/revoke-others", { method: "POST" });
      if (!res.ok) {
        toast.error(isAr ? "تعذر إنهاء الجلسات الأخرى." : "Could not revoke other sessions.");
        return;
      }
      const data = (await res.json()) as { revokedCount?: number };
      toast.success(
        isAr
          ? `تم إنهاء ${data.revokedCount ?? 0} جلسة أخرى.`
          : `Revoked ${data.revokedCount ?? 0} other sessions.`,
      );
      await loadData();
    } finally {
      setRevokingOthers(false);
    }
  };

  const otherSessionsCount = sessions.filter((s) => !s.isCurrent).length;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2" dir={dir}>
      {/* Password Management & Security Card */}
      <Card className="shadow-none lg:col-span-2 border-primary/20">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <KeyRound className="size-4 text-primary shrink-0" aria-hidden="true" />
                <span>{isAr ? "إدارة كلمة المرور والأمان" : "Password Management & Security"}</span>
              </CardTitle>
              <CardDescription className="text-xs">
                {isAr
                  ? "قم بتحديث كلمة المرور أو إعادة تعيينها مباشرة أو باستخدام رمز تحقق مؤقت (١٥ دقيقة)."
                  : "Update your password, reset it directly, or verify using a temporary 15-minute code."}
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-1 rounded-lg border bg-muted/40 p-1 text-xs">
              <button
                type="button"
                onClick={() => setPwdMode("change")}
                className={`min-h-[34px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  pwdMode === "change"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {isAr ? "كلمة المرور الحالية" : "Current Password"}
              </button>
              <button
                type="button"
                onClick={() => setPwdMode("direct")}
                className={`min-h-[34px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  pwdMode === "direct"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {isAr ? "إعادة تعيين مباشرة" : "Instant Reset"}
              </button>
              <button
                type="button"
                onClick={() => setPwdMode("code")}
                className={`min-h-[34px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  pwdMode === "code"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {isAr ? "رمز تحقق بريدي" : "Reset via Code"}
              </button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => void handlePasswordChangeSubmit(e)} className="space-y-4">
            {pwdMode === "code" && (
              <div className="rounded-lg border border-primary/20 bg-primary/5 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-muted-foreground">
                    {isAr
                      ? `سيتم إرسال رمز التحقق إلى بريدك: ${user?.email ?? ""}`
                      : `Verification code will be sent to: ${user?.email ?? ""}`}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={requestCodeLoading}
                    onClick={() => void handleRequestCode()}
                    className="h-9 px-3 text-xs gap-1.5"
                  >
                    <RotateCcw className={`size-3.5 ${requestCodeLoading ? "animate-spin" : ""}`} />
                    <span>{isAr ? "إرسال رمز جديد" : "Request Code"}</span>
                  </Button>
                </div>
                {devCode && (
                  <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-950 dark:text-emerald-200">
                    <span className="font-mono font-semibold tracking-wider">
                      {isAr ? `رمز التحقق: ${devCode}` : `Verification Code: ${devCode}`}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setResetCode(devCode);
                        navigator.clipboard?.writeText(devCode);
                        setCopiedCode(true);
                        setTimeout(() => setCopiedCode(false), 2000);
                      }}
                      className="inline-flex min-h-[32px] items-center gap-1 font-medium underline-offset-4 hover:underline text-xs"
                    >
                      {copiedCode ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                      <span>{isAr ? "نسخ وتعبئة" : "Autofill & Copy"}</span>
                    </button>
                  </div>
                )}
                <div>
                  <label htmlFor="sec-reset-code" className="block text-xs font-medium text-muted-foreground mb-1">
                    {isAr ? "رمز التحقق (٦ أرقام)" : "Verification Code (6 digits)"}
                  </label>
                  <Input
                    id="sec-reset-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    dir="ltr"
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value.replace(/\D/g, ""))}
                    placeholder="123456"
                    className="h-10 font-mono tracking-widest text-center text-sm max-w-xs"
                    required
                  />
                </div>
              </div>
            )}

            {pwdMode === "direct" && (
              <div className="rounded-lg border border-muted bg-muted/20 p-3 text-xs text-muted-foreground flex items-center gap-2">
                <ShieldCheck className="size-4 text-primary shrink-0" />
                <span>
                  {isAr
                    ? "أنت مسجّل دخولك بالفعل. يمكنك تعيين كلمة مرور جديدة مباشرة لحسابك دون الحاجة لكلمة المرور القديمة."
                    : "You are already securely authenticated. You can set a new password directly without your old password."}
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {pwdMode === "change" && (
                <div>
                  <label htmlFor="sec-current-password" className="block text-xs font-medium text-muted-foreground mb-1">
                    {isAr ? "كلمة المرور الحالية" : "Current Password"}
                  </label>
                  <div className="relative">
                    <Input
                      id="sec-current-password"
                      type={showPasswords ? "text" : "password"}
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder={isAr ? "••••••••••••" : "Current password"}
                      className="h-10 text-sm pe-10"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPasswords((v) => !v)}
                      aria-label={
                        showPasswords
                          ? isAr ? "إخفاء كلمات المرور" : "Hide passwords"
                          : isAr ? "إظهار كلمات المرور" : "Show passwords"
                      }
                      className="absolute inset-y-0 end-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground"
                    >
                      {showPasswords ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                </div>
              )}
              <div>
                <label htmlFor="sec-new-password" className="block text-xs font-medium text-muted-foreground mb-1">
                  {isAr ? "كلمة المرور الجديدة (١٢+ حرفاً)" : "New Password (12+ chars)"}
                </label>
                <div className="relative">
                  <Input
                    id="sec-new-password"
                    type={showPasswords ? "text" : "password"}
                    autoComplete="new-password"
                    minLength={12}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={isAr ? "١٢ حرفاً كحد أدنى" : "Min 12 characters"}
                    className="h-10 text-sm pe-10"
                    required
                  />
                  {pwdMode !== "change" && (
                    <button
                      type="button"
                      onClick={() => setShowPasswords((v) => !v)}
                      aria-label={
                        showPasswords
                          ? isAr ? "إخفاء كلمات المرور" : "Hide passwords"
                          : isAr ? "إظهار كلمات المرور" : "Show passwords"
                      }
                      className="absolute inset-y-0 end-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground"
                    >
                      {showPasswords ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  )}
                </div>
              </div>
              <div>
                <label htmlFor="sec-confirm-password" className="block text-xs font-medium text-muted-foreground mb-1">
                  {isAr ? "تأكيد كلمة المرور" : "Confirm New Password"}
                </label>
                <Input
                  id="sec-confirm-password"
                  type={showPasswords ? "text" : "password"}
                  autoComplete="new-password"
                  minLength={12}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder={isAr ? "أعد كتابة كلمة المرور" : "Repeat new password"}
                  className="h-10 text-sm"
                  required
                />
              </div>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between pt-1">
              <span className="text-xs text-muted-foreground">
                {isAr
                  ? "لأمانك، سيتم إنهاء جميع الجلسات النشطة الأخرى فور تغيير كلمة المرور."
                  : "For security, all other active sessions will be terminated automatically upon reset."}
              </span>
              <Button
                type="submit"
                size="sm"
                disabled={savingPassword || newPassword.length < 12 || newPassword !== confirmPassword}
                className="h-9 px-4 gap-1.5 text-xs font-medium self-start sm:self-auto whitespace-nowrap shrink-0"
              >
                <Lock className="size-3.5" />
                <span>
                  {savingPassword
                    ? isAr
                      ? "جارٍ الحفظ..."
                      : "Saving..."
                    : pwdMode === "change"
                      ? isAr
                        ? "تحديث كلمة المرور"
                        : "Update Password"
                      : isAr
                        ? "إعادة تعيين كلمة المرور"
                        : "Reset Password"}
                </span>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Passkeys Card */}
      <Card className="shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Fingerprint className="size-4 text-primary shrink-0" aria-hidden="true" />
            <span>{isAr ? "مفاتيح المرور (Passkeys)" : "Passkeys"}</span>
          </CardTitle>
          <CardDescription className="text-xs">
            {isAr
              ? "سجّل مفتاح مرور بالبصمة أو الوجه أو مفتاح الأمان لتسجيل دخول أسرع بدون كلمة مرور."
              : "Register a hardware key or biometric passkey for passwordless sign-in."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder={isAr ? "اسم المفتاح (مثال: MacBook Touch ID)" : "Label (e.g. MacBook Touch ID)"}
              maxLength={64}
              className="h-9 flex-1 min-w-[160px] text-xs"
            />
            <Button
              type="button"
              size="sm"
              disabled={registering}
              onClick={() => void handleRegisterPasskey()}
              className="h-9 gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>
                {registering
                  ? isAr
                    ? "جارٍ الإضافة..."
                    : "Adding..."
                  : isAr
                    ? "إضافة مفتاح مرور"
                    : "Add Passkey"}
              </span>
            </Button>
          </div>

          {loading ? (
            <div className="h-24 animate-pulse rounded-lg border bg-muted/30" />
          ) : passkeys.length === 0 ? (
            <div className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
              {isAr
                ? "لا توجد مفاتيح مرور مسجّلة بعد."
                : "No passkeys registered for this account yet."}
            </div>
          ) : (
            <div className="divide-y rounded-lg border">
              {passkeys.map((pk) => {
                const isBusy = busyId === pk.id;
                const confirming = confirmPasskeyId === pk.id;
                return (
                  <div key={pk.id} className="flex items-center justify-between gap-3 p-3">
                    <div className="min-w-0 space-y-0.5">
                      <p className="truncate text-xs font-semibold text-foreground">{pk.label}</p>
                      <p className="text-[11px] text-muted-foreground tabular-nums">
                        {isAr ? "أُنشئ:" : "Added:"} {formatDate(pk.createdAt, isAr)} ·{" "}
                        {isAr ? "آخر استخدام:" : "Last used:"} {formatDate(pk.lastUsedAt, isAr)}
                      </p>
                    </div>
                    {confirming ? (
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          disabled={isBusy}
                          onClick={() => void handleDeletePasskey(pk.id)}
                          className="h-7 text-[11px]"
                        >
                          {isAr ? "تأكيد" : "Confirm"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setConfirmPasskeyId(null)}
                          className="h-7 text-[11px]"
                        >
                          {isAr ? "إلغاء" : "Cancel"}
                        </Button>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={isBusy}
                        onClick={() => setConfirmPasskeyId(pk.id)}
                        aria-label={isAr ? `حذف ${pk.label}` : `Delete ${pk.label}`}
                        className="h-8 px-2 text-destructive hover:text-destructive shrink-0"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Active Sessions Card */}
      <Card className="shadow-none">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <ShieldCheck className="size-4 text-primary shrink-0" aria-hidden="true" />
                <span>{isAr ? "الجلسات النشطة" : "Active Sessions"}</span>
              </CardTitle>
              <CardDescription className="text-xs">
                {isAr
                  ? "راجع الأجهزة المسجّلة بحسابك وقم بإنهاء أي جلسة غير معروفة."
                  : "Review signed-in sessions for your account and revoke unfamiliar access."}
              </CardDescription>
            </div>
            {otherSessionsCount > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={revokingOthers}
                onClick={() => void handleRevokeOthers()}
                className="h-8 gap-1.5 text-xs whitespace-nowrap shrink-0"
              >
                <LogOut className="size-3.5" aria-hidden="true" />
                <span>
                  {isAr ? "إنهاء الجلسات الأخرى" : "Revoke Others"}
                </span>
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="h-24 animate-pulse rounded-lg border bg-muted/30" />
          ) : sessions.length === 0 ? (
            <div className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
              {isAr ? "لا توجد جلسات نشطة." : "No active sessions found."}
            </div>
          ) : (
            <div className="divide-y rounded-lg border">
              {sessions.map((sess) => {
                const isBusy = busyId === sess.id;
                return (
                  <div key={sess.id} className="flex items-center justify-between gap-3 p-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Laptop className="size-4 text-muted-foreground shrink-0" aria-hidden="true" />
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span dir="ltr" className="font-mono text-xs font-medium text-foreground">
                            {sess.id.slice(0, 12)}
                          </span>
                          {sess.isCurrent && (
                            <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                              {isAr ? "الجلسة الحالية" : "Current"}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                          {isAr ? "بدأت:" : "Started:"} {formatDate(sess.createdAt, isAr)} ·{" "}
                          {isAr ? "تنتهي:" : "Expires:"} {formatDate(sess.expiresAt, isAr)}
                        </p>
                      </div>
                    </div>
                    {!sess.isCurrent && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void handleRevokeSession(sess.id)}
                        className="h-7 text-[11px] whitespace-nowrap shrink-0"
                      >
                        {isAr ? "إنهاء" : "Revoke"}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <WorkspaceRbacPanel />

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <HardDrive className="size-4 text-primary shrink-0" aria-hidden="true" />
                <span>{isAr ? "تخزين المتصفح وتفضيلات الواجهة" : "Browser Local Storage & Preferences"}</span>
              </CardTitle>
              <CardDescription className="text-xs">
                {isAr
                  ? "يخزّن المتصفح تفضيلات الواجهة غير الحساسة محلياً فقط (تبقى رموز الجلسة والمفاتيح السرية خارج localStorage)."
                  : "Stores non-sensitive UI preferences locally in your browser only. Auth tokens and session credentials stay out of localStorage."}
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const removed = removeStorageKey(STORAGE_KEYS.onboardingDismissed);
                  refreshStorageEntries();
                  toast.success(
                    removed
                      ? isAr
                        ? "تمت إعادة إظهار قائمة البدء."
                        : "Onboarding checklist restored."
                      : isAr
                        ? "قائمة البدء غير مخفية حالياً."
                        : "Onboarding checklist is already visible.",
                  );
                }}
                className="h-8 gap-1.5 text-xs whitespace-nowrap shrink-0"
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                <span>{isAr ? "إظهار قائمة البدء" : "Show Onboarding"}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const cleared = clearMyShellPreferences({ preserveLocaleAndTheme: true });
                  refreshStorageEntries();
                  toast.success(
                    isAr
                      ? `تمت إعادة ضبط ${cleared} من تفضيلات التخطيط والفلاتر.`
                      : `Reset ${cleared} layout and filter preference${cleared === 1 ? "" : "s"}.`,
                  );
                }}
                className="h-8 gap-1.5 text-xs whitespace-nowrap shrink-0"
              >
                <span>{isAr ? "إعادة ضبط التخطيط" : "Reset Layout & Filters"}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const cleared = clearMyShellPreferences();
                  refreshStorageEntries();
                  toast.success(
                    isAr
                      ? `تم مسح ${cleared} من تفضيلات المتصفح.`
                      : `Cleared ${cleared} browser preference${cleared === 1 ? "" : "s"}.`,
                  );
                }}
                className="h-8 gap-1.5 text-xs text-destructive hover:text-destructive whitespace-nowrap shrink-0"
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                <span>{isAr ? "مسح الكل" : "Clear All UI Preferences"}</span>
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="divide-y rounded-lg border">
            {storageEntries.map((entry) => (
              <div key={entry.key} className="flex items-center justify-between gap-3 p-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-foreground">
                      {isAr ? entry.labelAr : entry.labelEn}
                    </span>
                    <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                      {entry.key}
                    </span>
                  </div>
                  <p dir="ltr" className="truncate font-mono text-[11px] text-muted-foreground">
                    {entry.value !== null ? entry.value : isAr ? "غير مضبوط (الافتراضي)" : "Not set (default)"}
                  </p>
                </div>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                  {entry.bytes > 0 ? `${entry.bytes} B` : "—"}
                </span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
