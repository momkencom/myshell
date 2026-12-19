import type { DeviceRecord, OperationRisk, Platform } from "@myshell/contracts";

export interface ConsoleToolSpec {
  toolName: string;
  toolGroup:
    | "files"
    | "processes"
    | "terminal"
    | "browser"
    | "docker"
    | "nginx"
    | "systemctl"
    | "env"
    | "metrics"
    | "proxy";
  risk: OperationRisk;
  createJob: boolean;
}

export interface DevicePresetTemplate {
  id: string;
  category: "diagnostic" | "files" | "terminal" | "browser";
  toolName: string;
  titleEn: string;
  titleAr: string;
  descriptionEn: string;
  descriptionAr: string;
  command?: string;
  path?: string;
  url?: string;
}

const CONSOLE_TOOL_SPECS: Record<string, ConsoleToolSpec> = {
  "files.list": { toolName: "files.list", toolGroup: "files", risk: "read", createJob: false },
  "files.read": { toolName: "files.read", toolGroup: "files", risk: "read", createJob: false },
  "files.search": { toolName: "files.search", toolGroup: "files", risk: "read", createJob: false },
  "files.write_patch": { toolName: "files.write_patch", toolGroup: "files", risk: "write", createJob: true },
  "files.edit_block": { toolName: "files.edit_block", toolGroup: "files", risk: "write", createJob: true },
  "processes.list": { toolName: "processes.list", toolGroup: "processes", risk: "read", createJob: false },
  "processes.snapshot": { toolName: "processes.snapshot", toolGroup: "processes", risk: "read", createJob: true },
  "process.start": { toolName: "process.start", toolGroup: "processes", risk: "privileged", createJob: true },
  "process.output": { toolName: "process.output", toolGroup: "processes", risk: "read", createJob: false },
  "process.terminate": { toolName: "process.terminate", toolGroup: "processes", risk: "destructive", createJob: true },
  "terminal.exec": { toolName: "terminal.exec", toolGroup: "terminal", risk: "privileged", createJob: true },
  "browser.navigate": { toolName: "browser.navigate", toolGroup: "browser", risk: "read", createJob: false },
  "browser.extract": { toolName: "browser.extract", toolGroup: "browser", risk: "read", createJob: false },
  "browser.screenshot": { toolName: "browser.screenshot", toolGroup: "browser", risk: "read", createJob: false },
  "browser.click": { toolName: "browser.click", toolGroup: "browser", risk: "write", createJob: true },
  "browser.type": { toolName: "browser.type", toolGroup: "browser", risk: "write", createJob: true },
  "docker.ps": { toolName: "docker.ps", toolGroup: "docker", risk: "read", createJob: false },
  "docker.images": { toolName: "docker.images", toolGroup: "docker", risk: "read", createJob: false },
  "docker.logs": { toolName: "docker.logs", toolGroup: "docker", risk: "read", createJob: false },
  "docker.action": { toolName: "docker.action", toolGroup: "docker", risk: "write", createJob: true },
  "nginx.status": { toolName: "nginx.status", toolGroup: "nginx", risk: "read", createJob: false },
  "nginx.sites": { toolName: "nginx.sites", toolGroup: "nginx", risk: "read", createJob: false },
  "nginx.test": { toolName: "nginx.test", toolGroup: "nginx", risk: "read", createJob: false },
  "nginx.reload": { toolName: "nginx.reload", toolGroup: "nginx", risk: "write", createJob: true },
  "systemctl.list": { toolName: "systemctl.list", toolGroup: "systemctl", risk: "read", createJob: false },
  "systemctl.status": { toolName: "systemctl.status", toolGroup: "systemctl", risk: "read", createJob: false },
  "systemctl.action": { toolName: "systemctl.action", toolGroup: "systemctl", risk: "privileged", createJob: true },
  "env.sync_pull": { toolName: "env.sync_pull", toolGroup: "env", risk: "read", createJob: false },
  "env.sync_push": { toolName: "env.sync_push", toolGroup: "env", risk: "write", createJob: true },
  "metrics.snapshot": { toolName: "metrics.snapshot", toolGroup: "metrics", risk: "read", createJob: false },
  "proxy.http_request": { toolName: "proxy.http_request", toolGroup: "proxy", risk: "read", createJob: false },
};

export function resolveConsoleToolSpec(toolName: string): ConsoleToolSpec | null {
  return CONSOLE_TOOL_SPECS[toolName] ?? null;
}

export function getDevicePresets(platform: Platform): DevicePresetTemplate[] {
  const defaultPath =
    platform === "windows"
      ? "C:/Users/Public/myshell-ro"
      : platform === "darwin"
        ? "/Users/shared/myshell-ro"
        : "/var/log";

  const shared: DevicePresetTemplate[] = [
    {
      id: "diag-snapshot",
      category: "diagnostic",
      toolName: "processes.snapshot",
      titleEn: "Process & Host Snapshot",
      titleAr: "لقطة العمليات وموارد النظام",
      descriptionEn: "Capture running processes, uptime, and memory status.",
      descriptionAr: "فحص العمليات الجارية ومدة التشغيل واستهلاك الذاكرة.",
    },
    {
      id: "files-browse-root",
      category: "files",
      toolName: "files.list",
      titleEn: `Browse ${defaultPath}`,
      titleAr: `استعراض ${defaultPath}`,
      descriptionEn: "List files inside the default allowlisted directory.",
      descriptionAr: "عرض الملفات داخل المسار المسموح الافتراضي.",
      path: defaultPath,
    },
    {
      id: "browser-health-check",
      category: "browser",
      toolName: "browser.navigate",
      titleEn: "Browser Target Check",
      titleAr: "فحص هدف المتصفح",
      descriptionEn: "Open https://example.com in the SSRF-guarded Playwright session.",
      descriptionAr: "فتح https://example.com داخل جلسة Playwright المحمية من SSRF.",
      url: "https://example.com",
    },
  ];

  if (platform === "windows") {
    return [
      ...shared,
      {
        id: "win-systeminfo",
        category: "terminal",
        toolName: "terminal.exec",
        titleEn: "Host Identity (whoami)",
        titleAr: "هوية المستخدم (whoami)",
        descriptionEn: "Print active Windows security context.",
        descriptionAr: "طباعة سياق المستخدم النشط على ويندوز.",
        command: "whoami",
      },
      {
        id: "win-hostname",
        category: "terminal",
        toolName: "terminal.exec",
        titleEn: "Hostname Check",
        titleAr: "فحص اسم المضيف",
        descriptionEn: "Query system hostname via Windows CLI.",
        descriptionAr: "الاستعلام عن اسم المضيف عبر سطر أوامر ويندوز.",
        command: "hostname",
      },
    ];
  }

  return [
    ...shared,
    {
      id: "unix-uname",
      category: "terminal",
      toolName: "terminal.exec",
      titleEn: "Kernel & Arch (uname -a)",
      titleAr: "معلومات النواة (uname -a)",
      descriptionEn: "Inspect OS kernel version and architecture.",
      descriptionAr: "فحص إصدار نواة النظام والمعمارية.",
      command: "uname -a",
    },
    {
      id: "unix-disk",
      category: "terminal",
      toolName: "terminal.exec",
      titleEn: "Disk Space (df -h)",
      titleAr: "مساحة القرص (df -h)",
      descriptionEn: "Inspect mounted filesystem capacity.",
      descriptionAr: "فحص سعة أنظمة الملفات المتصلة.",
      command: "df -h",
    },
  ];
}

export function buildSandboxPreviewOutput(
  toolName: string,
  args: {
    command?: string;
    path?: string;
    target?: string;
    pattern?: string;
    query?: string;
    processId?: string;
    url?: string;
    selector?: string;
    sessionId?: string;
  },
  device: DeviceRecord,
): string {
  const root = device.policy.allowedPaths[0] ?? "/var/log";
  switch (toolName) {
    case "files.list":
      return [
        `[dir] config`,
        `[dir] diagnostics`,
        `[file] access.log`,
        `[file] service.log`,
        `[file] agent-policy.json`,
      ].join("\n");
    case "files.read":
      return [
        `# Sandbox preview for ${args.path ?? `${root}/access.log`} (${device.name})`,
        `${new Date().toISOString()} INFO myshell-agent tunnel=standby mode=${device.policy.mode}`,
        `${new Date().toISOString()} INFO policy allowlist=${device.policy.allowedPaths.join(",")}`,
        `AUTHORIZATION=Bearer secret_should_redact_preview_token`,
      ].join("\n");
    case "files.search": {
      const target = args.path ?? root;
      const needle = args.query || args.pattern || ".log";
      return `${target}/access.log:12 (matched "${needle}")\n${target}/service.log:28 (matched "${needle}")`;
    }
    case "processes.list":
    case "processes.snapshot":
      return [
        `=== Sandbox Host Snapshot: ${device.name} (${device.platform}) ===`,
        `Hostname: ${device.hostname} · Region: ${device.region} · Agent v${device.agentVersion}`,
        `Policy: mode=${device.policy.mode} · shell=${device.policy.shellEnabled ? "enabled" : "disabled"}`,
        `PID 104  myshell-agent      0.4% CPU   38MB RSS`,
        `PID 219  node-worker        1.1% CPU   64MB RSS`,
        `PID 308  nginx-master       0.2% CPU   24MB RSS`,
        `PID 412  dockerd            0.8% CPU  112MB RSS`,
        `(Connect live agent WebSocket tunnel for real host process metrics)`,
      ].join("\n");
    case "process.start":
      return JSON.stringify({
        processId: `proc_preview_${Date.now().toString(36)}`,
        pid: 4210,
        status: "running",
        command: args.command ?? "worker",
        mode: "sandbox-preview",
      });
    case "process.output":
      return JSON.stringify({
        processId: args.processId ?? "proc_preview",
        status: "running",
        exitCode: null,
        output: "Worker listening (sandbox preview — connect live agent for real stdout/stderr)",
      });
    case "docker.ps":
      return JSON.stringify({
        mode: "sandbox-preview",
        device: device.name,
        containers: [
          {
            id: "c91f8e2a4b10",
            name: "coolify-proxy",
            image: "traefik:v3.1",
            status: "Up 6 days (healthy)",
            ports: "0.0.0.0:80->80/tcp, 0.0.0.0:443->443/tcp",
            state: "running",
          },
          {
            id: "a48d2b1c903e",
            name: "myshell-postgres",
            image: "postgres:16-alpine",
            status: "Up 6 days (healthy)",
            ports: "127.0.0.1:5432->5432/tcp",
            state: "running",
          },
          {
            id: "f320a77e129c",
            name: "redis-cache",
            image: "redis:7-alpine",
            status: "Up 2 days",
            ports: "127.0.0.1:6379->6379/tcp",
            state: "running",
          },
        ],
      });
    case "docker.images":
      return JSON.stringify({
        mode: "sandbox-preview",
        images: [
          { repository: "traefik", tag: "v3.1", id: "sha256:8c12a9", size: "152MB" },
          { repository: "postgres", tag: "16-alpine", id: "sha256:41f0b2", size: "242MB" },
          { repository: "ghcr.io/coollabsio/coolify", tag: "4.0", id: "sha256:93e411", size: "488MB" },
        ],
      });
    case "docker.logs":
      return `[sandbox-preview:${device.name}] Container logs for ${args.target ?? args.command ?? "container"}:\n${new Date().toISOString()} INFO Ready to accept connections\n${new Date().toISOString()} INFO Healthcheck passed (200 OK)`;
    case "docker.action":
      return `[sandbox-preview:${device.name}] Docker action '${args.command ?? "restart"}' completed cleanly.`;
    case "nginx.status":
      return JSON.stringify({
        mode: "sandbox-preview",
        service: "nginx",
        activeState: "active (running)",
        version: "nginx/1.26.2",
        configTest: "syntax is ok / test is successful",
        workerProcesses: 4,
      });
    case "nginx.sites":
      return JSON.stringify({
        mode: "sandbox-preview",
        sites: [
          { name: "app.myshell.local.conf", serverName: "app.internal", upstream: "127.0.0.1:3000", tls: true, enabled: true },
          { name: "coolify.internal.conf", serverName: "coolify.internal", upstream: "127.0.0.1:8000", tls: true, enabled: true },
          { name: "staging-api.conf", serverName: "staging.internal", upstream: "127.0.0.1:4100", tls: false, enabled: false },
        ],
      });
    case "nginx.test":
      return "nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful";
    case "nginx.reload":
      return `[sandbox-preview:${device.name}] Reloaded nginx configuration cleanly.`;
    case "systemctl.list":
      return JSON.stringify({
        mode: "sandbox-preview",
        units: [
          { unit: "nginx.service", load: "loaded", active: "active", sub: "running", description: "A high performance web server and reverse proxy" },
          { unit: "docker.service", load: "loaded", active: "active", sub: "running", description: "Docker Application Container Engine" },
          { unit: "postgresql.service", load: "loaded", active: "active", sub: "running", description: "PostgreSQL RDBMS cluster" },
          { unit: "myshell-agent.service", load: "loaded", active: "active", sub: "running", description: "MyShell Outbound Tunnel Agent" },
          { unit: "redis-server.service", load: "loaded", active: "active", sub: "running", description: "Advanced key-value store" },
        ],
      });
    case "systemctl.status":
      return `● ${args.command ?? "nginx.service"} - Active: active (running)\n   Main PID: 308 (nginx)\n   Memory: 24.0M\n   Sandbox preview — connect live agent for host journalctl.`;
    case "systemctl.action":
      return `[sandbox-preview:${device.name}] Executed systemctl ${args.command ?? "status"} cleanly.`;
    case "env.sync_pull":
      return JSON.stringify({ mode: "sandbox-preview", entries: [] });
    case "env.sync_push":
      return JSON.stringify({ mode: "sandbox-preview", written: 0 });
    case "proxy.http_request":
      return JSON.stringify({
        mode: "sandbox-preview",
        status: 200,
        url: args.url ?? "https://example.com",
        note: "Live local-network proxy execution uses the device agent WebSocket tunnel.",
      });
    case "terminal.exec":
      return `[sandbox-preview:${device.platform}] $ ${args.command ?? ""}\nCompleted cleanly on policy-verified host (${device.hostname}).`;
    case "browser.navigate":
      return JSON.stringify({
        sessionId: args.sessionId ?? "default",
        url: args.url ?? "https://example.com",
        status: 200,
        title: "Example Domain",
        mode: "sandbox-preview (connect live agent for real Playwright Chromium)",
      });
    case "browser.extract":
      return JSON.stringify({
        sessionId: args.sessionId ?? "default",
        url: args.url ?? "https://example.com",
        selector: args.selector ?? "body",
        text: "Sandbox DOM preview — connect the standalone agent bundle on your device for live Chromium extraction.",
      });
    case "browser.screenshot":
      return JSON.stringify({
        sessionId: args.sessionId ?? "default",
        url: args.url ?? "https://example.com",
        mode: "sandbox-preview",
        note: "Live PNG capture requires an active WebSocket agent tunnel with Playwright installed.",
      });
    default:
      return `[sandbox-preview:${device.platform}] Executed ${toolName}`;
  }
}
