import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";
import type { DevicePolicyConfig } from "@myshell/contracts";
import { redactSensitiveOutput } from "@myshell/security";

const MAX_BROWSER_SESSIONS = 3;
const SESSION_IDLE_MS = 10 * 60_000;
const MAX_EXTRACT_CHARS = 24_000;
const FALLBACK_SHELL_PATH = "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell";

interface BrowserSession {
  id: string;
  context: BrowserContext;
  page: Page;
  lastUsedAt: number;
}

let sharedBrowser: Browser | null = null;
const sessions = new Map<string, BrowserSession>();

function isPrivateOrBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (lower === "metadata.google.internal" || lower === "metadata") {
    return true;
  }

  // Always block link-local / cloud metadata addresses
  if (lower.startsWith("169.254.") || lower.startsWith("fe80:")) {
    return true;
  }

  const allowLocal = process.env["MYSHELL_ALLOW_LOCAL_BROWSER"] === "true";
  if (allowLocal) {
    return false;
  }

  if (lower === "localhost" || lower === "::1" || lower === "0.0.0.0" || lower.endsWith(".localhost")) {
    return true;
  }

  if (net.isIPv4(lower)) {
    const octets = lower.split(".").map((part) => Number(part));
    const [a = -1, b = -1] = octets;
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }

  if (net.isIPv6(lower)) {
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
  }

  return false;
}

export function validateBrowserUrl(rawUrl: string): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { ok: false, reason: "url-required" };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "invalid-url" };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "disallowed-url-scheme" };
  }

  if (isPrivateOrBlockedHost(parsed.hostname)) {
    return { ok: false, reason: "ssrf-blocked-host" };
  }

  return { ok: true, url: parsed.toString() };
}

async function resolveExecutablePath(): Promise<string | undefined> {
  const configured = process.env["PLAYWRIGHT_EXECUTABLE_PATH"];
  if (configured && configured.trim().length > 0) {
    return configured.trim();
  }
  try {
    await fs.access(FALLBACK_SHELL_PATH);
    return FALLBACK_SHELL_PATH;
  } catch {
    return undefined;
  }
}

async function getBrowser(): Promise<Browser> {
  if (sharedBrowser && sharedBrowser.isConnected()) {
    return sharedBrowser;
  }
  let chromium: (typeof import("playwright"))["chromium"];
  try {
    ({ chromium } = await import("playwright"));
  } catch {
    throw new Error("playwright-not-installed");
  }
  const launchArgs = ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"];
  try {
    sharedBrowser = await chromium.launch({ headless: true, args: launchArgs });
    return sharedBrowser;
  } catch {
    const fallbackPath = await resolveExecutablePath();
    if (!fallbackPath) {
      throw new Error("playwright-browser-binary-unavailable");
    }
    sharedBrowser = await chromium.launch({
      headless: true,
      executablePath: fallbackPath,
      args: launchArgs,
    });
    return sharedBrowser;
  }
}

async function pruneIdleSessions(): Promise<void> {
  const cutoff = Date.now() - SESSION_IDLE_MS;
  for (const [id, session] of sessions.entries()) {
    if (session.lastUsedAt < cutoff) {
      sessions.delete(id);
      await session.context.close().catch(() => {});
    }
  }
}

async function getOrCreateSession(rawSessionId?: string): Promise<BrowserSession> {
  await pruneIdleSessions();
  const sessionId = rawSessionId?.trim() || "default";
  const existing = sessions.get(sessionId);
  if (existing && !existing.page.isClosed()) {
    existing.lastUsedAt = Date.now();
    return existing;
  }

  if (sessions.size >= MAX_BROWSER_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (oldestKey) {
      const oldest = sessions.get(oldestKey);
      sessions.delete(oldestKey);
      await oldest?.context.close().catch(() => {});
    }
  }

  const browser = await getBrowser();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  const page = await context.newPage();

  // Enforce SSRF & scheme checks across redirects and subresources
  await page.route("**/*", async (route) => {
    const reqUrl = route.request().url();
    if (reqUrl === "about:blank") {
      await route.continue();
      return;
    }
    const check = validateBrowserUrl(reqUrl);
    if (!check.ok) {
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });

  const session: BrowserSession = {
    id: sessionId,
    context,
    page,
    lastUsedAt: Date.now(),
  };
  sessions.set(sessionId, session);
  return session;
}

function resolveOptionalSavePath(
  candidate: string,
  allowedRoots: string[],
): { ok: true; resolved: string } | { ok: false; reason: string } {
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length > 512 || /[\x00-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, reason: "invalid-path" };
  }
  const resolvedCandidate = path.resolve(trimmed);
  for (const rawRoot of allowedRoots) {
    const cleanedRoot = rawRoot.trim();
    if (!cleanedRoot || /[\x00-\x1f\x7f]/.test(cleanedRoot)) continue;
    const lower = cleanedRoot.toLowerCase();
    const resolvedRoot =
      lower === "/" || lower === "*" || lower === "all" || lower === "root"
        ? path.parse(process.cwd()).root
        : path.resolve(cleanedRoot);
    const rootWithSep = resolvedRoot.endsWith(path.sep)
      ? resolvedRoot
      : `${resolvedRoot}${path.sep}`;
    if (resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(rootWithSep)) {
      return { ok: true, resolved: resolvedCandidate };
    }
  }
  return { ok: false, reason: "path-outside-allowlist" };
}

export interface BrowserOperationInput {
  toolName: string;
  url?: string;
  selector?: string;
  text?: string;
  path?: string;
  sessionId?: string;
  fullPage?: boolean;
  policy: DevicePolicyConfig;
}

export interface BrowserOperationResult {
  allowed: boolean;
  reason: string;
  output?: string;
  imageBase64?: string;
  imageMimeType?: string;
  redactedCount: number;
  truncated: boolean;
}

export async function executePlaywrightOperation(
  input: BrowserOperationInput,
): Promise<BrowserOperationResult> {
  try {
    switch (input.toolName) {
      case "browser.navigate": {
        if (!input.url) {
          return { allowed: false, reason: "url-required", redactedCount: 0, truncated: false };
        }
        const urlCheck = validateBrowserUrl(input.url);
        if (!urlCheck.ok) {
          return { allowed: false, reason: urlCheck.reason, redactedCount: 0, truncated: false };
        }
        const session = await getOrCreateSession(input.sessionId);
        const res = await session.page.goto(urlCheck.url, {
          waitUntil: "domcontentloaded",
          timeout: 15_000,
        });
        const title = await session.page.title();
        const finalUrl = session.page.url();
        const finalCheck = validateBrowserUrl(finalUrl);
        if (!finalCheck.ok) {
          await session.page.goto("about:blank");
          return { allowed: false, reason: finalCheck.reason, redactedCount: 0, truncated: false };
        }
        const redacted = redactSensitiveOutput(
          JSON.stringify({
            sessionId: session.id,
            url: finalUrl,
            title,
            status: res?.status() ?? null,
          }),
        );
        return {
          allowed: true,
          reason: "permitted",
          output: redacted.text,
          redactedCount: redacted.redactedCount,
          truncated: redacted.truncated,
        };
      }

      case "browser.extract": {
        const session = await getOrCreateSession(input.sessionId);
        if (input.url) {
          const urlCheck = validateBrowserUrl(input.url);
          if (!urlCheck.ok) {
            return { allowed: false, reason: urlCheck.reason, redactedCount: 0, truncated: false };
          }
          await session.page.goto(urlCheck.url, { waitUntil: "domcontentloaded", timeout: 15_000 });
        }
        const title = await session.page.title();
        const url = session.page.url();
        const rawText = input.selector
          ? await session.page.locator(input.selector).first().innerText({ timeout: 5_000 })
          : await session.page.evaluate(() => document.body?.innerText ?? "");
        const trimmedText = rawText.slice(0, MAX_EXTRACT_CHARS);
        const payload = JSON.stringify(
          {
            sessionId: session.id,
            url,
            title,
            text: trimmedText,
          },
          null,
          2,
        );
        const redacted = redactSensitiveOutput(payload);
        return {
          allowed: true,
          reason: "permitted",
          output: redacted.text,
          redactedCount: redacted.redactedCount,
          truncated: redacted.truncated || rawText.length > MAX_EXTRACT_CHARS,
        };
      }

      case "browser.screenshot": {
        const session = await getOrCreateSession(input.sessionId);
        if (input.url) {
          const urlCheck = validateBrowserUrl(input.url);
          if (!urlCheck.ok) {
            return { allowed: false, reason: urlCheck.reason, redactedCount: 0, truncated: false };
          }
          await session.page.goto(urlCheck.url, { waitUntil: "domcontentloaded", timeout: 15_000 });
        }
        const buffer = await session.page.screenshot({
          type: "png",
          fullPage: Boolean(input.fullPage),
          timeout: 10_000,
        });
        let savedPath: string | undefined;
        if (input.path) {
          const check = resolveOptionalSavePath(input.path, input.policy.allowedPaths);
          if (!check.ok) {
            return { allowed: false, reason: check.reason, redactedCount: 0, truncated: false };
          }
          await fs.mkdir(path.dirname(check.resolved), { recursive: true });
          await fs.writeFile(check.resolved, buffer);
          savedPath = check.resolved;
        }
        const summary = JSON.stringify({
          sessionId: session.id,
          url: session.page.url(),
          bytes: buffer.byteLength,
          savedPath: savedPath ?? null,
        });
        return {
          allowed: true,
          reason: "permitted",
          output: summary,
          imageBase64: buffer.toString("base64"),
          imageMimeType: "image/png",
          redactedCount: 0,
          truncated: false,
        };
      }

      case "browser.click": {
        if (!input.selector) {
          return { allowed: false, reason: "selector-required", redactedCount: 0, truncated: false };
        }
        const session = await getOrCreateSession(input.sessionId);
        await session.page.locator(input.selector).first().click({ timeout: 8_000 });
        const redacted = redactSensitiveOutput(
          JSON.stringify({
            sessionId: session.id,
            clicked: input.selector,
            url: session.page.url(),
            title: await session.page.title(),
          }),
        );
        return {
          allowed: true,
          reason: "permitted",
          output: redacted.text,
          redactedCount: redacted.redactedCount,
          truncated: redacted.truncated,
        };
      }

      case "browser.type": {
        if (!input.selector || input.text === undefined) {
          return { allowed: false, reason: "selector-and-text-required", redactedCount: 0, truncated: false };
        }
        const session = await getOrCreateSession(input.sessionId);
        await session.page.locator(input.selector).first().fill(input.text, { timeout: 8_000 });
        const redacted = redactSensitiveOutput(
          JSON.stringify({
            sessionId: session.id,
            typedInto: input.selector,
            chars: input.text.length,
            url: session.page.url(),
          }),
        );
        return {
          allowed: true,
          reason: "permitted",
          output: redacted.text,
          redactedCount: redacted.redactedCount,
          truncated: redacted.truncated,
        };
      }

      default:
        return { allowed: false, reason: "unknown-browser-tool", redactedCount: 0, truncated: false };
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : "browser-execution-failed";
    return {
      allowed: false,
      reason: msg,
      redactedCount: 0,
      truncated: false,
    };
  }
}

export async function closeAllBrowserSessions(): Promise<void> {
  for (const [id, session] of sessions.entries()) {
    sessions.delete(id);
    await session.context.close().catch(() => {});
  }
  if (sharedBrowser) {
    await sharedBrowser.close().catch(() => {});
    sharedBrowser = null;
  }
}
