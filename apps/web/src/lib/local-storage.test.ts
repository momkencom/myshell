import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  STORAGE_KEYS,
  clearMyShellPreferences,
  isSensitiveStorageKey,
  listMyShellStorageEntries,
  readStorageJson,
  readStorageString,
  removeStorageKey,
  writeStorageJson,
  writeStorageString,
} from "./local-storage.js";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe("local-storage helper", () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  beforeEach(() => {
    const storage = createMemoryStorage();
    (globalThis as { window?: unknown }).window = {
      localStorage: storage,
      dispatchEvent: vi.fn(),
      CustomEvent: class CustomEventPolyfill {
        type: string;
        detail: unknown;
        constructor(type: string, init?: { detail?: unknown }) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
    };
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it("blocks sensitive keys from ever being read or persisted in localStorage", () => {
    for (const bad of ["auth_token", "myshell_session", "vaultSecret", "userPassword", "apiKey"]) {
      expect(isSensitiveStorageKey(bad)).toBe(true);
      expect(writeStorageString(bad, "should-never-write")).toBe(false);
      expect(readStorageString(bad)).toBeNull();
      expect(removeStorageKey(bad)).toBe(false);
    }
  });

  it("reads, writes, and clears non-sensitive UI preferences safely", () => {
    expect(writeStorageString(STORAGE_KEYS.locale, "en")).toBe(true);
    expect(readStorageString(STORAGE_KEYS.locale)).toBe("en");

    expect(
      writeStorageJson(STORAGE_KEYS.mcpHubFilters, {
        kind: "mcp",
        transport: "streamable-http",
        status: "ready",
      }),
    ).toBe(true);

    const parsed = readStorageJson(
      STORAGE_KEYS.mcpHubFilters,
      { kind: "all", transport: "all", status: "all" },
      (raw): raw is { kind: string; transport: string; status: string } =>
        Boolean(raw && typeof raw === "object" && "kind" in raw),
    );
    expect(parsed).toEqual({ kind: "mcp", transport: "streamable-http", status: "ready" });

    const entries = listMyShellStorageEntries();
    expect(entries.find((e) => e.key === STORAGE_KEYS.locale)?.value).toBe("en");

    const clearedPartial = clearMyShellPreferences({ preserveLocaleAndTheme: true });
    expect(clearedPartial).toBe(1);
    expect(readStorageString(STORAGE_KEYS.locale)).toBe("en");
    expect(readStorageString(STORAGE_KEYS.mcpHubFilters)).toBeNull();

    const clearedRest = clearMyShellPreferences();
    expect(clearedRest).toBe(1);
    expect(readStorageString(STORAGE_KEYS.locale)).toBeNull();
  });

  it("returns fallbacks cleanly during SSR or when storage throws QuotaExceededError", () => {
    delete (globalThis as { window?: unknown }).window;
    expect(readStorageString(STORAGE_KEYS.locale)).toBeNull();
    expect(writeStorageString(STORAGE_KEYS.locale, "ar")).toBe(false);

    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem() {
          throw new Error("SecurityError");
        },
        setItem() {
          throw new Error("QuotaExceededError");
        },
        removeItem() {
          throw new Error("SecurityError");
        },
      },
    };
    expect(readStorageString(STORAGE_KEYS.locale)).toBeNull();
    expect(writeStorageString(STORAGE_KEYS.locale, "ar")).toBe(false);
    expect(readStorageJson(STORAGE_KEYS.mcpHubFilters, { ok: true })).toEqual({ ok: true });
  });
});
