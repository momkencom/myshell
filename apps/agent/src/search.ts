import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DevicePolicyConfig } from "@myshell/contracts";
import { redactSensitiveOutput } from "@myshell/security";
import {
  isWithinRealRoot,
  resolveConfinedPath,
  type AgentOpResult,
} from "./files-and-commands.js";

const MAX_FILE_SCAN_BYTES = 512 * 1024;
const MAX_ACTIVE_SEARCHES = 20;
const FINISHED_SEARCH_TTL_MS = 30 * 60_000;
const DEFAULT_MAX_RESULTS = 1_000;
const HARD_MAX_RESULTS = 5_000;

export type SearchMatchItem = {
  path: string;
  matchType: "filename" | "content";
  line?: number;
  preview?: string;
};

interface SearchSession {
  searchId: string;
  root: string;
  pattern: string;
  searchType: "files" | "content" | "both";
  filePattern?: string;
  ignoreCase: boolean;
  literalSearch: boolean;
  maxResults: number;
  status: "running" | "completed" | "stopped" | "error";
  error?: string;
  results: SearchMatchItem[];
  readCursor: number;
  startedAt: number;
  endedAt?: number;
  cancelled: boolean;
  queue: Array<{ dir: string; depth: number }>;
  visitedRealDirs: Set<string>;
  allowedRoots: string[];
  redactedCount: number;
  timer?: NodeJS.Timeout | undefined;
}

const searchSessions = new Map<string, SearchSession>();

function pruneSearches(): void {
  const now = Date.now();
  for (const [id, s] of searchSessions.entries()) {
    if (s.status !== "running" && now - (s.endedAt ?? s.startedAt) > FINISHED_SEARCH_TTL_MS) {
      searchSessions.delete(id);
    }
  }
  if (searchSessions.size > MAX_ACTIVE_SEARCHES) {
    const oldest = [...searchSessions.values()]
      .filter((s) => s.status !== "running")
      .sort((a, b) => a.startedAt - b.startedAt);
    for (const s of oldest) {
      searchSessions.delete(s.searchId);
      if (searchSessions.size <= MAX_ACTIVE_SEARCHES) break;
    }
  }
}

function globToRegExp(glob: string, ignoreCase: boolean): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`, ignoreCase ? "i" : "");
}

function matchesFileFilter(fileName: string, filterRegex: RegExp | null): boolean {
  if (!filterRegex) return true;
  return filterRegex.test(fileName);
}

function createTextMatcher(
  pattern: string,
  ignoreCase: boolean,
  literalSearch: boolean,
): (text: string) => boolean {
  if (!literalSearch) {
    try {
      const rx = new RegExp(pattern, ignoreCase ? "i" : "");
      return (text: string) => rx.test(text);
    } catch {
      // Fallback to literal matching on invalid regex syntax
    }
  }
  const needle = ignoreCase ? pattern.toLowerCase() : pattern;
  return (text: string) => (ignoreCase ? text.toLowerCase() : text).includes(needle);
}

function stepSearchBatch(session: SearchSession, maxDirsPerTick = 20): void {
  if (session.cancelled || session.status !== "running") return;
  const matcher = createTextMatcher(session.pattern, session.ignoreCase, session.literalSearch);
  const fileFilterRegex = session.filePattern
    ? globToRegExp(session.filePattern, session.ignoreCase)
    : null;

  let processedDirs = 0;
  while (
    processedDirs < maxDirsPerTick &&
    session.queue.length > 0 &&
    session.results.length < session.maxResults &&
    !session.cancelled
  ) {
    processedDirs += 1;
    const item = session.queue.shift()!;
    if (item.depth > 10) continue;

    let realDir: string;
    try {
      realDir = fs.realpathSync(item.dir);
    } catch {
      continue;
    }
    if (
      session.visitedRealDirs.has(realDir) ||
      !session.allowedRoots.some((root) => isWithinRealRoot(realDir, root))
    ) {
      continue;
    }
    session.visitedRealDirs.add(realDir);

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(realDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (session.cancelled || session.results.length >= session.maxResults) break;
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const full = path.join(realDir, entry.name);
      if (entry.isSymbolicLink()) {
        try {
          const linkReal = fs.realpathSync(full);
          if (!session.allowedRoots.some((root) => isWithinRealRoot(linkReal, root))) continue;
        } catch {
          continue;
        }
      }

      const fileFilterMatches = matchesFileFilter(entry.name, fileFilterRegex);
      if (
        (session.searchType === "files" || session.searchType === "both") &&
        fileFilterMatches &&
        matcher(entry.name)
      ) {
        session.results.push({ path: full, matchType: "filename" });
      }

      if (entry.isDirectory()) {
        session.queue.push({ dir: full, depth: item.depth + 1 });
      } else if (
        entry.isFile() &&
        fileFilterMatches &&
        (session.searchType === "content" || session.searchType === "both") &&
        session.results.length < session.maxResults
      ) {
        try {
          const stat = fs.statSync(full);
          if (stat.size <= MAX_FILE_SCAN_BYTES) {
            const raw = fs.readFileSync(full, "utf8");
            if (!raw.includes("\0")) {
              const lines = raw.split(/\r?\n/);
              for (let i = 0; i < lines.length; i += 1) {
                const lineText = lines[i]!;
                if (matcher(lineText)) {
                  const redacted = redactSensitiveOutput(lineText.slice(0, 220));
                  session.redactedCount += redacted.redactedCount;
                  session.results.push({
                    path: full,
                    matchType: "content",
                    line: i + 1,
                    preview: redacted.text,
                  });
                  break;
                }
              }
            }
          }
        } catch {
          // Skip unreadable files
        }
      }
    }
  }

  if (session.cancelled) {
    session.status = "stopped";
    session.endedAt = Date.now();
    return;
  }

  if (session.queue.length === 0 || session.results.length >= session.maxResults) {
    session.status = "completed";
    session.endedAt = Date.now();
    return;
  }

  session.timer = setTimeout(() => stepSearchBatch(session), 10);
  session.timer.unref();
}

export async function startBackgroundSearch(input: {
  policy: DevicePolicyConfig;
  path?: string;
  pattern: string;
  searchType?: "files" | "content" | "both";
  filePattern?: string;
  ignoreCase?: boolean;
  literalSearch?: boolean;
  maxResults?: number;
  initialWaitMs?: number;
}): Promise<AgentOpResult> {
  pruneSearches();
  const pattern = input.pattern.trim();
  if (!pattern) {
    return { allowed: false, reason: "pattern-required", redactedCount: 0, truncated: false };
  }

  const checked = resolveConfinedPath(input.policy, input.path);
  if (!checked.ok) {
    return { allowed: false, reason: checked.reason, redactedCount: 0, truncated: false };
  }

  const maxResults = Math.max(
    1,
    Math.min(HARD_MAX_RESULTS, Math.floor(input.maxResults ?? DEFAULT_MAX_RESULTS)),
  );
  const searchType =
    input.searchType === "files" || input.searchType === "content" || input.searchType === "both"
      ? input.searchType
      : "both";
  const ignoreCase = input.ignoreCase !== false;
  const literalSearch = input.literalSearch === true;

  const searchId = `srch_${crypto.randomUUID().slice(0, 12)}`;
  const session: SearchSession = {
    searchId,
    root: checked.resolved,
    pattern,
    searchType,
    ...(input.filePattern ? { filePattern: input.filePattern.trim() } : {}),
    ignoreCase,
    literalSearch,
    maxResults,
    status: "running",
    results: [],
    readCursor: 0,
    startedAt: Date.now(),
    cancelled: false,
    queue: [{ dir: checked.resolved, depth: 0 }],
    visitedRealDirs: new Set<string>(),
    allowedRoots: checked.roots,
    redactedCount: 0,
  };
  searchSessions.set(searchId, session);

  // Run first synchronous batch immediately so typical directories complete cleanly on the first call
  stepSearchBatch(session, 40);

  if (session.status === "running" && (input.initialWaitMs ?? 200) > 0) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, Math.min(2_000, input.initialWaitMs ?? 200));
      timer.unref();
    });
  }

  const initialLimit = 100;
  const initialResults = session.results.slice(0, initialLimit);
  session.readCursor = initialResults.length;

  return {
    allowed: true,
    reason: "permitted",
    output: JSON.stringify({
      searchId: session.searchId,
      root: session.root,
      status: session.status,
      searchType: session.searchType,
      totalResults: session.results.length,
      returnedCount: initialResults.length,
      hasMore: session.status === "running" || session.readCursor < session.results.length,
      results: initialResults,
    }),
    redactedCount: session.redactedCount,
    truncated: session.results.length >= session.maxResults,
  };
}

export async function getMoreSearchResults(input: {
  searchId: string;
  offset?: number;
  length?: number;
}): Promise<AgentOpResult> {
  const session = searchSessions.get(input.searchId.trim());
  if (!session) {
    return {
      allowed: false,
      reason: "search-session-not-found",
      redactedCount: 0,
      truncated: false,
    };
  }

  const startOffset =
    typeof input.offset === "number" && Number.isFinite(input.offset) && input.offset >= 0
      ? Math.floor(input.offset)
      : session.readCursor;
  const pageLength = Math.max(1, Math.min(500, Math.floor(input.length ?? 100)));
  const page = session.results.slice(startOffset, startOffset + pageLength);
  if (input.offset === undefined) {
    session.readCursor = Math.min(session.results.length, startOffset + page.length);
  }

  const nextOffset = startOffset + page.length;
  return {
    allowed: true,
    reason: "permitted",
    output: JSON.stringify({
      searchId: session.searchId,
      status: session.status,
      offset: startOffset,
      returnedCount: page.length,
      totalResults: session.results.length,
      hasMore: session.status === "running" || nextOffset < session.results.length,
      nextOffset,
      results: page,
    }),
    redactedCount: session.redactedCount,
    truncated: false,
  };
}

export async function stopBackgroundSearch(input: { searchId: string }): Promise<AgentOpResult> {
  const session = searchSessions.get(input.searchId.trim());
  if (!session) {
    return {
      allowed: false,
      reason: "search-session-not-found",
      redactedCount: 0,
      truncated: false,
    };
  }

  session.cancelled = true;
  if (session.timer) {
    clearTimeout(session.timer);
    session.timer = undefined;
  }
  if (session.status === "running") {
    session.status = "stopped";
    session.endedAt = Date.now();
  }

  return {
    allowed: true,
    reason: "permitted",
    output: JSON.stringify({
      searchId: session.searchId,
      stopped: true,
      status: session.status,
      totalResults: session.results.length,
    }),
    redactedCount: 0,
    truncated: false,
  };
}
