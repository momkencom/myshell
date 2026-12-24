"use client";

import * as React from "react";
import Link from "next/link";
import { useTheme } from "next-themes";
import { useLocale } from "@/components/providers";
import { Check, Copy, Globe2, Moon, Shield, Sun } from "lucide-react";

interface McpDocsShellProps {
  active: "overview" | "tools";
  children: React.ReactNode;
}

export function McpDocsShell({ active, children }: McpDocsShellProps) {
  const { locale, toggleLocale } = useLocale();
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);
  const ar = locale === "ar";

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const isDark = mounted && resolvedTheme === "dark";

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <header className="sticky top-0 z-40 border-b border-border/80 fluent-mica">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 sm:gap-8 px-4 sm:px-6 lg:px-8">
          <Link
            href="/"
            className="flex items-center gap-2 text-base font-bold tracking-tight whitespace-nowrap shrink-0"
          >
            <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Shield className="size-3.5" aria-hidden="true" />
            </span>
            <span>MyShell</span>
          </Link>

          <nav
            aria-label={ar ? "تنقل الوثائق" : "Documentation navigation"}
            className="flex items-center gap-4 sm:gap-7 overflow-x-auto text-sm font-medium"
          >
            <Link
              href="/documentation/mcp"
              className={`whitespace-nowrap shrink-0 transition-colors underline-offset-8 ${
                active === "overview"
                  ? "text-foreground underline decoration-primary decoration-2"
                  : "text-muted-foreground hover:text-foreground hover:underline"
              }`}
            >
              {ar ? "الوثائق" : "MCP Docs"}
            </Link>
            <Link
              href="/documentation/mcp/tools"
              className={`whitespace-nowrap shrink-0 transition-colors underline-offset-8 ${
                active === "tools"
                  ? "text-foreground underline decoration-primary decoration-2"
                  : "text-muted-foreground hover:text-foreground hover:underline"
              }`}
            >
              {ar ? "مرجع الأدوات" : "Tools Reference"}
            </Link>
            <Link
              href="/mcp-connections"
              className="hidden sm:inline whitespace-nowrap shrink-0 text-muted-foreground hover:text-foreground hover:underline underline-offset-8 transition-colors"
            >
              {ar ? "الاتصالات" : "Connections"}
            </Link>
            <Link
              href="/console"
              className="hidden md:inline whitespace-nowrap shrink-0 text-muted-foreground hover:text-foreground hover:underline underline-offset-8 transition-colors"
            >
              {ar ? "لوحة التحكم" : "Console"}
            </Link>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleLocale}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-accent transition-colors whitespace-nowrap shrink-0"
              aria-label={ar ? "Switch language to English" : "تغيير اللغة إلى العربية"}
            >
              <Globe2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>{ar ? "EN" : "عربي"}</span>
            </button>
            <button
              type="button"
              onClick={() => setTheme(isDark ? "light" : "dark")}
              aria-label={isDark ? (ar ? "تبديل إلى الوضع الفاتح" : "Switch to light mode") : (ar ? "تبديل إلى الوضع الداكن" : "Switch to dark mode")}
              className="inline-flex size-9 items-center justify-center rounded-md border border-border bg-card text-foreground hover:bg-accent transition-colors shrink-0"
            >
              {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1">{children}</div>

      <footer className="border-t border-border/80 bg-surface-mica/55">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <span>
            © {new Date().getFullYear()} MyShell. {ar ? "جميع الحقوق محفوظة." : "All rights reserved."}
          </span>
          <div className="flex flex-wrap items-center gap-5">
            <Link href="/documentation/mcp" className="hover:text-foreground transition-colors whitespace-nowrap">
              {ar ? "وثائق MCP" : "MCP Docs"}
            </Link>
            <Link href="/documentation/mcp/tools" className="hover:text-foreground transition-colors whitespace-nowrap">
              {ar ? "مرجع الأدوات" : "Tools Reference"}
            </Link>
            <Link href="/mcp-connections" className="hover:text-foreground transition-colors whitespace-nowrap">
              {ar ? "إدارة الاتصالات" : "Manage Connections"}
            </Link>
            <Link href="/console" className="hover:text-foreground transition-colors whitespace-nowrap">
              {ar ? "لوحة التحكم" : "Console"}
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

export function CopyButton({
  value,
  label,
  className = "",
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [copied, setCopied] = React.useState(false);

  const handleCopy = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }, [value]);

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      className={`inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent transition-colors whitespace-nowrap shrink-0 ${className}`}
      aria-label={label ?? (ar ? "نسخ إلى الحافظة" : "Copy to clipboard")}
    >
      {copied ? (
        <>
          <Check className="size-3.5 text-success" aria-hidden="true" />
          <span>{ar ? "تم النسخ" : "Copied"}</span>
        </>
      ) : (
        <>
          <Copy className="size-3.5 text-muted-foreground" aria-hidden="true" />
          <span>{label ?? (ar ? "نسخ" : "Copy")}</span>
        </>
      )}
    </button>
  );
}

export function CodeBlock({
  title,
  code,
  lang = "bash",
}: {
  title?: string;
  code: string;
  lang?: string;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex items-center justify-between gap-3 border-b border-border bg-surface-mica/60 px-3.5 py-2">
        <span className="truncate text-xs font-medium text-muted-foreground">
          {title ?? lang}
        </span>
        <CopyButton value={code} />
      </div>
      <pre
        dir="ltr"
        className="overflow-x-auto p-4 text-left font-mono text-[12.5px] leading-6 text-foreground"
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}
