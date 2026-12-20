import type { OperationRisk, Platform } from "@myshell/contracts";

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

