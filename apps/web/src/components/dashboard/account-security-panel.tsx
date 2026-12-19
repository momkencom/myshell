"use client";

import * as React from "react";
import { Fingerprint, Laptop, LogOut, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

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

  const [passkeys, setPasskeys] = React.useState<PasskeyItem[]>([]);
  const [sessions, setSessions] = React.useState<SessionItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [newLabel, setNewLabel] = React.useState("");
  const [registering, setRegistering] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [confirmPasskeyId, setConfirmPasskeyId] = React.useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = React.useState(false);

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
    </div>
  );
}
