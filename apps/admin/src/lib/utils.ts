import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** idx;
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function formatUptime(seconds: number, ar: boolean): string {
  if (!Number.isFinite(seconds) || seconds < 0) return ar ? "0 ث" : "0s";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (days > 0) return ar ? `${days} ي ${hours} س` : `${days}d ${hours}h`;
  if (hours > 0) return ar ? `${hours} س ${minutes} د` : `${hours}h ${minutes}m`;
  if (minutes > 0) return ar ? `${minutes} د ${secs} ث` : `${minutes}m ${secs}s`;
  return ar ? `${secs} ث` : `${secs}s`;
}

export function formatDateTime(value: string | null | undefined, ar: boolean): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  try {
    return new Intl.DateTimeFormat(ar ? "ar-EG" : "en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(parsed);
  } catch {
    return parsed.toISOString().slice(0, 16).replace("T", " ");
  }
}

export function formatRelativeTime(value: string | null | undefined, ar: boolean): string {
  if (!value) return "—";
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return "—";
  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < 10) return ar ? "الآن" : "just now";
  if (diffSec < 60) return ar ? `منذ ${diffSec} ث` : `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return ar ? `منذ ${diffMin} د` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return ar ? `منذ ${diffHr} س` : `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return ar ? `منذ ${diffDay} ي` : `${diffDay}d ago`;
}
