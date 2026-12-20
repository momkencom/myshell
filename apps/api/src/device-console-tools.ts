import type { OperationRisk, Platform } from "@myshell/contracts";

export interface ConsoleToolSpec {
  toolName: string;
  toolGroup: "browser" | "metrics";
  risk: OperationRisk;
  createJob: boolean;
}

export interface DevicePresetTemplate {
  id: string;
  category: "browser";
  toolName: string;
  titleEn: string;
  titleAr: string;
  descriptionEn: string;
  descriptionAr: string;
  url?: string;
}

const CONSOLE_TOOL_SPECS: Record<string, ConsoleToolSpec> = {
  "browser.navigate": { toolName: "browser.navigate", toolGroup: "browser", risk: "read", createJob: false },
  "browser.extract": { toolName: "browser.extract", toolGroup: "browser", risk: "read", createJob: false },
  "browser.screenshot": { toolName: "browser.screenshot", toolGroup: "browser", risk: "read", createJob: false },
  "browser.click": { toolName: "browser.click", toolGroup: "browser", risk: "write", createJob: true },
  "browser.type": { toolName: "browser.type", toolGroup: "browser", risk: "write", createJob: true },
  "metrics.snapshot": { toolName: "metrics.snapshot", toolGroup: "metrics", risk: "read", createJob: false },
};

export function resolveConsoleToolSpec(toolName: string): ConsoleToolSpec | null {
  return CONSOLE_TOOL_SPECS[toolName] ?? null;
}

export function getDevicePresets(_platform: Platform): DevicePresetTemplate[] {
  return [{
    id: "browser-health-check",
    category: "browser",
    toolName: "browser.navigate",
    titleEn: "Browser Target Check",
    titleAr: "فحص هدف المتصفح",
    descriptionEn: "Open https://example.com in the SSRF-guarded browser session.",
    descriptionAr: "فتح https://example.com داخل جلسة المتصفح المحمية من SSRF.",
    url: "https://example.com",
  }];
}
