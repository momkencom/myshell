"use client";

import * as React from "react";
import type { TrustLevel } from "@myshell/contracts";
import { ThemeProvider } from "next-themes";
import { Direction } from "radix-ui";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { dictionaries, type Dictionary, type Locale } from "@/lib/i18n";
import {
  readStorageString,
  STORAGE_CHANGE_EVENT,
  STORAGE_KEYS,
  writeStorageString,
} from "@/lib/local-storage";

interface LocaleContextValue {
  locale: Locale;
  dir: "rtl" | "ltr";
  t: Dictionary;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
}
export interface LocalUser {
  uid: string;
  email: string;
  displayName: string | null;
  isAdmin: boolean;
}
interface AuthContextValue {
  user: LocalUser | null;
  authLoading: boolean;
  signingIn: boolean;
  signIn: (email?: string, password?: string) => Promise<void>;
  register: (email: string, password: string, displayName?: string) => Promise<void>;
  signOutUser: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

export interface LocalMcpOAuthSession {
  tokenId?: string | undefined;
  accessToken: string;
  tokenType: string;
  expiresIn: number;
  scope: string;
  grantedScopes: string[];
  trustLevel?: TrustLevel | null | undefined;
  clientId: string;
  clientName: string;
  connectedAt: string;
}

interface LocalMcpOAuthContextValue {
  session: LocalMcpOAuthSession | null;
  setSession: (next: LocalMcpOAuthSession | null) => void;
  updateSessionTrustLevel: (trustLevel: TrustLevel | null) => void;
  clearSession: () => void;
}

const LocaleContext = React.createContext<LocaleContextValue | null>(null);
const AuthContext = React.createContext<AuthContextValue | null>(null);
const LocalMcpOAuthContext = React.createContext<LocalMcpOAuthContextValue | null>(null);

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (typeof init.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(input, { ...init, headers, credentials: "same-origin" });
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = React.useState<Locale>("ar");
  const [localeReady, setLocaleReady] = React.useState(false);
  const [user, setUser] = React.useState<LocalUser | null>(null);
  const [authLoading, setAuthLoading] = React.useState(true);
  const [signingIn, setSigningIn] = React.useState(false);
  // Strictly kept in React memory only (never stored in localStorage/sessionStorage).
  const [oauthSession, setOauthSession] = React.useState<LocalMcpOAuthSession | null>(null);

  React.useEffect(() => {
    const saved = readStorageString(STORAGE_KEYS.locale);
    if (saved === "en" || saved === "ar") setLocaleState(saved);
    setLocaleReady(true);

    const onStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEYS.locale) return;
      if (event.newValue === "en" || event.newValue === "ar") {
        setLocaleState(event.newValue);
      } else if (event.newValue === null) {
        setLocaleState("ar");
      }
    };
    const onCustomStorage = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string; value?: string | null }>).detail;
      if (detail?.key !== STORAGE_KEYS.locale) return;
      if (detail.value === "en" || detail.value === "ar") setLocaleState(detail.value);
      else if (detail.value === null) setLocaleState("ar");
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(STORAGE_CHANGE_EVENT, onCustomStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(STORAGE_CHANGE_EVENT, onCustomStorage);
    };
  }, []);
  React.useEffect(() => {
    if (!localeReady) return;
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
    writeStorageString(STORAGE_KEYS.locale, locale);
  }, [locale, localeReady]);

  const refreshUser = React.useCallback(async () => {
    try {
      const response = await authFetch("/v1/auth/me", { cache: "no-store" });
      const data = (await response.json()) as { user: LocalUser | null };
      setUser(data.user);
      if (!data.user) setOauthSession(null);
    } catch {
      setUser(null);
      setOauthSession(null);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const authenticate = React.useCallback(async (path: string, payload: Record<string, string>) => {
    setSigningIn(true);
    try {
      const response = await authFetch(path, { method: "POST", body: JSON.stringify(payload) });
      const data = (await response.json()) as { user?: LocalUser; error?: string; message?: string };
      if (!response.ok || !data.user) throw new Error(data.error ?? data.message ?? "Authentication failed");
      setUser(data.user);
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signIn = React.useCallback(
    async (email?: string, password?: string) => {
      if (!email || !password) throw new Error("Email and password are required");
      await authenticate("/v1/auth/login", { email, password });
    },
    [authenticate],
  );
  const register = React.useCallback(
    async (email: string, password: string, displayName = "") => {
      await authenticate("/v1/auth/register", { email, password, displayName });
    },
    [authenticate],
  );
  const signOutUser = React.useCallback(async () => {
    await authFetch("/v1/auth/logout", { method: "POST" });
    setUser(null);
    setOauthSession(null);
  }, []);

  const setLocale = React.useCallback((next: Locale) => setLocaleState(next), []);
  const toggleLocale = React.useCallback(() => setLocaleState((prev) => (prev === "ar" ? "en" : "ar")), []);
  const updateSessionTrustLevel = React.useCallback((trustLevel: TrustLevel | null) => {
    setOauthSession((prev) => (prev ? { ...prev, trustLevel } : prev));
  }, []);
  const clearSession = React.useCallback(() => setOauthSession(null), []);

  const localeValue = React.useMemo(
    () => ({
      locale,
      dir: locale === "ar" ? ("rtl" as const) : ("ltr" as const),
      t: dictionaries[locale],
      setLocale,
      toggleLocale,
    }),
    [locale, setLocale, toggleLocale],
  );
  const authValue = React.useMemo(
    () => ({ user, authLoading, signingIn, signIn, register, signOutUser, refreshUser }),
    [user, authLoading, signingIn, signIn, register, signOutUser, refreshUser],
  );
  const oauthValue = React.useMemo(
    () => ({ session: oauthSession, setSession: setOauthSession, updateSessionTrustLevel, clearSession }),
    [oauthSession, updateSessionTrustLevel, clearSession],
  );

  return (
    <ThemeProvider attribute="class" defaultTheme="system" storageKey="theme" enableSystem disableTransitionOnChange>
      <LocaleContext.Provider value={localeValue}>
        <AuthContext.Provider value={authValue}>
          <LocalMcpOAuthContext.Provider value={oauthValue}>
            <Direction.DirectionProvider dir={localeValue.dir}>
              <TooltipProvider delayDuration={150}>
                {children}
                <Toaster position={locale === "ar" ? "bottom-left" : "bottom-right"} />
              </TooltipProvider>
            </Direction.DirectionProvider>
          </LocalMcpOAuthContext.Provider>
        </AuthContext.Provider>
      </LocaleContext.Provider>
    </ThemeProvider>
  );
}

export function useLocale() {
  const ctx = React.useContext(LocaleContext);
  if (!ctx) throw new Error("useLocale must be used inside AppProviders");
  return ctx;
}
export function useAuth() {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AppProviders");
  return ctx;
}
export function useLocalMcpOAuth() {
  const ctx = React.useContext(LocalMcpOAuthContext);
  if (!ctx) throw new Error("useLocalMcpOAuth must be used inside AppProviders");
  return ctx;
}
