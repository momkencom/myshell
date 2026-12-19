"use client";

import * as React from "react";
import type {
  DeviceRecord,
  McpClientTokenRecord,
  McpGatewayRecord,
  OperationRisk,
} from "@myshell/contracts";
import { Camera, Code2, Download, Play, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SemanticStatus } from "./status-label";

interface McpGatewayInspectorPanelProps {
  gateway: McpGatewayRecord;
  tokens: McpClientTokenRecord[];
  devices: DeviceRecord[];
  initialBearerToken: string;
  onExecuted: () => Promise<void>;
}

type InspectorMode = "dry-run" | "live-simulate" | "raw-rpc";

interface ToolOption {
  value: string;
  label: string;
  defaultArgs: string;
}

interface SimulateResult {
  gatewayId: string;
  gatewaySlug: string;
  toolName: string;
  upstreamType: string;
  upstreamName: string;
  decision: "permitted" | "denied" | "approval-required";
  policyReason: string;
  effectiveRisk: OperationRisk;
  executed: boolean;
  status: string;
  output?: string;
  latencyMs: number;
  redactedCount: number;
}

export function McpGatewayInspectorPanel({
  gateway,
  tokens,
  devices,
  initialBearerToken,
  onExecuted,
}: McpGatewayInspectorPanelProps) {
  const { t, locale } = useLocale();
  const isAr = locale === "ar";

  const [mode, setMode] = React.useState<InspectorMode>("dry-run");
  const [rpcMethod, setRpcMethod] = React.useState<"tools/call" | "tools/list">("tools/call");
  const [bearerToken, setBearerToken] = React.useState(initialBearerToken);
  const [simTokenId, setSimTokenId] = React.useState<string>("any");
  const [approvalGranted, setApprovalGranted] = React.useState(false);

  const builtInOptions: ToolOption[] = React.useMemo(() => {
    const devId = devices[0]?.id ?? "dev-1";
    return [
      { value: "devices_list", label: "devices_list (Built-in)", defaultArgs: "{}" },
      {
        value: "files_read",
        label: "files_read (Built-in)",
        defaultArgs: JSON.stringify({ deviceId: devId, path: "/var/log/nginx/access.log" }, null, 2),
      },
      {
        value: "files_list",
        label: "files_list (Built-in)",
        defaultArgs: JSON.stringify({ deviceId: devId, path: "/var/log" }, null, 2),
      },
      {
        value: "processes_list",
        label: "processes_list (Built-in)",
        defaultArgs: JSON.stringify({ deviceId: devId }, null, 2),
      },
      {
        value: "services_list",
        label: "services_list (Proxy Hub)",
        defaultArgs: "{}",
      },
      {
        value: "env_list_scoped",
        label: "env_list_scoped (Env)",
        defaultArgs: "{}",
      },
      {
        value: "docker_inspect",
        label: "docker_inspect (Docker)",
        defaultArgs: JSON.stringify({ deviceId: devId, action: "ps" }, null, 2),
      },
      {
        value: "nginx_status",
        label: "nginx_status (Nginx)",
        defaultArgs: JSON.stringify({ deviceId: devId, action: "status" }, null, 2),
      },
      {
        value: "terminal_exec",
        label: "terminal_exec (Destructive/Privileged)",
        defaultArgs: JSON.stringify({ deviceId: devId, command: "whoami" }, null, 2),
      },
      {
        value: "browser_screenshot",
        label: "browser_screenshot (Playwright)",
        defaultArgs: JSON.stringify({ deviceId: devId, url: "https://example.com" }, null, 2),
      },
    ];
  }, [devices]);

  const federatedOptions: ToolOption[] = React.useMemo(() => {
    const out: ToolOption[] = [];
    for (const srv of gateway.servers) {
      for (const dt of srv.discoveredTools) {
        const fullName = `${srv.toolPrefix}__${dt.name}`;
        out.push({
          value: fullName,
          label: `${fullName} (${srv.serviceName})`,
          defaultArgs: "{}",
        });
      }
    }
    return out;
  }, [gateway.servers]);

  const allToolOptions = React.useMemo(
    () => [...federatedOptions, ...builtInOptions],
    [federatedOptions, builtInOptions],
  );

  const [selectedPreset, setSelectedPreset] = React.useState<string>(
    allToolOptions[0]?.value ?? "devices_list",
  );
  const [customToolName, setCustomToolName] = React.useState<string>(
    allToolOptions[0]?.value ?? "devices_list",
  );
  const [argsText, setArgsText] = React.useState<string>(allToolOptions[0]?.defaultArgs ?? "{}");
  const [running, setRunning] = React.useState(false);

  const [simResult, setSimResult] = React.useState<SimulateResult | null>(null);
  const [rawJson, setRawJson] = React.useState<string | null>(null);
  const [textBlocks, setTextBlocks] = React.useState<string[]>([]);
  const [images, setImages] = React.useState<{ mimeType: string; data: string }[]>([]);
  const [showRaw, setShowRaw] = React.useState(false);

  React.useEffect(() => {
    if (initialBearerToken && !bearerToken) {
      setBearerToken(initialBearerToken);
    }
  }, [initialBearerToken, bearerToken]);

  const handleSelectPreset = (toolValue: string) => {
    setSelectedPreset(toolValue);
    setCustomToolName(toolValue);
    const match = allToolOptions.find((o) => o.value === toolValue);
    if (match) setArgsText(match.defaultArgs);
  };

  const handleExecute = async () => {
    const targetTool = customToolName.trim() || selectedPreset;
    let parsedArgs: Record<string, unknown> = {};
    if (rpcMethod === "tools/call" || mode !== "raw-rpc") {
      try {
        const candidate = argsText.trim() ? JSON.parse(argsText) : {};
        if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
          toast.error(t.servicesHub.invalidMcpArguments);
          return;
        }
        parsedArgs = candidate as Record<string, unknown>;
      } catch {
        toast.error(t.servicesHub.invalidMcpArguments);
        return;
      }
    }

    setRunning(true);
    setSimResult(null);
    setRawJson(null);
    setTextBlocks([]);
    setImages([]);

    try {
      if (mode === "dry-run" || mode === "live-simulate") {
        const res = await authFetch(
          `/v1/mcp-gateway/gateways/${encodeURIComponent(gateway.id)}/simulate`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              toolName: targetTool,
              arguments: parsedArgs,
              ...(simTokenId !== "any" ? { tokenId: simTokenId } : {}),
              executeLive: mode === "live-simulate",
              approvalGranted,
            }),
          },
        );
        if (!res.ok) throw new Error("Failed");
        const data = (await res.json()) as SimulateResult;
        setSimResult(data);
        setRawJson(JSON.stringify(data, null, 2));
        if (data.output) setTextBlocks([data.output]);
        await onExecuted();
        return;
      }

      // Raw JSON-RPC call against /mcp or /mcp/gw/:slug
      const endpointPath = gateway.slug === "default" ? "/mcp" : `/mcp/gw/${encodeURIComponent(gateway.slug)}`;
      const res = await fetch(endpointPath, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(bearerToken.trim() ? { Authorization: `Bearer ${bearerToken.trim()}` } : {}),
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: Date.now(),
          method: rpcMethod,
          params:
            rpcMethod === "tools/list"
              ? {}
              : {
                  name: targetTool,
                  arguments: parsedArgs,
                },
        }),
      });
      const json = (await res.json()) as {
        result?: {
          tools?: Array<{ name: string; description?: string }>;
          content?: Array<{
            type?: string;
            text?: string;
            data?: string;
            mimeType?: string;
          }>;
        };
      };
      setRawJson(JSON.stringify(json, null, 2));
      const content = Array.isArray(json.result?.content) ? json.result.content : [];
      const texts: string[] = [];
      const imgs: { mimeType: string; data: string }[] = [];
      for (const item of content) {
        if (item?.type === "text" && typeof item.text === "string") {
          texts.push(item.text);
        } else if (
          item?.type === "image" &&
          typeof item.data === "string" &&
          typeof item.mimeType === "string" &&
          (item.mimeType === "image/png" ||
            item.mimeType === "image/jpeg" ||
            item.mimeType === "image/webp") &&
          /^[A-Za-z0-9+/=]+$/.test(item.data)
        ) {
          imgs.push({ mimeType: item.mimeType, data: item.data });
        }
      }
      if (texts.length === 0 && Array.isArray(json.result?.tools)) {
        texts.push(
          json.result.tools
            .map((tool) => `• ${tool.name}${tool.description ? ` — ${tool.description}` : ""}`)
            .join("\n"),
        );
      }
      setTextBlocks(texts);
      setImages(imgs);
      setShowRaw(texts.length === 0 && imgs.length === 0);
      await onExecuted();
    } catch {
      toast.error(t.empty.error);
    } finally {
      setRunning(false);
    }
  };

  return (
    <Card className="gap-4 py-5 shadow-none">
      <CardHeader className="px-5 pb-0">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
              <span>{t.gateway.inspectorTitle}</span>
            </CardTitle>
            <p className="text-xs text-muted-foreground mt-1">{t.gateway.inspectorDesc}</p>
          </div>
          <code dir="ltr" className="rounded-md border bg-muted/40 px-2.5 py-1 font-mono text-[11px] shrink-0">
            {gateway.slug === "default" ? "/mcp" : `/mcp/gw/${gateway.slug}`}
          </code>
        </div>
      </CardHeader>

      <CardContent className="px-5 space-y-4">
        {/* Execution mode buttons */}
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: "dry-run", label: t.gateway.modeDryRun },
              { id: "live-simulate", label: t.gateway.modeSimulateLive },
              { id: "raw-rpc", label: t.gateway.modeRawRpc },
            ] as const
          ).map((m) => (
            <Button
              key={m.id}
              type="button"
              size="sm"
              variant={mode === m.id ? "default" : "outline"}
              onClick={() => setMode(m.id)}
              className="min-h-[38px] whitespace-nowrap shrink-0 text-xs"
            >
              {m.label}
            </Button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-6 space-y-3">
            {mode === "raw-rpc" ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">{t.gateway.rpcMethodLabel}</Label>
                  <Select
                    value={rpcMethod}
                    onValueChange={(v) => setRpcMethod(v as "tools/call" | "tools/list")}
                  >
                    <SelectTrigger className="min-h-[42px] w-full font-mono text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="tools/call">tools/call</SelectItem>
                      <SelectItem value="tools/list">tools/list</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Bearer Token</Label>
                  <Input
                    dir="ltr"
                    value={bearerToken}
                    onChange={(e) => setBearerToken(e.target.value)}
                    placeholder={t.tokens.bearerPlaceholder}
                    className="min-h-[42px] font-mono text-xs"
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 items-end">
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">{t.gateway.tokenFilterOptional}</Label>
                  <Select value={simTokenId} onValueChange={setSimTokenId}>
                    <SelectTrigger className="min-h-[42px] w-full text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="any">{isAr ? "جلسة المالك الافتراضية" : "Workspace Session"}</SelectItem>
                      {tokens
                        .filter((tok) => tok.status === "active")
                        .map((tok) => (
                          <SelectItem key={tok.id} value={tok.id}>
                            {tok.name} ({tok.prefix}...)
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
                <label className="flex min-h-[42px] items-center gap-2 rounded-md border px-3 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={approvalGranted}
                    onChange={(e) => setApprovalGranted(e.target.checked)}
                    className="size-4 accent-primary"
                  />
                  <span>{t.gateway.simulateApprovalGranted}</span>
                </label>
              </div>
            )}

            {(mode !== "raw-rpc" || rpcMethod === "tools/call") && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">{t.gateway.selectGatewayTool}</Label>
                    <Select value={selectedPreset} onValueChange={handleSelectPreset}>
                      <SelectTrigger className="min-h-[42px] w-full font-mono text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {allToolOptions.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">{t.gateway.customToolName}</Label>
                    <Input
                      dir="ltr"
                      value={customToolName}
                      onChange={(e) => setCustomToolName(e.target.value)}
                      placeholder="prefix__tool_name"
                      className="min-h-[42px] font-mono text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">{t.gateway.jsonArgsLabel}</Label>
                  <textarea
                    dir="ltr"
                    rows={5}
                    value={argsText}
                    onChange={(e) => setArgsText(e.target.value)}
                    className="w-full rounded-md border border-input bg-background p-3 font-mono text-xs focus:border-ring focus:outline-none"
                  />
                </div>
              </>
            )}

            <Button
              type="button"
              onClick={() => void handleExecute()}
              disabled={running}
              aria-busy={running}
              className="w-full min-h-[44px]"
            >
              <Play className="size-4" aria-hidden="true" />
              <span>{t.gateway.runTestBtn}</span>
            </Button>
          </div>

          {/* Output / Policy Trace column */}
          <div className="lg:col-span-6 space-y-3">
            {simResult && (
              <div className="rounded-lg border bg-muted/20 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">{t.gateway.policyTraceTitle}</span>
                  <SemanticStatus
                    tone={
                      simResult.decision === "permitted"
                        ? "success"
                        : simResult.decision === "approval-required"
                          ? "warning"
                          : "danger"
                    }
                    icon={
                      simResult.decision === "permitted"
                        ? "check"
                        : simResult.decision === "approval-required"
                          ? "lock"
                          : "denied"
                    }
                    label={simResult.decision}
                  />
                </div>
                <dl className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <dt className="text-muted-foreground">{t.gateway.upstreamCol}</dt>
                    <dd className="font-medium truncate">
                      {simResult.upstreamName} ({simResult.upstreamType})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t.table.reason}</dt>
                    <dd dir="ltr" className="font-mono truncate rtl:text-right">
                      {simResult.policyReason}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t.table.risk}</dt>
                    <dd className="font-medium">{t.risks[simResult.effectiveRisk]}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t.gateway.latencyCol}</dt>
                    <dd dir="ltr" className="font-mono tabular-nums rtl:text-right">
                      {simResult.latencyMs}ms · {simResult.executed ? "executed" : "simulated"}
                    </dd>
                  </div>
                </dl>
              </div>
            )}

            {images.map((img, idx) => {
              const dataUrl = `data:${img.mimeType};base64,${img.data}`;
              return (
                <div key={idx} className="rounded-lg border bg-muted/20 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-medium">
                      <Camera className="size-4 text-primary" aria-hidden="true" />
                      <span>{t.tokens.screenshotTitle}</span>
                    </span>
                    <a
                      href={dataUrl}
                      download={`myshell-gateway-${idx + 1}.png`}
                      className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                    >
                      <Download className="size-3.5" aria-hidden="true" />
                      <span>{t.actions.downloadScreenshot}</span>
                    </a>
                  </div>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={dataUrl}
                    alt={t.tokens.screenshotTitle}
                    className="w-full max-h-72 rounded border bg-background object-contain"
                  />
                </div>
              );
            })}

            {textBlocks.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t.tokens.outputTextTitle}
                  </span>
                  {rawJson && (
                    <button
                      type="button"
                      onClick={() => setShowRaw((p) => !p)}
                      className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      <Code2 className="size-3" aria-hidden="true" />
                      <span>{showRaw ? t.actions.hideRawJson : t.actions.viewRawJson}</span>
                    </button>
                  )}
                </div>
                <pre
                  dir="ltr"
                  className="max-h-60 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words"
                >
                  {textBlocks.join("\n\n")}
                </pre>
              </div>
            )}

            {rawJson && (showRaw || textBlocks.length === 0) && (
              <pre
                dir="ltr"
                className="max-h-64 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all"
              >
                {rawJson}
              </pre>
            )}

            {!simResult && !rawJson && (
              <div className="rounded-lg border border-dashed py-12 px-4 text-center text-xs text-muted-foreground">
                {isAr
                  ? "اختر وضع الاختبار واضغط «تشغيل الاختبار» لمعاينة قرار السياسة والمخرجات."
                  : "Pick an inspection mode and click Execute Test to preview policy evaluation and output."}
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
