"use client";

import * as React from "react";

export const STORAGE_KEYS = {
  locale: "myshell-locale",
  theme: "theme",
  devicesDensity: "myshell_devices_table_density",
  mcpDensity: "myshell:mcp-table-density",
  onboardingDismissed: "myshell_onboarding_dismissed",
  autoSync: "myshell:auto-sync",
  mcpHubFilters: "myshell:mcp-hub-filters",
} as const;

export type MyShellStorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

const SENSITIVE_KEY_RE = /(token|secret|password|passwd|session|cookie|auth|credential|vault|apikey|api_key|private)/i;
export const STORAGE_CHANGE_EVENT = "myshell:storage-change";

export interface StorageEntrySummary {
  key: string;
  labelEn: string;
  labelAr: string;
  value: string | null;
  bytes: number;
}

const PREFERENCE_DEFINITIONS: Array<{
  key: MyShellStorageKey;
  labelEn: string;
  labelAr: string;
}> = [
  { key: STORAGE_KEYS.locale, labelEn: "Language / Locale", labelAr: "اللغة والاتجاه" },
  { key: STORAGE_KEYS.theme, labelEn: "Color Theme", labelAr: "سمة المظهر" },
  { key: STORAGE_KEYS.autoSync, labelEn: "Live Overview Auto-Sync", labelAr: "المزامنة التلقائية للوحة" },
  { key: STORAGE_KEYS.devicesDensity, labelEn: "Devices Table Density", labelAr: "كثافة جدول الأجهزة" },
  { key: STORAGE_KEYS.mcpDensity, labelEn: "MCP Table Density", labelAr: "كثافة جدول MCP" },
  { key: STORAGE_KEYS.mcpHubFilters, labelEn: "MCP Hub Saved Filters", labelAr: "فلاتر مركز MCP المحفوظة" },
  { key: STORAGE_KEYS.onboardingDismissed, labelEn: "Onboarding Checklist Dismissed", labelAr: "إخفاء قائمة البدء" },
];

export function isSensitiveStorageKey(key: string): boolean {
  return SENSITIVE_KEY_RE.test(key);
}

function getSafeLocalStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function emitStorageChange(key: string, value: string | null): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(STORAGE_CHANGE_EVENT, { detail: { key, value } }));
  } catch {
    // Ignore CustomEvent failures in restricted runtimes.
  }
}

export function readStorageString(key: string): string | null {
  if (isSensitiveStorageKey(key)) return null;
  const storage = getSafeLocalStorage();
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorageString(key: string, value: string): boolean {
  if (isSensitiveStorageKey(key)) return false;
  const storage = getSafeLocalStorage();
  if (!storage) return false;
  try {
    storage.setItem(key, value);
    emitStorageChange(key, value);
    return true;
  } catch {
    return false;
  }
}

export function removeStorageKey(key: string): boolean {
  if (isSensitiveStorageKey(key)) return false;
  const storage = getSafeLocalStorage();
  if (!storage) return false;
  try {
    storage.removeItem(key);
    emitStorageChange(key, null);
    return true;
  } catch {
    return false;
  }
}

export function readStorageJson<T>(
  key: string,
  fallback: T,
  validate?: (raw: unknown) => raw is T,
): T {
  const raw = readStorageString(key);
  if (raw === null) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (validate && !validate(parsed)) return fallback;
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function writeStorageJson<T>(key: string, value: T): boolean {
  try {
    return writeStorageString(key, JSON.stringify(value));
  } catch {
    return false;
  }
}

export function listMyShellStorageEntries(): StorageEntrySummary[] {
  const storage = getSafeLocalStorage();
  return PREFERENCE_DEFINITIONS.map((def) => {
    let value: string | null = null;
    if (storage) {
      try {
        value = storage.getItem(def.key);
      } catch {
        value = null;
      }
    }
    const bytes = value === null ? 0 : new Blob([def.key, value]).size;
    return {
      key: def.key,
      labelEn: def.labelEn,
      labelAr: def.labelAr,
      value,
      bytes,
    };
  });
}

export function clearMyShellPreferences(options?: { preserveLocaleAndTheme?: boolean }): number {
  const storage = getSafeLocalStorage();
  if (!storage) return 0;
  let cleared = 0;
  for (const def of PREFERENCE_DEFINITIONS) {
    if (
      options?.preserveLocaleAndTheme &&
      (def.key === STORAGE_KEYS.locale || def.key === STORAGE_KEYS.theme)
    ) {
      continue;
    }
    try {
      if (storage.getItem(def.key) !== null) {
        storage.removeItem(def.key);
        emitStorageChange(def.key, null);
        cleared += 1;
      }
    } catch {
      // Ignore storage access errors.
    }
  }
  return cleared;
}

export function useLocalStorageState<T>(
  key: string,
  defaultValue: T,
  options?: {
    serialize?: (val: T) => string;
    deserialize?: (raw: string) => T | undefined;
  },
): [T, (next: T | ((prev: T) => T)) => void] {
  const defaultValueRef = React.useRef(defaultValue);
  defaultValueRef.current = defaultValue;
  const optionsRef = React.useRef(options);
  optionsRef.current = options;

  const [value, setValue] = React.useState<T>(defaultValue);

  React.useEffect(() => {
    const deserialize = (raw: string): T | undefined => {
      const custom = optionsRef.current?.deserialize;
      if (custom) return custom(raw);
      try {
        return JSON.parse(raw) as T;
      } catch {
        return undefined;
      }
    };

    const raw = readStorageString(key);
    if (raw !== null) {
      const parsed = deserialize(raw);
      if (parsed !== undefined) setValue(parsed);
    }

    const onNativeStorage = (event: StorageEvent) => {
      if (event.key !== key) return;
      if (event.newValue === null) {
        setValue(defaultValueRef.current);
        return;
      }
      const parsed = deserialize(event.newValue);
      if (parsed !== undefined) setValue(parsed);
    };
    const onCustomStorage = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string; value?: string | null }>).detail;
      if (!detail || detail.key !== key) return;
      if (detail.value === null || detail.value === undefined) {
        setValue(defaultValueRef.current);
        return;
      }
      const parsed = deserialize(detail.value);
      if (parsed !== undefined) setValue(parsed);
    };
    window.addEventListener("storage", onNativeStorage);
    window.addEventListener(STORAGE_CHANGE_EVENT, onCustomStorage);
    return () => {
      window.removeEventListener("storage", onNativeStorage);
      window.removeEventListener(STORAGE_CHANGE_EVENT, onCustomStorage);
    };
  }, [key]);

  const updateValue = React.useCallback(
    (next: T | ((prev: T) => T)) => {
      setValue((prev) => {
        const resolved = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
        const serialize = optionsRef.current?.serialize;
        writeStorageString(key, serialize ? serialize(resolved) : JSON.stringify(resolved));
        return resolved;
      });
    },
    [key],
  );

  return [value, updateValue];
}
