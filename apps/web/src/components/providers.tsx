"use client";

import * as React from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { ThemeProvider } from "next-themes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { auth, logOut, signInWithGoogle } from "@/lib/firebase";
import { dictionaries, type Dictionary, type Locale } from "@/lib/i18n";

interface LocaleContextValue {
  locale: Locale;
  dir: "rtl" | "ltr";
  t: Dictionary;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
}

interface AuthContextValue {
  user: User | null;
  authLoading: boolean;
  signingIn: boolean;
  signIn: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const LocaleContext = React.createContext<LocaleContextValue | null>(null);
const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AppProviders({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = React.useState<Locale>("ar");
  const [user, setUser] = React.useState<User | null>(null);
  const [authLoading, setAuthLoading] = React.useState(true);
  const [signingIn, setSigningIn] = React.useState(false);

  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem("myshell-locale");
      if (saved === "en" || saved === "ar") {
        setLocaleState(saved);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  React.useEffect(() => {
    const dir = locale === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
    try {
      window.localStorage.setItem("myshell-locale", locale);
    } catch {
      // Ignore storage access errors
    }
  }, [locale]);

  React.useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthLoading(false);
    });
    return () => unsub();
  }, []);

  const setLocale = React.useCallback((next: Locale) => {
    setLocaleState(next);
  }, []);

  const toggleLocale = React.useCallback(() => {
    setLocaleState((prev) => (prev === "ar" ? "en" : "ar"));
  }, []);

  const signIn = React.useCallback(async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signOutUser = React.useCallback(async () => {
    await logOut();
  }, []);

  const value = React.useMemo<LocaleContextValue>(
    () => ({
      locale,
      dir: locale === "ar" ? "rtl" : "ltr",
      t: dictionaries[locale],
      setLocale,
      toggleLocale,
    }),
    [locale, setLocale, toggleLocale],
  );

  const authValue = React.useMemo<AuthContextValue>(
    () => ({
      user,
      authLoading,
      signingIn,
      signIn,
      signOutUser,
    }),
    [user, authLoading, signingIn, signIn, signOutUser],
  );

  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
      <LocaleContext.Provider value={value}>
        <AuthContext.Provider value={authValue}>
          <TooltipProvider delayDuration={150}>
            {children}
            <Toaster position={locale === "ar" ? "bottom-left" : "bottom-right"} />
          </TooltipProvider>
        </AuthContext.Provider>
      </LocaleContext.Provider>
    </ThemeProvider>
  );
}

export function useLocale() {
  const ctx = React.useContext(LocaleContext);
  if (!ctx) {
    throw new Error("useLocale must be used inside AppProviders");
  }
  return ctx;
}

export function useAuth() {
  const ctx = React.useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AppProviders");
  }
  return ctx;
}
