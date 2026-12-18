"use client";

import * as React from "react";
import type {
  DeviceRecord,
  McpClientTokenRecord,
  McpGroupStatus,
  McpToolGroupRecord,
} from "@myshell/contracts";
import {
  Blocks,
  Camera,
  Check,
  Code2,
  Copy,
  Download,
  KeyRound,
  Play,
  Plug,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocale } from "@/components/providers";
import { authFetch } from "@/components/providers";
import { SemanticStatus } from "./status-label";

interface McpSectionProps {
  toolGroups: McpToolGroupRecord[];
  tokens: McpClientTokenRecord[];
  devices: DeviceRecord[];
  onUpdated: () => Promise<void>;
}

const AVAILABLE_SCOPES = [
  "devices:read",
  "files:read",
  "files:write",
  "processes:read",
  "browser:read",
  "browser:write",
  "jobs:read",
  "jobs:write",
  "terminal:exec",
  "security:read",
  "services:read",
  "services:invoke",
  "env:read",
  "docker:read",
  "nginx:read",
  "systemctl:read",
] as const;

type McpTesterTool =
  | "devices_list"
  | "services_list"
  | "services_invoke"
  | "env_list_scoped"
  | "docker_inspect"
  | "nginx_status"
  | "systemctl_status"
  | "files_list"
  | "files_read"
  | "files_search"
  | "files_write_patch"
  | "files_edit_block"
  | "processes_list"
  | "process_start"
  | "process_output"
  | "process_terminate"
  | "browser_navigate"
  | "browser_extract"
  | "browser_screenshot"
  | "browser_click"
  | "browser_type"
  | "jobs_list"
  | "jobs_start"
  | "terminal_exec"
  | "security_evaluate";

export function McpSection({ toolGroups, tokens, devices, onUpdated }: McpSectionProps) {
  const { t } = useLocale();
  const descriptions = t.mcpDescriptions as Record<string, string>;

  const [tokenName, setTokenName] = React.useState("");
  const [selectedScopes, setSelectedScopes] = React.useState<string[]>([
    "devices:read",
    "files:read",
    "jobs:read",
    "security:read",
  ]);
  const [creatingToken, setCreatingToken] = React.useState(false);
  const [issuedRawToken, setIssuedRawToken] = React.useState<string | null>(null);
  const [copiedToken, setCopiedToken] = React.useState(false);
  const [updatingGroup, setUpdatingGroup] = React.useState<string | null>(null);

  const [bearerInput, setBearerInput] = React.useState("");
  const [selectedTool, setSelectedTool] = React.useState<McpTesterTool>("files_read");
  const [selectedDeviceId, setSelectedDeviceId] = React.useState(devices[0]?.id ?? "");
  const [argInput, setArgInput] = React.useState("/var/log/nginx/access.log");
  const [secondaryArg, setSecondaryArg] = React.useState(".log");
  const [tertiaryArg, setTertiaryArg] = React.useState("status=active");
  const [callingMcp, setCallingMcp] = React.useState(false);
  const [mcpResponse, setMcpResponse] = React.useState<string | null>(null);
  const [parsedTextBlocks, setParsedTextBlocks] = React.useState<string[]>([]);
  const [parsedImages, setParsedImages] = React.useState<{ mimeType: string; data: string }[]>([]);
  const [showRawJson, setShowRawJson] = React.useState(false);
  const [copiedCard, setCopiedCard] = React.useState<"endpoint" | "oauth" | "cli" | null>(null);
  const [originUrl, setOriginUrl] = React.useState("https://your-myshell-host");

  React.useEffect(() => {
    if (typeof window !== "undefined" && window.location.origin) {
      setOriginUrl(window.location.origin);
    }
  }, []);

  React.useEffect(() => {
    if (!selectedDeviceId && devices[0]?.id) {
      setSelectedDeviceId(devices[0].id);
    }
  }, [devices, selectedDeviceId]);

  const toggleScope = (scope: string) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  };

  const handleGroupStatusChange = async (groupId: string, status: McpGroupStatus) => {
    setUpdatingGroup(groupId);
    try {
      const res = await authFetch(`/v1/mcp/tools/${encodeURIComponent(groupId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error("Failed");
      await onUpdated();
      toast.success(`${groupId}: ${t.statusLabels[status]}`);
    } catch {
      toast.error(t.empty.error);
    } finally {
      setUpdatingGroup(null);
    }
  };

  const handleIssueToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingToken(true);
    try {
      const res = await authFetch("/v1/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: tokenName.trim() || "MCP Client",
          scopes: selectedScopes.length > 0 ? selectedScopes : ["devices:read"],
        }),
      });
      if (!res.ok) throw new Error("Failed");
      const data = (await res.json()) as { rawToken: string };
      setIssuedRawToken(data.rawToken);
      setBearerInput(data.rawToken);
      setTokenName("");
      await onUpdated();
    } catch {
      toast.error(t.empty.error);
    } finally {
      setCreatingToken(false);
    }
  };

  const handleRevokeToken = async (id: string) => {
    try {
      const res = await authFetch(`/v1/tokens/${encodeURIComponent(id)}/revoke`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("Failed");
      await onUpdated();
      toast.success(t.actions.revokeToken);
    } catch {
      toast.error(t.empty.error);
    }
  };

  const handleCopyToken = async () => {
    if (!issuedRawToken) return;
    try {
      await navigator.clipboard.writeText(issuedRawToken);
      setCopiedToken(true);
      toast.success(t.actions.copied);
      setTimeout(() => setCopiedToken(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCopyText = async (card: "endpoint" | "oauth" | "cli", value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedCard(card);
      toast.success(t.actions.copied);
      setTimeout(() => setCopiedCard(null), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleRunMcpCall = async () => {
    setCallingMcp(true);
    setMcpResponse(null);
    setParsedTextBlocks([]);
    setParsedImages([]);
    try {
      let args: Record<string, unknown> = {};
      if (selectedTool === "files_list") {
        args = { deviceId: selectedDeviceId, path: argInput };
      } else if (selectedTool === "files_read") {
        args = { deviceId: selectedDeviceId, path: argInput };
      } else if (selectedTool === "files_search") {
        args = { deviceId: selectedDeviceId, path: argInput, pattern: secondaryArg || ".log" };
      } else if (selectedTool === "files_write_patch") {
        args = {
          deviceId: selectedDeviceId,
          path: argInput,
          content: secondaryArg || "# updated via MCP",
        };
      } else if (selectedTool === "files_edit_block") {
        args = {
          deviceId: selectedDeviceId,
          path: argInput,
          oldText: secondaryArg || "status=pending",
          newText: tertiaryArg || "status=active",
        };
      } else if (selectedTool === "processes_list") {
        args = { deviceId: selectedDeviceId };
      } else if (selectedTool === "process_start") {
        args = { deviceId: selectedDeviceId, command: argInput };
      } else if (selectedTool === "process_output" || selectedTool === "process_terminate") {
        args = { deviceId: selectedDeviceId, processId: argInput };
      } else if (selectedTool === "browser_navigate") {
        args = { deviceId: selectedDeviceId, url: argInput };
      } else if (selectedTool === "browser_extract") {
        args = { deviceId: selectedDeviceId, url: argInput };
      } else if (selectedTool === "browser_screenshot") {
        args = { deviceId: selectedDeviceId, url: argInput };
      } else if (selectedTool === "browser_click") {
        args = { deviceId: selectedDeviceId, selector: argInput };
      } else if (selectedTool === "browser_type") {
        args = {
          deviceId: selectedDeviceId,
          selector: argInput,
          text: secondaryArg || "hello myshell",
        };
      } else if (selectedTool === "jobs_list") {
        args = { deviceId: selectedDeviceId };
      } else if (selectedTool === "jobs_start") {
        args = { deviceId: selectedDeviceId, toolName: "files.scan", path: argInput };
      } else if (selectedTool === "terminal_exec") {
        args = { deviceId: selectedDeviceId, command: argInput };
      } else if (selectedTool === "services_list") {
        args = {};
      } else if (selectedTool === "services_invoke") {
        args = { serviceId: argInput, method: "GET", path: secondaryArg || "" };
      } else if (selectedTool === "env_list_scoped") {
        args = {};
      } else if (selectedTool === "docker_inspect") {
        args = { deviceId: selectedDeviceId, action: secondaryArg === "images" ? "images" : "ps" };
      } else if (selectedTool === "nginx_status") {
        args = { deviceId: selectedDeviceId, action: secondaryArg === "sites" ? "sites" : secondaryArg === "test" ? "test" : "status" };
      } else if (selectedTool === "systemctl_status") {
        args = { deviceId: selectedDeviceId, ...(argInput.trim() ? { unit: argInput.trim() } : {}) };
      } else if (selectedTool === "security_evaluate") {
        args = {
          deviceId: selectedDeviceId,
          risk: secondaryArg || "write",
          path: argInput,
        };
      }

      const res = await fetch("/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${bearerInput.trim()}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: Date.now(),
          method: "tools/call",
          params: {
            name: selectedTool,
            arguments: args,
          },
        }),
      });
      const json = (await res.json()) as {
        result?: {
          content?: Array<{
            type?: string;
            text?: string;
            data?: string;
            mimeType?: string;
          }>;
        };
      };
      setMcpResponse(JSON.stringify(json, null, 2));
      const content = Array.isArray(json.result?.content) ? json.result.content : [];
      const texts: string[] = [];
      const images: { mimeType: string; data: string }[] = [];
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
          images.push({ mimeType: item.mimeType, data: item.data });
        }
      }
      setParsedTextBlocks(texts);
      setParsedImages(images);
      setShowRawJson(texts.length === 0 && images.length === 0);
      await onUpdated();
    } catch {
      toast.error(t.empty.error);
    } finally {
      setCallingMcp(false);
    }
  };

  const needsArgInput =
    selectedTool !== "devices_list" &&
    selectedTool !== "services_list" &&
    selectedTool !== "env_list_scoped" &&
    selectedTool !== "processes_list" &&
    selectedTool !== "jobs_list";

  const secondaryFieldLabel =
    selectedTool === "files_search"
      ? t.tokens.patternLabel
      : selectedTool === "files_write_patch"
        ? t.tokens.contentLabel
        : selectedTool === "files_edit_block"
          ? t.tokens.oldTextLabel
          : selectedTool === "browser_type"
            ? t.tokens.typeTextLabel
            : selectedTool === "security_evaluate"
              ? t.table.risk
              : null;

  return (
    <section className="space-y-5">
      <Tabs defaultValue="groups" className="space-y-5">
        <TabsList className="group-data-[orientation=horizontal]/tabs:h-auto p-1 flex-wrap">
          <TabsTrigger value="groups" className="min-h-[38px] px-4">
            {t.tokens.tabGroups}
          </TabsTrigger>
          <TabsTrigger value="gateway" className="min-h-[38px] px-4">
            {t.tokens.tabGateway}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="groups" className="mt-0">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {toolGroups.map((group) => (
              <Card key={group.id} className="gap-3 py-4 shadow-none">
                <CardHeader className="px-5 pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="flex items-center gap-2 text-sm font-semibold font-mono">
                      <Blocks className="size-4 text-muted-foreground" aria-hidden="true" />
                      <span>{group.name}</span>
                    </CardTitle>
                    <SemanticStatus
                      tone={
                        group.status === "enabled"
                          ? "success"
                          : group.status === "policy-gated"
                            ? "warning"
                            : "danger"
                      }
                      icon={
                        group.status === "enabled"
                          ? "check"
                          : group.status === "policy-gated"
                            ? "lock"
                            : "denied"
                      }
                      label={t.statusLabels[group.status]}
                    />
                  </div>
                </CardHeader>
                <CardContent className="px-5 space-y-3">
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {descriptions[group.id] ?? group.name}
                  </p>
                  <div className="flex items-center justify-between gap-2 border-t pt-2.5 text-xs text-muted-foreground tabular-nums">
                    <span>
                      {t.table.toolsCount}: {group.toolsCount} · {t.risks[group.risk]}
                    </span>
                    <Select
                      value={group.status}
                      disabled={updatingGroup === group.id}
                      onValueChange={(v) => void handleGroupStatusChange(group.id, v as McpGroupStatus)}
                    >
                      <SelectTrigger className="h-8 w-auto min-w-[120px] text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="enabled">{t.statusLabels.enabled}</SelectItem>
                        <SelectItem value="policy-gated">{t.statusLabels["policy-gated"]}</SelectItem>
                        <SelectItem value="disabled">{t.statusLabels.disabled}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="gateway" className="mt-0 space-y-6">
          <Card className="gap-3 py-4 shadow-none">
            <CardHeader className="px-5 pb-0">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Plug className="size-4 text-primary" aria-hidden="true" />
                <span>{t.tokens.builderTitle}</span>
              </CardTitle>
              <p className="text-xs text-muted-foreground">{t.tokens.builderDesc}</p>
            </CardHeader>
            <CardContent className="px-5 grid grid-cols-1 gap-3 md:grid-cols-3">
              {(
                [
                  {
                    id: "endpoint" as const,
                    label: t.tokens.endpointLabel,
                    value: `${originUrl}/mcp`,
                  },
                  {
                    id: "oauth" as const,
                    label: t.tokens.oauthLabel,
                    value: `${originUrl}/.well-known/oauth-protected-resource`,
                  },
                  {
                    id: "cli" as const,
                    label: t.tokens.cliConnectLabel,
                    value: `claude mcp add --transport http myshell ${originUrl}/mcp`,
                  },
                ] as const
              ).map((item) => (
                <div
                  key={item.id}
                  className="min-w-0 rounded-lg border bg-muted/30 p-3 flex flex-col justify-between gap-2"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-muted-foreground">
                        {item.label}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t.actions.copyCode}
                        onClick={() => void handleCopyText(item.id, item.value)}
                        className="size-7 text-muted-foreground hover:text-foreground shrink-0"
                      >
                        {copiedCard === item.id ? (
                          <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy className="size-3.5" />
                        )}
                      </Button>
                    </div>
                    <code dir="ltr" className="block text-xs font-mono break-all">
                      {item.value}
                    </code>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* MCP Client Tokens */}
            <Card className="lg:col-span-6 min-w-0 gap-4 py-5 shadow-none">
              <CardHeader className="px-5 pb-0">
                <CardTitle className="text-base font-semibold">{t.tokens.title}</CardTitle>
                <p className="text-xs text-muted-foreground">{t.tokens.desc}</p>
              </CardHeader>
              <CardContent className="px-5 space-y-4">
                <form onSubmit={handleIssueToken} className="space-y-3">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <Input
                      value={tokenName}
                      onChange={(e) => setTokenName(e.target.value)}
                      placeholder={t.tokens.namePlaceholder}
                      className="min-h-[44px] flex-1"
                    />
                    <Button
                      type="submit"
                      disabled={creatingToken}
                      className="min-h-[44px] whitespace-nowrap shrink-0"
                    >
                      <KeyRound className="size-4" aria-hidden="true" />
                      <span>{t.actions.issueToken}</span>
                    </Button>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs text-muted-foreground">{t.tokens.scopesLabel}</Label>
                    <div className="flex flex-wrap gap-1.5">
                      {AVAILABLE_SCOPES.map((scope) => {
                        const active = selectedScopes.includes(scope);
                        return (
                          <button
                            key={scope}
                            type="button"
                            onClick={() => toggleScope(scope)}
                            dir="ltr"
                            className={`min-h-[34px] px-2.5 py-1 rounded-md border font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
                              active
                                ? "bg-primary text-primary-foreground border-primary"
                                : "bg-background text-muted-foreground hover:text-foreground border-input"
                            }`}
                          >
                            {scope}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </form>

                {issuedRawToken && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 space-y-2 dark:border-amber-900/60 dark:bg-amber-950/30">
                    <div className="text-xs font-medium text-amber-900 dark:text-amber-200">
                      {t.tokens.onceWarning}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <code dir="ltr" className="min-w-0 font-mono text-xs break-all">
                        {issuedRawToken}
                      </code>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleCopyToken}
                        className="min-h-[38px] shrink-0"
                      >
                        {copiedToken ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                        <span>{copiedToken ? t.actions.copied : t.actions.copyCode}</span>
                      </Button>
                    </div>
                  </div>
                )}

                <div className="divide-y border rounded-lg">
                  {tokens.map((tok) => (
                    <div
                      key={tok.id}
                      className="flex items-center justify-between gap-3 px-4 py-3 min-h-[56px]"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{tok.name}</div>
                        <div dir="ltr" className="text-[11px] text-muted-foreground font-mono truncate">
                          {tok.prefix}... · {tok.scopes.join(", ")}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <SemanticStatus
                          tone={tok.status === "active" ? "success" : "danger"}
                          icon={tok.status === "active" ? "check" : "denied"}
                          label={t.statusLabels[tok.status]}
                        />
                        {tok.status === "active" && (
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            onClick={() => void handleRevokeToken(tok.id)}
                            aria-label={t.actions.revokeToken}
                            className="size-9 text-destructive hover:text-destructive"
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* Live Streamable HTTP /mcp Tester */}
            <Card className="lg:col-span-6 min-w-0 gap-4 py-5 shadow-none">
              <CardHeader className="px-5 pb-0">
                <CardTitle className="text-base font-semibold">{t.tokens.testerTitle}</CardTitle>
                <p className="text-xs text-muted-foreground">{t.tokens.testerDesc}</p>
              </CardHeader>
              <CardContent className="px-5 space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="mcp-bearer-token" className="text-xs font-medium">Bearer Token</Label>
                  <Input
                    id="mcp-bearer-token"
                    dir="ltr"
                    value={bearerInput}
                    onChange={(e) => setBearerInput(e.target.value)}
                    placeholder={t.tokens.bearerPlaceholder}
                    className="min-h-[44px] font-mono text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="mcp-tester-tool" className="text-xs font-medium">{t.tokens.toolLabel}</Label>
                    <Select
                      value={selectedTool}
                      onValueChange={(v) => {
                        const tool = v as McpTesterTool;
                        setSelectedTool(tool);
                        if (tool === "terminal_exec" || tool === "process_start") {
                          setArgInput("whoami");
                        } else if (tool === "process_output" || tool === "process_terminate") {
                          setArgInput("proc_demo_1");
                        } else if (tool === "files_list") {
                          setArgInput("/var/log");
                        } else if (tool === "files_search") {
                          setArgInput("/var/log");
                          setSecondaryArg(".log");
                        } else if (tool === "files_read" || tool === "jobs_start") {
                          setArgInput("/var/log/nginx/access.log");
                        } else if (
                          tool === "browser_navigate" ||
                          tool === "browser_extract" ||
                          tool === "browser_screenshot"
                        ) {
                          setArgInput("https://example.com");
                        } else if (tool === "browser_click") {
                          setArgInput("button[type='submit']");
                        } else if (tool === "browser_type") {
                          setArgInput("input[name='q']");
                          setSecondaryArg("hello myshell");
                        } else if (tool === "files_write_patch") {
                          setArgInput("/Users/dawood/workspace/note.md");
                          setSecondaryArg("# updated via MCP");
                        } else if (tool === "files_edit_block") {
                          setArgInput("/Users/dawood/workspace/note.md");
                          setSecondaryArg("status=pending");
                          setTertiaryArg("status=active");
                        } else if (tool === "services_list") {
                          setArgInput("");
                        } else if (tool === "services_invoke") {
                          setArgInput("svc-1");
                          setSecondaryArg("/");
                        } else if (tool === "env_list_scoped") {
                          setArgInput("");
                        } else if (tool === "docker_inspect") {
                          setArgInput("");
                          setSecondaryArg("ps");
                        } else if (tool === "nginx_status") {
                          setArgInput("");
                          setSecondaryArg("status");
                        } else if (tool === "systemctl_status") {
                          setArgInput("nginx.service");
                        } else if (tool === "security_evaluate") {
                          setArgInput("/Users/dawood/workspace/note.md");
                          setSecondaryArg("write");
                        }
                      }}
                    >
                      <SelectTrigger id="mcp-tester-tool" className="min-h-[44px] w-full font-mono text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="devices_list">devices_list</SelectItem>
                        <SelectItem value="services_list">services_list</SelectItem>
                        <SelectItem value="services_invoke">services_invoke</SelectItem>
                        <SelectItem value="env_list_scoped">env_list_scoped</SelectItem>
                        <SelectItem value="docker_inspect">docker_inspect</SelectItem>
                        <SelectItem value="nginx_status">nginx_status</SelectItem>
                        <SelectItem value="systemctl_status">systemctl_status</SelectItem>
                        <SelectItem value="files_list">files_list</SelectItem>
                        <SelectItem value="files_read">files_read</SelectItem>
                        <SelectItem value="files_search">files_search</SelectItem>
                        <SelectItem value="files_write_patch">files_write_patch</SelectItem>
                        <SelectItem value="files_edit_block">files_edit_block</SelectItem>
                        <SelectItem value="processes_list">processes_list</SelectItem>
                        <SelectItem value="process_start">process_start</SelectItem>
                        <SelectItem value="process_output">process_output</SelectItem>
                        <SelectItem value="process_terminate">process_terminate</SelectItem>
                        <SelectItem value="browser_navigate">browser_navigate</SelectItem>
                        <SelectItem value="browser_extract">browser_extract</SelectItem>
                        <SelectItem value="browser_screenshot">browser_screenshot</SelectItem>
                        <SelectItem value="browser_click">browser_click</SelectItem>
                        <SelectItem value="browser_type">browser_type</SelectItem>
                        <SelectItem value="jobs_list">jobs_list</SelectItem>
                        <SelectItem value="jobs_start">jobs_start</SelectItem>
                        <SelectItem value="terminal_exec">terminal_exec</SelectItem>
                        <SelectItem value="security_evaluate">security_evaluate</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="mcp-tester-device" className="text-xs font-medium">{t.tokens.deviceLabel}</Label>
                    <Select
                      value={selectedDeviceId}
                      disabled={
                        selectedTool === "devices_list" ||
                        selectedTool === "services_list" ||
                        selectedTool === "services_invoke" ||
                        selectedTool === "env_list_scoped"
                      }
                      onValueChange={setSelectedDeviceId}
                    >
                      <SelectTrigger id="mcp-tester-device" className="min-h-[44px] w-full text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {devices.map((d) => (
                          <SelectItem key={d.id} value={d.id}>
                            {d.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {needsArgInput && (
                  <div className="space-y-1.5">
                    <Label className="text-xs font-medium">{t.tokens.pathOrCmdLabel}</Label>
                    <Input
                      dir="ltr"
                      value={argInput}
                      onChange={(e) => setArgInput(e.target.value)}
                      className="min-h-[44px] font-mono text-xs"
                    />
                  </div>
                )}

                {secondaryFieldLabel && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label className="text-xs font-medium">{secondaryFieldLabel}</Label>
                      <Input
                        dir="ltr"
                        value={secondaryArg}
                        onChange={(e) => setSecondaryArg(e.target.value)}
                        className="min-h-[44px] font-mono text-xs"
                      />
                    </div>
                    {selectedTool === "files_edit_block" && (
                      <div className="space-y-1.5">
                        <Label className="text-xs font-medium">{t.tokens.newTextLabel}</Label>
                        <Input
                          dir="ltr"
                          value={tertiaryArg}
                          onChange={(e) => setTertiaryArg(e.target.value)}
                          className="min-h-[44px] font-mono text-xs"
                        />
                      </div>
                    )}
                  </div>
                )}

                <Button
                  type="button"
                  onClick={() => void handleRunMcpCall()}
                  disabled={callingMcp}
                  aria-busy={callingMcp}
                  className="w-full min-h-[44px]"
                >
                  <Play className="size-4" aria-hidden="true" />
                  <span>{t.actions.runMcpCall}</span>
                </Button>

                {parsedImages.map((img, idx) => {
                  const dataUrl = `data:${img.mimeType};base64,${img.data}`;
                  return (
                    <div key={idx} className="rounded-lg border bg-muted/20 p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-medium">
                          <Camera className="size-4 text-primary" aria-hidden="true" />
                          <span>{t.tokens.screenshotTitle}</span>
                        </div>
                        <a
                          href={dataUrl}
                          download={`myshell-screenshot-${idx + 1}.png`}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline whitespace-nowrap"
                        >
                          <Download className="size-3.5" aria-hidden="true" />
                          <span>{t.actions.downloadScreenshot}</span>
                        </a>
                      </div>
                      <div className="overflow-hidden rounded-md border bg-background">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={dataUrl}
                          alt={t.tokens.screenshotTitle}
                          className="w-full h-auto max-h-80 object-contain"
                        />
                      </div>
                    </div>
                  );
                })}

                {parsedTextBlocks.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-muted-foreground">
                        {t.tokens.outputTextTitle}
                      </span>
                      {mcpResponse && (
                        <button
                          type="button"
                          onClick={() => setShowRawJson((prev) => !prev)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                        >
                          <Code2 className="size-3" aria-hidden="true" />
                          <span>{showRawJson ? t.actions.hideRawJson : t.actions.viewRawJson}</span>
                        </button>
                      )}
                    </div>
                    <pre
                      dir="ltr"
                      className="max-h-56 overflow-auto rounded-lg border bg-muted/40 p-3 text-[11px] font-mono leading-relaxed whitespace-pre-wrap break-words"
                    >
                      {parsedTextBlocks.join("\n\n")}
                    </pre>
                  </div>
                )}

                {mcpResponse && showRawJson && (
                  <pre
                    dir="ltr"
                    className="max-h-60 overflow-auto rounded-lg border bg-muted/40 p-3 text-[11px] font-mono leading-relaxed whitespace-pre-wrap break-all"
                  >
                    {mcpResponse}
                  </pre>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </section>
  );
}
