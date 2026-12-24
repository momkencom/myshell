"use client";

import * as React from "react";
import { useLocale } from "@/components/providers";
import { Eye, EyeOff, KeyRound, Play, RotateCcw } from "lucide-react";

export interface McpTryItPanelProps {
  /** Shared token held strictly in React memory (never persisted to web storage). */
  token: string;
  onTokenChange: (next: string) => void;
  /** Optional pre-selected tool name when embedded inside a tool card. */
  defaultToolName?: string;
  /** Optional pre-filled JSON arguments string. */
  defaultArgsJson?: string;
  /** Compact layout for embedding inside an expanded tool accordion. */
  compact?: boolean;
}

type RpcMode = "tools/call" | "tools/list" | "initialize" | "ping";

export function McpTryItPanel({
  token,
  onTokenChange,
  defaultToolName = "myshell.list_devices",
  defaultArgsJson = "{}",
  compact = false,
}: McpTryItPanelProps) {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [showToken, setShowToken] = React.useState(false);
  const [mode, setMode] = React.useState<RpcMode>("tools/call");
  const [toolName, setToolName] = React.useState(defaultToolName);
  const [argsText, setArgsText] = React.useState(defaultArgsJson);
  const [running, setRunning] = React.useState(false);
  const [result, setResult] = React.useState<{
    status: number;
    latencyMs: number;
    rateLimitRemaining: string | null;
    rateLimitLimit: string | null;
    retryAfter: string | null;
    body: string;
    isError: boolean;
  } | null>(null);
  const [clientError, setClientError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setToolName(defaultToolName);
  }, [defaultToolName]);

  React.useEffect(() => {
    setArgsText(defaultArgsJson);
  }, [defaultArgsJson]);

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setClientError(null);
    const trimmedToken = token.trim();
    if (!trimmedToken) {
      setClientError(
        ar
          ? "أدخل رمز Bearer (msh_tok_...) أولاً من لوحة الاتصالات."
          : "Paste an active Bearer token (msh_tok_...) first.",
      );
      return;
    }

    let payload: Record<string, unknown>;
    if (mode === "initialize") {
      payload = {
        jsonrpc: "2.0",
        id: Date.now(),
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "myshell-docs-try-it", version: "1.0.0" },
        },
      };
    } else if (mode === "tools/list") {
      payload = { jsonrpc: "2.0", id: Date.now(), method: "tools/list" };
    } else if (mode === "ping") {
      payload = { jsonrpc: "2.0", id: Date.now(), method: "ping" };
    } else {
      let parsedArgs: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(argsText || "{}") as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          setClientError(ar ? "يجب أن تكون المعاملات كائن JSON." : "Arguments must be a JSON object.");
          return;
        }
        parsedArgs = parsed as Record<string, unknown>;
      } catch {
        setClientError(ar ? "صيغة JSON غير صالحة." : "Invalid JSON arguments.");
        return;
      }
      payload = {
        jsonrpc: "2.0",
        id: Date.now(),
        method: "tools/call",
        params: {
          name: toolName.trim(),
          arguments: parsedArgs,
        },
      };
    }

    setRunning(true);
    const started = performance.now();
    try {
      const response = await fetch("/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${trimmedToken}`,
          Accept: "application/json, text/event-stream",
          "Content-Type": "application/json",
          "MCP-Protocol-Version": "2025-11-25",
        },
        body: JSON.stringify(payload),
      });
      const latencyMs = Math.round(performance.now() - started);
      const rawText = await response.text();
      let formatted = rawText;
      let rpcErr = !response.ok;
      try {
        const json = JSON.parse(rawText) as {
          error?: unknown;
          result?: { isError?: boolean };
        };
        formatted = JSON.stringify(json, null, 2);
        if (json.error || json.result?.isError) rpcErr = true;
      } catch {
        // leave raw text as-is
      }
      setResult({
        status: response.status,
        latencyMs,
        rateLimitRemaining: response.headers.get("x-ratelimit-remaining"),
        rateLimitLimit: response.headers.get("x-ratelimit-limit"),
        retryAfter: response.headers.get("retry-after"),
        body: formatted,
        isError: rpcErr,
      });
    } catch (error) {
      setClientError(
        error instanceof Error
          ? error.message
          : ar
            ? "تعذر الاتصال بنقطة /mcp."
            : "Could not reach /mcp.",
      );
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className={`rounded-lg border border-border bg-card ${compact ? "p-3.5" : "p-5"} space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <KeyRound className="size-3.5 text-primary" aria-hidden="true" />
          <span>{ar ? "جرّب مباشرة على /mcp" : "Live Try It (/mcp)"}</span>
        </div>
        <span className="text-[11px] text-muted-foreground">
          {ar
            ? "يُحفظ الرمز في ذاكرة الصفحة فقط ولا يُخزّن في المتصفح."
            : "Token stays in page memory only — never stored."}
        </span>
      </div>

      <form onSubmit={(e) => void handleSend(e)} className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <input
              type={showToken ? "text" : "password"}
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              value={token}
              onChange={(e) => onTokenChange(e.target.value)}
              placeholder="msh_tok_..."
              aria-label={ar ? "رمز Bearer لـ MCP" : "MCP Bearer token"}
              className="h-9 w-full rounded-md border border-border bg-background ps-3 pe-9 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowToken((prev) => !prev)}
              aria-label={showToken ? "Hide token" : "Show token"}
              className="absolute inset-y-0 end-0 flex items-center px-2.5 text-muted-foreground hover:text-foreground"
            >
              {showToken ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
            </button>
          </div>
          {token && (
            <button
              type="button"
              onClick={() => {
                onTokenChange("");
                setResult(null);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
            >
              <RotateCcw className="size-3" />
              <span>{ar ? "مسح" : "Clear"}</span>
            </button>
          )}
        </div>

        {!compact && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={ar ? "طريقة JSON-RPC" : "JSON-RPC method"}>
            {(["tools/call", "tools/list", "initialize", "ping"] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setMode(item)}
                className={`rounded-md border px-2.5 py-1 font-mono text-[11.5px] transition-colors ${
                  mode === item
                    ? "border-primary/50 bg-primary/10 text-primary font-medium"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                {item}
              </button>
            ))}
          </div>
        )}

        {mode === "tools/call" && (
          <div className="grid gap-2.5">
            {!compact && (
              <input
                type="text"
                dir="ltr"
                value={toolName}
                onChange={(e) => setToolName(e.target.value)}
                placeholder="myshell.list_devices"
                aria-label={ar ? "اسم الأداة" : "Tool name"}
                className="h-9 w-full rounded-md border border-border bg-background px-3 font-mono text-xs text-foreground focus:border-ring focus:outline-none"
              />
            )}
            <textarea
              dir="ltr"
              rows={compact ? 3 : 4}
              value={argsText}
              onChange={(e) => setArgsText(e.target.value)}
              spellCheck={false}
              aria-label={ar ? "معاملات JSON" : "JSON arguments"}
              className="w-full rounded-md border border-border bg-background p-2.5 font-mono text-xs leading-5 text-foreground focus:border-ring focus:outline-none"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={running}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60 transition-colors"
          >
            <Play className="size-3.5" aria-hidden="true" />
            <span>
              {running
                ? ar ? "جارٍ الإرسال..." : "Sending..."
                : ar ? "إرسال الطلب" : "Send request"}
            </span>
          </button>
          {clientError && (
            <span className="text-xs text-destructive">{clientError}</span>
          )}
        </div>
      </form>

      {result && (
        <div className="space-y-2 border-t border-border pt-3">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[11.5px] text-muted-foreground tabular-nums">
            <span
              className={
                result.isError
                  ? "font-semibold text-destructive"
                  : "font-semibold text-emerald-600 dark:text-emerald-400"
              }
            >
              HTTP {result.status}
            </span>
            <span aria-hidden="true">·</span>
            <span>{result.latencyMs}ms</span>
            {result.rateLimitRemaining !== null && result.rateLimitLimit !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  rate {result.rateLimitRemaining}/{result.rateLimitLimit}
                </span>
              </>
            )}
            {result.retryAfter && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-600 dark:text-amber-400">
                  retry-after {result.retryAfter}s
                </span>
              </>
            )}
          </div>
          <pre
            dir="ltr"
            className="max-h-72 overflow-auto rounded-md border border-border bg-surface-mica/50 p-3 font-mono text-[11.5px] leading-5 text-foreground"
          >
            {result.body}
          </pre>
        </div>
      )}
    </div>
  );
}
