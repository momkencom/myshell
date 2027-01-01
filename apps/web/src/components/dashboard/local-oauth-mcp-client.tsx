"use client";

import * as React from "react";
import Link from "next/link";
import type { DeviceRecord, TrustLevel } from "@myshell/contracts";
import {
  Activity,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FolderOpen,
  KeyRound,
  Layers,
  Loader2,
  Play,
  Plug,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Unplug,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { authFetch, useLocale, useLocalMcpOAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";

interface LoadedMcpTool {
  name: string;
  description?: string;
  annotations?: {
    title?: string;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
  inputSchema?: {
    type?: string;
    properties?: Record<string, { type?: string; description?: string }>;
    required?: string[];
  };
}

interface ScopeCatalogResponse {
  totalTools: number;
  scopes: Array<{ scope: string; toolCount: number; readOnlyCount: number }>;
}

interface RpcExecutionResult {
  toolName: string;
  httpStatus: number;
  latencyMs: number;
  rateLimitRemaining: string | null;
  rateLimitLimit: string | null;
  isError: boolean;
  parsedPayload: Record<string, unknown> | null;
  rawText: string;
  rawEnvelope: string;
}

const READ_ONLY_PRESET = [
  "devices:read",
  "metrics:read",
  "jobs:read",
  "connections:read",
  "connections:execute",
  "vault:metadata",
  "schedules:read",
  "monitoring:read",
  "history:read",
  "db:read",
  "files:read",
  "costs:read",
  "links:read",
  "backups:read",
  "toolkit:read",
];

const FULL_ACCESS_CLI_PRESET = [
  ...READ_ONLY_PRESET,
  "commands:exec",
  "files:write",
  "jobs:control",
  "sessions:control",
  "tunnels:control",
  "approvals:request",
];

const MAIN_QUICK_TOOLS: Array<{ name: string; label: string; group: string }> = [
  { name: "run_command", label: "run_command", group: "Computer" },
  { name: "start_process", label: "start_process", group: "Computer" },
  { name: "list_sessions", label: "list_sessions", group: "Computer" },
  { name: "list_processes", label: "list_processes", group: "Computer" },
  { name: "list_devices", label: "list_devices", group: "Computer" },
  { name: "read_file", label: "read_file", group: "Computer" },
  { name: "list_directory", label: "list_directory", group: "Computer" },
  { name: "search_files", label: "search_files", group: "Computer" },
  { name: "command_exec", label: "command_exec", group: "CLI" },
  { name: "myshell.command_exec", label: "myshell.command_exec", group: "CLI" },
  { name: "command_exec_many", label: "command_exec_many", group: "CLI" },
  { name: "myshell.cli_exec", label: "cli_exec", group: "CLI" },
  { name: "myshell.list_devices", label: "list_devices", group: "Devices" },
  { name: "myshell.get_device_metrics", label: "get_device_metrics", group: "Devices" },
  { name: "myshell.device_exec", label: "device_exec", group: "Exec" },
  { name: "myshell.terminal_run", label: "terminal_run", group: "Exec" },
  { name: "myshell.device_exec_many", label: "device_exec_many", group: "Exec" },
  { name: "myshell.job_start", label: "job_start", group: "Jobs" },
  { name: "myshell.updates_list", label: "updates_list", group: "Ops" },
  { name: "myshell.files_list", label: "files_list", group: "Files" },
  { name: "myshell.files_read", label: "files_read", group: "Files" },
  { name: "myshell.files_write", label: "files_write", group: "Files" },
  { name: "myshell.session_open", label: "session_open", group: "Session" },
  { name: "myshell.session_exec", label: "session_exec", group: "Session" },
  { name: "myshell.tunnel_open", label: "tunnel_open", group: "Tunnel" },
  { name: "myshell.data_query", label: "data_query", group: "Data" },
  { name: "myshell.backup_list", label: "backup_list", group: "Backup" },
  { name: "skills_list", label: "skills_list", group: "Skills" },
  { name: "skills_load", label: "skills_load", group: "Skills" },
  { name: "skills_install", label: "skills_install", group: "Skills" },
  { name: "skills_uninstall", label: "skills_uninstall", group: "Skills" },
  { name: "util_hash_digest", label: "util_hash_digest", group: "Util" },
];

function buildDefaultArgs(toolName: string, device: DeviceRecord | undefined, allDevices: DeviceRecord[]): Record<string, unknown> {
  const deviceId = device?.id ?? allDevices[0]?.id ?? "";
  const rootPath = device?.policy?.allowedPaths?.[0] ?? "/tmp";

  switch (toolName) {
    case "myshell.list_devices":
    case "myshell.list_connections":
    case "myshell.list_vault_metadata":
    case "myshell.list_jobs":
    case "myshell.list_schedules":
    case "myshell.list_approval_requests":
    case "myshell.alerts_list":
    case "myshell.checks_list":
    case "myshell.costs_summary":
    case "myshell.backup_list":
    case "myshell.tunnel_list":
    case "myshell.desktop_list":
    case "myshell.web_link_list":
    case "myshell.mcp_history":
    case "myshell.data_sources":
    case "myshell.data_tables":
      return {};
    case "myshell.updates_list":
    case "myshell.account_updates_list":
      return deviceId ? { deviceId, refresh: true } : { refresh: true };
    case "myshell.get_device":
    case "myshell.get_device_metrics":
    case "myshell.metrics_history":
    case "myshell.account_server_metrics":
      return deviceId ? { deviceId } : {};
    case "command_exec":
    case "myshell.command_exec":
    case "myshell.cli_exec":
    case "myshell.device_exec":
    case "myshell.terminal_run":
    case "myshell.job_start":
      return { deviceId, command: "uptime" };
    case "command_exec_many":
    case "myshell.command_exec_many":
    case "myshell.device_exec_many":
    case "myshell.terminal_run_many":
      return {
        deviceIds: allDevices.slice(0, 3).map((d) => d.id),
        command: "uptime",
      };
    case "myshell.files_list":
      return { deviceId, path: rootPath };
    case "myshell.files_read":
    case "myshell.files_get":
      return { deviceId, path: `${rootPath.replace(/\/$/, "")}/README.md` };
    case "myshell.files_write":
    case "myshell.files_put":
      return {
        deviceId,
        path: `${rootPath.replace(/\/$/, "")}/myshell-oauth-check.txt`,
        content: "Verified via Local OAuth2 MCP Client\n",
      };
    case "myshell.files_mkdir":
      return { deviceId, path: `${rootPath.replace(/\/$/, "")}/myshell-temp` };
    case "myshell.file_search":
      return { deviceId, path: rootPath, query: "status" };
    case "myshell.session_open":
    case "myshell.session_start":
    case "myshell.terminal_open":
      return { deviceId, label: "OAuth2 Session", program: "shell" };
    case "myshell.session_exec":
    case "myshell.session_send":
      return { sessionId: "", command: "pwd" };
    case "myshell.tunnel_open":
      return { deviceId, remotePort: 8080, localPort: 0, ttlMinutes: 15 };
    case "myshell.data_query":
      return { sql: "SELECT id, name, status FROM devices LIMIT 10" };
    case "util_hash_digest":
      return { algorithm: "sha256", input: "myshell-oauth2-mcp" };
    case "util_json_format":
      return { json: '{"myshell":"mcp","oauth":2.1}', compact: false };
    case "myshell.generate_password":
      return { length: 24, includeSymbols: true };
    case "run_command":
      return { ...(deviceId ? { deviceId } : {}), command: "uptime" };
    case "start_process":
      return { ...(deviceId ? { deviceId } : {}), command: "node -i", timeoutMs: 1500 };
    case "interact_with_process":
      return { ...(deviceId ? { deviceId } : {}), sessionId: "", input: "1 + 1\n", timeoutMs: 1500 };
    case "read_process_output":
    case "force_terminate":
      return { ...(deviceId ? { deviceId } : {}), sessionId: "" };
    case "list_sessions":
      return deviceId ? { deviceId } : {};
    case "list_processes":
      return { ...(deviceId ? { deviceId } : {}), limit: 25 };
    case "list_devices":
      return {};
    case "read_file":
      return { ...(deviceId ? { deviceId } : {}), path: `${rootPath.replace(/\/$/, "")}/README.md`, offset: 0, length: 200 };
    case "read_multiple_files":
      return { ...(deviceId ? { deviceId } : {}), paths: [`${rootPath.replace(/\/$/, "")}/README.md`] };
    case "write_file":
      return { ...(deviceId ? { deviceId } : {}), path: `${rootPath.replace(/\/$/, "")}/myshell-note.txt`, content: "Hello\n", mode: "rewrite" };
    case "edit_block":
      return { ...(deviceId ? { deviceId } : {}), path: `${rootPath.replace(/\/$/, "")}/myshell-note.txt`, oldText: "Hello", newText: "Updated" };
    case "move_file":
      return { ...(deviceId ? { deviceId } : {}), source: `${rootPath.replace(/\/$/, "")}/old.txt`, destination: `${rootPath.replace(/\/$/, "")}/new.txt` };
    case "create_directory":
      return { ...(deviceId ? { deviceId } : {}), path: `${rootPath.replace(/\/$/, "")}/myshell-temp` };
    case "list_directory":
      return { ...(deviceId ? { deviceId } : {}), path: rootPath, depth: 2, limit: 200 };
    case "get_file_info":
      return { ...(deviceId ? { deviceId } : {}), path: `${rootPath.replace(/\/$/, "")}/README.md` };
    case "download_file":
      return { ...(deviceId ? { deviceId } : {}), url: "https://example.com/file.txt", path: `${rootPath.replace(/\/$/, "")}/file.txt` };
    case "open_file":
      return { ...(deviceId ? { deviceId } : {}), path: `${rootPath.replace(/\/$/, "")}/README.md` };
    case "search_files":
      return { ...(deviceId ? { deviceId } : {}), path: rootPath, pattern: "status" };
    case "start_search":
      return { ...(deviceId ? { deviceId } : {}), path: rootPath, pattern: "status", searchType: "both", ignoreCase: true };
    case "get_more_search_results":
      return { ...(deviceId ? { deviceId } : {}), searchId: "", offset: 0, length: 50 };
    case "stop_search":
      return { ...(deviceId ? { deviceId } : {}), searchId: "" };
    case "skills_list":
    case "myshell.skills_list":
      return deviceId ? { deviceId } : {};
    case "skills_load":
    case "myshell.skills_load":
      return { name: "docker-ops", ...(deviceId ? { deviceId } : {}) };
    case "skills_install":
    case "myshell.skills_install":
      return {
        name: "docker-ops",
        description: "Docker container diagnostics and cleanup checks",
        content: "---\nname: docker-ops\ndescription: Docker container diagnostics and cleanup checks\n---\n\n1. Check running containers with `docker ps`.\n2. Inspect unhealthy services cleanly.\n",
        overwrite: true,
        ...(deviceId ? { deviceId } : {}),
      };
    case "skills_uninstall":
    case "myshell.skills_uninstall":
      return { name: "docker-ops", ...(deviceId ? { deviceId } : {}) };
    default:
      return deviceId ? { deviceId } : {};
  }
}

function parseSseOrJson(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return JSON.parse(trimmed);
  }
  const dataLines = trimmed
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .filter(Boolean);
  if (dataLines.length > 0) {
    return JSON.parse(dataLines[dataLines.length - 1]!);
  }
  return trimmed;
}

export function LocalOAuthMcpClient({ devices }: { devices: DeviceRecord[] }) {
  const { locale } = useLocale();
  const ar = locale === "ar";
  const { session, updateSessionTrustLevel, clearSession } = useLocalMcpOAuth();

  const [clientName, setClientName] = React.useState("MyShell Local MCP Client");
  const [preset, setPreset] = React.useState<"full" | "cli" | "read">("full");
  const [connecting, setConnecting] = React.useState(false);
  const [savingClientTrust, setSavingClientTrust] = React.useState(false);
  const [allKnownScopes, setAllKnownScopes] = React.useState<string[]>([]);
  const [totalServerTools, setTotalServerTools] = React.useState<number>(130);

  const [showDiscovery, setShowDiscovery] = React.useState(false);
  const [discoveryMeta, setDiscoveryMeta] = React.useState<Record<string, unknown> | null>(null);

  const [loadingTools, setLoadingTools] = React.useState(false);
  const [loadedTools, setLoadedTools] = React.useState<LoadedMcpTool[]>([]);
  const [toolsError, setToolsError] = React.useState<string | null>(null);
  const [serverInfo, setServerInfo] = React.useState<{
    name?: string | undefined;
    version?: string | undefined;
    protocolVersion?: string | undefined;
  } | null>(null);

  const [toolSearch, setToolSearch] = React.useState("");
  const [annotationFilter, setAnnotationFilter] = React.useState<"all" | "readonly" | "write" | "destructive">("all");

  const [selectedDeviceId, setSelectedDeviceId] = React.useState<string>("");
  const [quickCommand, setQuickCommand] = React.useState("uptime");
  const [quickCwd, setQuickCwd] = React.useState("");
  const [activeToolName, setActiveToolName] = React.useState("command_exec");
  const [argsJsonText, setArgsJsonText] = React.useState("{}");
  const [executing, setExecuting] = React.useState(false);
  const [execResult, setExecResult] = React.useState<RpcExecutionResult | null>(null);

  React.useEffect(() => {
    if (!selectedDeviceId && devices.length > 0) {
      const preferred =
        devices.find((d) => d.status === "online" && d.liveTunnelConnected) ??
        devices.find((d) => d.status === "online") ??
        devices[0];
      if (preferred) {
        setSelectedDeviceId(preferred.id);
        setArgsJsonText(JSON.stringify(buildDefaultArgs("command_exec", preferred, devices), null, 2));
      }
    }
  }, [devices, selectedDeviceId]);

  React.useEffect(() => {
    let active = true;
    fetch("/v1/oauth/scopes")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ScopeCatalogResponse | null) => {
        if (!active || !data || !Array.isArray(data.scopes)) return;
        setAllKnownScopes(data.scopes.map((entry) => entry.scope));
        if (typeof data.totalTools === "number" && data.totalTools > 0) {
          setTotalServerTools(data.totalTools);
        }
      })
      .catch(() => {
        // Fallback when discovery endpoint unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  const selectedDevice = React.useMemo(
    () => devices.find((d) => d.id === selectedDeviceId) ?? devices[0],
    [devices, selectedDeviceId],
  );

  const loadDiscoveryMetadata = React.useCallback(async () => {
    try {
      const [asRes, rsRes] = await Promise.all([
        fetch("/.well-known/oauth-authorization-server"),
        fetch("/.well-known/oauth-protected-resource/mcp"),
      ]);
      const [asJson, rsJson] = await Promise.all([
        asRes.ok ? asRes.json() : null,
        rsRes.ok ? rsRes.json() : null,
      ]);
      setDiscoveryMeta({
        authorizationServer: asJson,
        protectedResource: rsJson,
      });
    } catch {
      setDiscoveryMeta(null);
    }
  }, []);

  const postMcpRpc = React.useCallback(
    async (accessToken: string, method: string, params?: Record<string, unknown>) => {
      const started = performance.now();
      const response = await fetch("/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json, text/event-stream",
          "Content-Type": "application/json",
          "MCP-Protocol-Version": "2025-11-25",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: Date.now(),
          method,
          ...(params !== undefined ? { params } : {}),
        }),
      });
      const latencyMs = Math.round(performance.now() - started);
      const rawBody = await response.text();
      let parsed: unknown = null;
      try {
        parsed = parseSseOrJson(rawBody);
      } catch {
        parsed = rawBody;
      }
      return {
        status: response.status,
        ok: response.ok,
        latencyMs,
        rateLimitRemaining: response.headers.get("X-RateLimit-Remaining"),
        rateLimitLimit: response.headers.get("X-RateLimit-Limit"),
        parsed,
        rawBody,
      };
    },
    [],
  );

  const syncToolsFromServer = React.useCallback(async () => {
    if (!session?.accessToken) return;
    setLoadingTools(true);
    setToolsError(null);
    try {
      const initRes = await postMcpRpc(session.accessToken, "initialize", {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: session.clientName, version: "1.0.0" },
      });
      if (!initRes.ok) {
        throw new Error(`initialize failed (${initRes.status})`);
      }
      const initEnvelope = initRes.parsed as {
        result?: {
          protocolVersion?: string;
          serverInfo?: { name?: string; version?: string };
        };
        error?: { message?: string };
      } | null;
      if (initEnvelope?.error) {
        throw new Error(initEnvelope.error.message || "MCP initialize failed");
      }
      setServerInfo({
        protocolVersion: initEnvelope?.result?.protocolVersion,
        name: initEnvelope?.result?.serverInfo?.name,
        version: initEnvelope?.result?.serverInfo?.version,
      });

      const listRes = await postMcpRpc(session.accessToken, "tools/list");
      const listEnvelope = listRes.parsed as {
        result?: { tools?: LoadedMcpTool[] };
        error?: { message?: string };
      } | null;
      if (!listRes.ok || listEnvelope?.error) {
        throw new Error(listEnvelope?.error?.message || `tools/list failed (${listRes.status})`);
      }
      const tools = Array.isArray(listEnvelope?.result?.tools) ? listEnvelope.result.tools : [];
      setLoadedTools(tools);
    } catch (err: unknown) {
      setToolsError(err instanceof Error ? err.message : "Failed to load MCP tools");
      setLoadedTools([]);
    } finally {
      setLoadingTools(false);
    }
  }, [postMcpRpc, session]);

  React.useEffect(() => {
    if (session?.accessToken) {
      void syncToolsFromServer();
    } else {
      setLoadedTools([]);
      setServerInfo(null);
      setToolsError(null);
    }
  }, [session?.accessToken, syncToolsFromServer]);

  const handleStartOAuthConnect = async () => {
    setConnecting(true);
    try {
      const scopes =
        preset === "read"
          ? READ_ONLY_PRESET
          : preset === "cli"
            ? FULL_ACCESS_CLI_PRESET
            : allKnownScopes.length > 0
              ? allKnownScopes
              : undefined;
      const res = await authFetch("/v1/oauth/local-client/start", {
        method: "POST",
        body: JSON.stringify({
          clientName: clientName.trim() || "MyShell Local MCP Client",
          ...(scopes ? { scopes } : {}),
        }),
      });
      const data = (await res.json()) as { authorizeUrl?: string; error?: string };
      if (!res.ok || !data.authorizeUrl) {
        toast.error(data.error ?? (ar ? "تعذر بدء مسار OAuth 2.1" : "Failed to start OAuth 2.1 flow"));
        return;
      }
      window.location.assign(data.authorizeUrl);
    } catch {
      toast.error(ar ? "تعذر الاتصال بخادم OAuth" : "Unable to reach OAuth server");
    } finally {
      setConnecting(false);
    }
  };

  const handleUpdateClientTrust = async (rawValue: string) => {
    if (!session?.accessToken) return;
    const nextTrust: TrustLevel | null =
      rawValue === "default" ? null : (Number(rawValue) as TrustLevel);
    setSavingClientTrust(true);
    try {
      const res = await authFetch("/v1/oauth/local-client/trust", {
        method: "PATCH",
        body: JSON.stringify({
          ...(session.tokenId ? { tokenId: session.tokenId } : {}),
          accessToken: session.accessToken,
          trustLevel: nextTrust,
        }),
      });
      const data = (await res.json()) as { trustLevel?: TrustLevel | null; error?: string };
      if (!res.ok) {
        toast.error(data.error ?? (ar ? "تعذر تحديث مستوى الثقة" : "Failed to update trust level"));
        return;
      }
      updateSessionTrustLevel(data.trustLevel ?? nextTrust);
      toast.success(
        nextTrust === null
          ? ar
            ? "تم إعادة مستوى ثقة العميل إلى الافتراضي (الجهاز/مساحة العمل)."
            : "Client trust reverted to device/workspace default."
          : ar
            ? `تم تحديث مستوى ثقة عميل MCP إلى L${nextTrust}.`
            : `MCP client trust updated to L${nextTrust}.`,
      );
    } catch {
      toast.error(ar ? "تعذر الاتصال بالخادم" : "Unable to reach server");
    } finally {
      setSavingClientTrust(false);
    }
  };

  const selectToolForRunner = (toolName: string) => {
    setActiveToolName(toolName);
    const defaults = buildDefaultArgs(toolName, selectedDevice, devices);
    setArgsJsonText(JSON.stringify(defaults, null, 2));
  };

  const executeMcpTool = async (toolToRun: string, argsObj: Record<string, unknown>) => {
    if (!session?.accessToken) {
      toast.error(ar ? "اتصل عبر OAuth 2.1 أولاً" : "Connect via OAuth 2.1 first");
      return;
    }
    setExecuting(true);
    try {
      const res = await postMcpRpc(session.accessToken, "tools/call", {
        name: toolToRun,
        arguments: argsObj,
      });
      const envelope = res.parsed as {
        result?: {
          isError?: boolean;
          content?: Array<{ type?: string; text?: string }>;
          structuredContent?: Record<string, unknown>;
        };
        error?: { code?: number; message?: string };
      } | null;

      const textItem = envelope?.result?.content?.find((c) => typeof c.text === "string")?.text ?? "";
      let parsedPayload: Record<string, unknown> | null = envelope?.result?.structuredContent ?? null;
      if (!parsedPayload && textItem) {
        try {
          const maybe = JSON.parse(textItem) as unknown;
          if (maybe && typeof maybe === "object" && !Array.isArray(maybe)) {
            parsedPayload = maybe as Record<string, unknown>;
          }
        } catch {
          parsedPayload = null;
        }
      }
      const isError = Boolean(
        !res.ok || envelope?.error || envelope?.result?.isError || parsedPayload?.allowed === false,
      );

      setExecResult({
        toolName: toolToRun,
        httpStatus: res.status,
        latencyMs: res.latencyMs,
        rateLimitRemaining: res.rateLimitRemaining,
        rateLimitLimit: res.rateLimitLimit,
        isError,
        parsedPayload,
        rawText: textItem || envelope?.error?.message || res.rawBody,
        rawEnvelope: JSON.stringify(res.parsed ?? res.rawBody, null, 2),
      });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Execution failed");
    } finally {
      setExecuting(false);
    }
  };

  const handleRunFromEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    let parsedArgs: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(argsJsonText || "{}") as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        toast.error(ar ? "المعاملات يجب أن تكون كائن JSON" : "Arguments must be a JSON object");
        return;
      }
      parsedArgs = parsed as Record<string, unknown>;
    } catch {
      toast.error(ar ? "صيغة JSON غير صالحة" : "Invalid JSON arguments");
      return;
    }
    await executeMcpTool(activeToolName.trim(), parsedArgs);
  };

  const handleRunQuickCommand = async (
    toolName: "command_exec" | "myshell.device_exec" | "myshell.terminal_run",
  ) => {
    if (!selectedDevice?.id) {
      toast.error(ar ? "اختر جهازاً أولاً" : "Select a target device first");
      return;
    }
    if (!quickCommand.trim()) {
      toast.error(ar ? "أدخل الأمر أولاً" : "Enter a command first");
      return;
    }
    const cwd = quickCwd.trim();
    const args: Record<string, unknown> = {
      deviceId: selectedDevice.id,
      command: quickCommand.trim(),
      ...(cwd ? { cwd } : {}),
    };
    setActiveToolName(toolName);
    setArgsJsonText(JSON.stringify(args, null, 2));
    await executeMcpTool(toolName, args);
  };

  const filteredTools = React.useMemo(() => {
    const q = toolSearch.trim().toLowerCase();
    return loadedTools.filter((tool) => {
      if (annotationFilter === "readonly" && tool.annotations?.readOnlyHint !== true) return false;
      if (annotationFilter === "write" && tool.annotations?.readOnlyHint === true) return false;
      if (annotationFilter === "destructive" && tool.annotations?.destructiveHint !== true) return false;
      if (!q) return true;
      return (
        tool.name.toLowerCase().includes(q) ||
        (tool.description ?? "").toLowerCase().includes(q) ||
        (tool.annotations?.title ?? "").toLowerCase().includes(q)
      );
    });
  }, [loadedTools, toolSearch, annotationFilter]);

  const annotationCounts = React.useMemo(() => {
    let readOnly = 0;
    let destructive = 0;
    let write = 0;
    for (const tool of loadedTools) {
      if (tool.annotations?.readOnlyHint === true) readOnly += 1;
      else write += 1;
      if (tool.annotations?.destructiveHint === true) destructive += 1;
    }
    return { readOnly, write, destructive };
  }, [loadedTools]);

  const approvalIdFromResult =
    typeof execResult?.parsedPayload?.approvalId === "string"
      ? execResult.parsedPayload.approvalId
      : null;

  return (
    <div className="space-y-4">
      {/* OAuth 2.1 PKCE Connection Header */}
      <div className="rounded-xl border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <Plug className="size-4 text-primary shrink-0" />
              <h3 className="text-sm font-semibold">
                {ar
                  ? "عميل OAuth 2.1 المحلي المرتبط مباشرة بـ /mcp"
                  : "Local OAuth 2.1 PKCE MCP Client"}
              </h3>
            </div>
            <p className="text-xs text-muted-foreground">
              {ar
                ? "يسجّل هذا العميل عبر /oauth/register ويمر بتدفق PKCE S256 الكامل ويعرض قائمة الأدوات الحية المحملة من /mcp وينفّذ الأوامر والأدوات الأساسية."
                : "Registers dynamically, completes a real S256 PKCE authorization code flow, loads live tools/list from /mcp, and executes primary commands and suite tools."}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              const next = !showDiscovery;
              setShowDiscovery(next);
              if (next && !discoveryMeta) void loadDiscoveryMetadata();
            }}
            className="text-xs"
          >
            {showDiscovery ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            <span>{ar ? "بيانات اكتشاف OAuth" : "OAuth Discovery"}</span>
          </Button>
        </div>

        {showDiscovery && (
          <div className="rounded-lg border bg-muted/30 p-3 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono text-muted-foreground">
              <span>/.well-known/oauth-authorization-server · /.well-known/oauth-protected-resource/mcp</span>
              <button
                type="button"
                onClick={() => void loadDiscoveryMetadata()}
                className="underline hover:text-foreground"
              >
                {ar ? "تحديث" : "Reload"}
              </button>
            </div>
            <pre dir="ltr" className="max-h-48 overflow-auto font-mono text-[11px] leading-relaxed text-foreground">
              {discoveryMeta ? JSON.stringify(discoveryMeta, null, 2) : "Loading discovery metadata..."}
            </pre>
          </div>
        )}

        {!session ? (
          <div className="grid gap-3 border-t pt-3 md:grid-cols-12 md:items-end">
            <div className="space-y-1 md:col-span-4">
              <label className="text-[11px] font-medium text-muted-foreground">
                {ar ? "اسم العميل" : "Client Name"}
              </label>
              <input
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                className="h-9 w-full rounded-md border bg-background px-3 text-xs"
                placeholder="MyShell Local MCP Client"
              />
            </div>
            <div className="space-y-1 md:col-span-5">
              <label className="text-[11px] font-medium text-muted-foreground">
                {ar ? "نطاق الصلاحيات المطلوبة" : "Requested OAuth Scope Preset"}
              </label>
              <select
                value={preset}
                onChange={(e) => setPreset(e.target.value as "full" | "cli" | "read")}
                className="h-9 w-full rounded-md border bg-background px-2.5 text-xs"
              >
                <option value="full">
                  {ar
                    ? `الحزمة الكاملة (${totalServerTools} أداة · ${allKnownScopes.length || 25} صلاحية)`
                    : `Full Suite (${totalServerTools} tools · ${allKnownScopes.length || 25} scopes)`}
                </option>
                <option value="cli">
                  {ar ? "سطر الأوامر الكامل والملفات (20 صلاحية)" : "Full-Access CLI & Files (20 scopes)"}
                </option>
                <option value="read">
                  {ar ? "قراءة فقط (14 صلاحية)" : "Read-Only Inspector (14 scopes)"}
                </option>
              </select>
            </div>
            <div className="md:col-span-3">
              <Button
                type="button"
                onClick={() => void handleStartOAuthConnect()}
                disabled={connecting}
                className="h-9 w-full text-xs"
              >
                {connecting ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />}
                <span>{ar ? "اتصال عبر OAuth 2.1 (PKCE)" : "Connect via OAuth 2.1 (PKCE)"}</span>
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
                <ShieldCheck className="size-3.5 shrink-0" />
                <span>{ar ? "متصل بـ OAuth 2.1" : "OAuth 2.1 Connected"}</span>
              </span>
              <span className="text-muted-foreground">·</span>
              <span className="font-medium">{session.clientName}</span>
              <span className="text-muted-foreground">·</span>
              <span className="font-mono tabular-nums text-muted-foreground">
                {session.grantedScopes.length}/{allKnownScopes.length || 25} {ar ? "صلاحية" : "scopes"}
              </span>
              <span className="text-muted-foreground">·</span>
              <span className="font-mono tabular-nums text-foreground">
                {loadedTools.length} {ar ? "أداة محمّلة" : "tools loaded"}
              </span>
              {serverInfo?.protocolVersion && (
                <>
                  <span className="text-muted-foreground">·</span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    MCP {serverInfo.protocolVersion}
                  </span>
                </>
              )}
              <span className="text-muted-foreground">·</span>
              <span className="text-[11px] text-muted-foreground">
                {ar ? "الرمز في الذاكرة فقط" : "In-memory token"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span>{ar ? "مستوى الثقة:" : "Trust:"}</span>
                <select
                  aria-label={ar ? "مستوى الثقة لعميل MCP" : "MCP client trust level"}
                  disabled={savingClientTrust}
                  value={session.trustLevel ? String(session.trustLevel) : "default"}
                  onChange={(e) => void handleUpdateClientTrust(e.target.value)}
                  className="h-8 rounded-md border bg-background px-2 text-xs text-foreground"
                >
                  <option value="default">{ar ? "افتراضي الجهاز/المساحة" : "Device/Workspace default"}</option>
                  <option value="1">L1 · Strict</option>
                  <option value="2">L2 · Standard</option>
                  <option value="3">L3 · Guided</option>
                  <option value="4">L4 · Trusted</option>
                  <option value="5">L5 · Autonomous</option>
                </select>
              </label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={loadingTools}
                onClick={() => void syncToolsFromServer()}
                className="h-8 text-xs"
              >
                <RefreshCw className={`size-3.5 ${loadingTools ? "animate-spin" : ""}`} />
                <span>{ar ? "تحديث tools/list" : "Reload tools/list"}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={connecting}
                onClick={() => void handleStartOAuthConnect()}
                className="h-8 text-xs"
              >
                <KeyRound className="size-3.5" />
                <span>{ar ? "إعادة تفويض" : "Re-authorize"}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  clearSession();
                  setExecResult(null);
                }}
                className="h-8 text-xs text-muted-foreground hover:text-destructive"
              >
                <Unplug className="size-3.5" />
                <span>{ar ? "قطع الاتصال" : "Disconnect"}</span>
              </Button>
            </div>
          </div>
        )}
      </div>

      {toolsError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive"
        >
          <ShieldAlert className="mt-0.5 size-4 shrink-0" />
          <span>{toolsError}</span>
        </div>
      )}

      {session && (
        <div className="grid gap-4 lg:grid-cols-12">
          {/* Left: Live Loaded tools/list catalog */}
          <div className="rounded-xl border bg-card p-4 space-y-3 lg:col-span-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold flex items-center gap-1.5">
                <Layers className="size-4 text-primary" />
                <span>{ar ? "قائمة أدوات MCP المحمّلة" : "Loaded MCP Tools"}</span>
              </h4>
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {loadedTools.length} {ar ? "إجمالي" : "total"} · {annotationCounts.readOnly}{" "}
                {ar ? "قراءة" : "read-only"} · {annotationCounts.write}{" "}
                {ar ? "تغيير" : "change"}
              </span>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1 min-w-0">
                <Search className="pointer-events-none absolute top-2.5 start-2.5 size-3.5 text-muted-foreground" />
                <input
                  value={toolSearch}
                  onChange={(e) => setToolSearch(e.target.value)}
                  placeholder={ar ? "ابحث في الأدوات المحمّلة..." : "Filter loaded tools..."}
                  className="h-8 w-full rounded-md border bg-background ps-8 pe-2.5 text-xs"
                />
              </div>
              <select
                value={annotationFilter}
                onChange={(e) =>
                  setAnnotationFilter(e.target.value as "all" | "readonly" | "write" | "destructive")
                }
                className="h-8 rounded-md border bg-background px-2 text-xs"
              >
                <option value="all">{ar ? "الكل" : "All annotations"}</option>
                <option value="readonly">{ar ? "قراءة فقط (readOnlyHint)" : "Read-only only"}</option>
                <option value="write">{ar ? "تغيير / تنفيذ" : "Write / Exec"}</option>
                <option value="destructive">{ar ? "حساس / مدمّر" : "Destructive hint"}</option>
              </select>
            </div>

            <div className="max-h-[34rem] divide-y overflow-y-auto rounded-lg border bg-background">
              {loadingTools ? (
                <div className="flex items-center gap-2 p-4 text-xs text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  <span>{ar ? "جارٍ تحميل الأدوات من /mcp..." : "Loading tools/list from /mcp..."}</span>
                </div>
              ) : filteredTools.length === 0 ? (
                <div className="p-4 text-xs text-muted-foreground">
                  {ar ? "لا توجد أدوات مطابقة." : "No matching loaded tools."}
                </div>
              ) : (
                filteredTools.map((tool) => {
                  const selected = activeToolName === tool.name;
                  const readOnly = tool.annotations?.readOnlyHint === true;
                  const destructive = tool.annotations?.destructiveHint === true;
                  return (
                    <button
                      key={tool.name}
                      type="button"
                      onClick={() => selectToolForRunner(tool.name)}
                      className={`w-full px-3 py-2 text-start transition-colors ${
                        selected ? "bg-primary/10" : "hover:bg-muted/40"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <code dir="ltr" className="truncate font-mono text-xs font-medium text-foreground">
                          {tool.name}
                        </code>
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                            readOnly
                              ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-400"
                              : destructive
                                ? "border-amber-500/40 text-amber-700 dark:text-amber-400"
                                : "border-border text-muted-foreground"
                          }`}
                        >
                          {readOnly ? "read-only" : destructive ? "destructive" : "write"}
                        </span>
                      </div>
                      {tool.description && (
                        <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                          {tool.description}
                        </p>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Primary & Main Tools Executor */}
          <div className="rounded-xl border bg-card p-4 space-y-4 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold flex items-center gap-1.5">
                <Wrench className="size-4 text-primary" />
                <span>{ar ? "تنفيذ الأوامر والأدوات الرئيسية" : "Primary & Main Tools Runner"}</span>
              </h4>
              <div className="flex items-center gap-2">
                <Server className="size-3.5 text-muted-foreground" />
                <select
                  aria-label={ar ? "الجهاز المستهدف" : "Target device"}
                  value={selectedDeviceId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedDeviceId(nextId);
                    const nextDev = devices.find((d) => d.id === nextId);
                    setArgsJsonText(
                      JSON.stringify(buildDefaultArgs(activeToolName, nextDev, devices), null, 2),
                    );
                  }}
                  className="h-8 max-w-[230px] rounded-md border bg-background px-2 text-xs"
                >
                  {devices.length === 0 ? (
                    <option value="">{ar ? "لا توجد أجهزة مسجلة" : "No enrolled devices"}</option>
                  ) : (
                    devices.map((dev) => (
                      <option key={dev.id} value={dev.id}>
                        {dev.name} ({dev.liveTunnelConnected ? "tunnel live" : dev.status})
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            {/* Quick command bar */}
            <div className="rounded-lg border bg-muted/25 p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <Terminal className="size-3.5" />
                  <span>
                    {ar ? "تنفيذ أمر CLI مباشر على الجهاز عبر النفق" : "Quick CLI Command Execution"}
                  </span>
                </span>
                {selectedDevice && (
                  <span className="font-mono text-[10px]">
                    {selectedDevice.policy?.mode ?? "restricted"} ·                     trust {selectedDevice.trustLevel ?? 5} ·{" "}
                    {selectedDevice.liveTunnelConnected ? "live tunnel" : selectedDevice.status}
                  </span>
                )}
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  dir="ltr"
                  value={quickCommand}
                  onChange={(e) => setQuickCommand(e.target.value)}
                  placeholder="uptime | uname -a | node -v | git status"
                  className="h-9 flex-1 rounded-md border bg-background px-3 font-mono text-xs"
                />
                <input
                  dir="ltr"
                  value={quickCwd}
                  onChange={(e) => setQuickCwd(e.target.value)}
                  placeholder={ar ? "cwd اختياري (ضمن allowedPaths)" : "optional cwd"}
                  className="h-9 sm:w-40 rounded-md border bg-background px-2.5 font-mono text-xs"
                />
                <div className="flex gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    disabled={executing || !selectedDevice}
                    onClick={() => void handleRunQuickCommand("command_exec")}
                    className="h-9 text-xs"
                  >
                    <Play className="size-3.5" />
                    <span>command_exec</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={executing || !selectedDevice}
                    onClick={() => void handleRunQuickCommand("myshell.device_exec")}
                    className="h-9 text-xs"
                  >
                    <span>device_exec</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={executing || !selectedDevice}
                    onClick={() => void handleRunQuickCommand("myshell.terminal_run")}
                    className="h-9 text-xs"
                  >
                    <span>terminal_run</span>
                  </Button>
                </div>
              </div>
            </div>

            {/* Main & Primary Tool Quick Presets */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-muted-foreground">
                {ar ? "اختصارات الأدوات الأساسية والرئيسية:" : "Main & Primary Tool Templates:"}
              </div>
              <div className="flex flex-wrap gap-1.5" dir="ltr">
                {MAIN_QUICK_TOOLS.map((item) => (
                  <button
                    key={item.name}
                    type="button"
                    onClick={() => selectToolForRunner(item.name)}
                    className={`rounded-md border px-2 py-1 font-mono text-[11px] transition-colors ${
                      activeToolName === item.name
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-foreground hover:bg-muted/50"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Full Tool Call Form */}
            <form onSubmit={(e) => void handleRunFromEditor(e)} className="space-y-2.5 border-t pt-3">
              <div className="grid gap-2 sm:grid-cols-12">
                <div className="space-y-1 sm:col-span-8">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    {ar ? "اسم الأداة (/mcp tools/call)" : "Tool Name (tools/call)"}
                  </label>
                  <input
                    dir="ltr"
                    value={activeToolName}
                    onChange={(e) => setActiveToolName(e.target.value)}
                    className="h-9 w-full rounded-md border bg-background px-3 font-mono text-xs"
                  />
                </div>
                <div className="flex items-end sm:col-span-4">
                  <Button
                    type="submit"
                    disabled={executing || !activeToolName.trim()}
                    className="h-9 w-full text-xs"
                  >
                    {executing ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
                    <span>{ar ? "تشغيل الأداة" : "Execute Tool"}</span>
                  </Button>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>{ar ? "المعاملات (JSON)" : "Arguments (JSON)"}</span>
                  <button
                    type="button"
                    onClick={() => selectToolForRunner(activeToolName)}
                    className="inline-flex items-center gap-1 hover:text-foreground"
                  >
                    <FolderOpen className="size-3" />
                    <span>{ar ? "تعبئة القالب" : "Fill defaults"}</span>
                  </button>
                </div>
                <textarea
                  dir="ltr"
                  rows={5}
                  value={argsJsonText}
                  onChange={(e) => setArgsJsonText(e.target.value)}
                  className="w-full rounded-md border bg-background p-2.5 font-mono text-xs leading-relaxed"
                />
              </div>
            </form>

            {/* Execution Output */}
            {execResult && (
              <div className="space-y-2.5 border-t pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                    <span className={execResult.isError ? "font-semibold text-destructive" : "font-semibold text-emerald-600 dark:text-emerald-400"}>
                      HTTP {execResult.httpStatus}
                    </span>
                    <span className="text-muted-foreground">·</span>
                    <span>{execResult.toolName}</span>
                    <span className="text-muted-foreground">·</span>
                    <span className="inline-flex items-center gap-1 text-muted-foreground">
                      <Activity className="size-3" />
                      {execResult.latencyMs}ms
                    </span>
                    {execResult.rateLimitRemaining && (
                      <>
                        <span className="text-muted-foreground">·</span>
                        <span className="text-muted-foreground">
                          rate {execResult.rateLimitRemaining}
                          {execResult.rateLimitLimit ? `/${execResult.rateLimitLimit}` : ""}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {approvalIdFromResult && (
                  <div className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                    <span>
                      {ar
                        ? "يتطلب هذا التنفيذ موافقة المالك قبل السماح به."
                        : "Owner approval is required before executing this operation."}
                    </span>
                    <Button asChild size="sm" variant="outline" className="h-7 shrink-0 text-xs">
                      <Link href={`/audit?approval=${encodeURIComponent(approvalIdFromResult)}`}>
                        <span>{ar ? "مراجعة والموافقة" : "Review & Approve"}</span>
                        <ExternalLink className="size-3" />
                      </Link>
                    </Button>
                  </div>
                )}

                {execResult.parsedPayload &&
                  (typeof execResult.parsedPayload.stdout === "string" ||
                    typeof execResult.parsedPayload.stderr === "string" ||
                    typeof execResult.parsedPayload.exitCode === "number") && (
                    <div dir="ltr" className="rounded-lg border bg-muted/30 p-3 space-y-2 font-mono text-xs">
                      {typeof execResult.parsedPayload.exitCode === "number" && (
                        <div className="text-[11px] text-muted-foreground tabular-nums">
                          exitCode: {execResult.parsedPayload.exitCode}
                        </div>
                      )}
                      {typeof execResult.parsedPayload.stdout === "string" && execResult.parsedPayload.stdout && (
                        <pre className="max-h-48 overflow-auto whitespace-pre-wrap text-foreground">
                          {execResult.parsedPayload.stdout}
                        </pre>
                      )}
                      {typeof execResult.parsedPayload.stderr === "string" && execResult.parsedPayload.stderr && (
                        <pre className="max-h-36 overflow-auto whitespace-pre-wrap text-destructive">
                          {execResult.parsedPayload.stderr}
                        </pre>
                      )}
                    </div>
                  )}

                <pre
                  dir="ltr"
                  className="max-h-64 overflow-auto rounded-lg border bg-background p-3 font-mono text-[11px] leading-relaxed text-foreground"
                >
                  {execResult.parsedPayload
                    ? JSON.stringify(execResult.parsedPayload, null, 2)
                    : execResult.rawEnvelope}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
