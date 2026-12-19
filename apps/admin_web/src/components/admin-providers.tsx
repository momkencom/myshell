"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { ThemeProvider } from "next-themes";
import { Toaster, toast } from "sonner";
import { adminFetch, type AdminAuthUser, type AdminLocale } from "@/lib/admin-types";

interface AdminContextValue {
  locale: AdminLocale;
  ar: boolean;
  setLocale: (next: AdminLocale) => void;
  toggleLocale: () => void;
  user: AdminAuthUser | null;
  authLoading: boolean;
  refreshAuth: () => Promise<void>;
  login: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  logout: () => Promise<void>;
  refreshNonce: number;
  triggerRefresh: () => void;
}

const AdminContext = createContext<AdminContextValue | null>(null);

const LOCALE_STORAGE_KEY = "myshell-admin-locale";

export function useAdmin() {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error("useAdmin must be used within AdminProviders");
  return ctx;
}

function AdminStateProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<AdminLocale>("en");
  const [user, setUser] = useState<AdminAuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [refreshNonce, setRefreshNonce] = useState(0);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      if (saved === "ar" || saved === "en") {
        setLocaleState(saved);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
  }, [locale]);

  const setLocale = useCallback((next: AdminLocale) => {
    setLocaleState(next);
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocale(locale === "ar" ? "en" : "ar");
  }, [locale, setLocale]);

  const refreshAuth = useCallback(async () => {
    setAuthLoading(true);
    const res = await adminFetch<{ user?: AdminAuthUser; uid?: string; email?: string; displayName?: string | null; role?: string; isAdmin?: boolean }>(
      "/v1/auth/me",
    );
    if (res.ok && res.data) {
      const raw = res.data.user ?? res.data;
      if (raw && raw.uid && raw.email) {
        const isAdmin = Boolean(raw.isAdmin || raw.role === "admin");
        setUser({
          uid: raw.uid,
          email: raw.email,
          displayName: raw.displayName ?? null,
          role: isAdmin ? "admin" : "member",
          isAdmin,
        });
      } else {
        setUser(null);
      }
    } else {
      setUser(null);
    }
    setAuthLoading(false);
  }, []);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await adminFetch<{
        user?: AdminAuthUser;
        error?: string;
      }>("/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), password }),
      });
      if (!res.ok) {
        return { ok: false, error: res.error };
      }
      await refreshAuth();
      setRefreshNonce((n) => n + 1);
      return { ok: true };
    },
    [refreshAuth],
  );

  const logout = useCallback(async () => {
    await adminFetch("/v1/auth/logout", { method: "POST" });
    setUser(null);
    toast.success(locale === "ar" ? "تم تسجيل الخروج" : "Signed out");
  }, [locale]);

  const triggerRefresh = useCallback(() => {
    setRefreshNonce((n) => n + 1);
  }, []);

  return (
    <AdminContext.Provider
      value={{
        locale,
        ar: locale === "ar",
        setLocale,
        toggleLocale,
        user,
        authLoading,
        refreshAuth,
        login,
        logout,
        refreshNonce,
        triggerRefresh,
      }}
    >
      {children}
      <Toaster
        position={locale === "ar" ? "bottom-left" : "bottom-right"}
        richColors
        closeButton
      />
    </AdminContext.Provider>
  );
}

export function AdminProviders({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem>
      <AdminStateProvider>{children}</AdminStateProvider>
    </ThemeProvider>
  );
}
