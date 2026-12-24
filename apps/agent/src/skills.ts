import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { AgentSkillDetail, AgentSkillSummary } from "@myshell/contracts";
import { redactSensitiveOutput } from "@myshell/security";

const MAX_SKILL_FILE_BYTES = 256 * 1024;
const MAX_FILES_PER_SKILL = 32;
const FETCH_TIMEOUT_MS = 10_000;
const SKILL_NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
const SKILL_METADATA_FILE = ".myshell-skill.json";

export interface AgentSkillOpResult {
  allowed: boolean;
  reason: string;
  output?: string;
  redactedCount: number;
  truncated: boolean;
}

interface StoredSkillMetadata {
  name: string;
  description?: string;
  sourceUrl?: string;
  installedAt?: string;
}

export function resolveSkillsRoot(overrideDir?: string): string {
  const custom = overrideDir?.trim() || process.env["MYSHELL_SKILLS_DIR"]?.trim();
  if (custom) return path.resolve(custom);
  return path.resolve(path.join(os.homedir(), ".agents", "skills"));
}

function ensureRealSkillsRoot(skillsRoot: string): string {
  try {
    return fs.realpathSync(skillsRoot);
  } catch {
    return skillsRoot;
  }
}

function isStrictlyInside(target: string, parentDir: string): boolean {
  const normParent = parentDir.endsWith(path.sep) ? parentDir : parentDir + path.sep;
  return target.startsWith(normParent);
}

export function validateSkillName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "." || trimmed === ".." || trimmed.includes("/") || trimmed.includes("\\")) {
    return null;
  }
  if (!SKILL_NAME_REGEX.test(trimmed)) return null;
  return trimmed;
}

export function validateSkillRelativeFile(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().replace(/\\/g, "/");
  if (!normalized || normalized.startsWith("/") || normalized.includes("\0")) return null;
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length === 0 || parts.length > 5) return null;
  for (const part of parts) {
    if (part === "." || part === ".." || part.startsWith(".")) return null;
    if (!/^[a-zA-Z0-9._-]+$/.test(part)) return null;
  }
  return parts.join("/");
}

function parseSkillFrontmatter(markdown: string): {
  frontmatter: Record<string, string>;
  body: string;
} {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { frontmatter: {}, body: markdown };
  }
  const frontmatter: Record<string, string> = {};
  const lines = match[1]!.split(/\r?\n/);
  for (const line of lines) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && val && val !== ">-" && val !== "|") {
      frontmatter[key] = val;
    }
  }
  return { frontmatter, body: match[2] ?? "" };
}

function extractFallbackDescription(markdown: string): string {
  const lines = markdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("---") && !line.startsWith("#"));
  return (lines[0] ?? "Agent skill instructions").slice(0, 220);
}

function ensureSkillFrontmatter(name: string, description: string | undefined, content: string): string {
  if (/^---\r?\n[\s\S]*?\r?\n---/.test(content.trimStart())) {
    return content;
  }
  const safeDesc = (description?.trim() || extractFallbackDescription(content)).replace(/\r?\n/g, " ");
  return `---\nname: ${name}\ndescription: ${safeDesc}\n---\n\n${content.trimStart()}`;
}

function collectSkillFiles(skillDir: string, realRoot: string): string[] {
  const collected: string[] = [];
  const walk = (dir: string, relPrefix: string, depth: number) => {
    if (depth > 3 || collected.length >= 100) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (collected.length >= 100) break;
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const fullPath = path.join(dir, entry.name);
      let realPath: string;
      try {
        realPath = fs.realpathSync(fullPath);
      } catch {
        continue;
      }
      if (!isStrictlyInside(realPath, realRoot)) continue;
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(realPath, rel, depth + 1);
      } else if (entry.isFile()) {
        collected.push(rel);
      }
    }
  };
  walk(skillDir, "", 0);
  return collected.sort();
}

function readStoredMeta(skillDir: string): StoredSkillMetadata | null {
  try {
    const raw = fs.readFileSync(path.join(skillDir, SKILL_METADATA_FILE), "utf8");
    const parsed = JSON.parse(raw) as StoredSkillMetadata;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function isDisallowedIpAddress(rawIp: string): boolean {
  const normalized = rawIp.toLowerCase().replace(/^\[|\]$/g, "");
  if (normalized.startsWith("::ffff:")) {
    return isDisallowedIpAddress(normalized.slice(7));
  }
  const kind = net.isIP(normalized);
  if (kind === 4) {
    const octets = normalized.split(".").map((part) => Number(part));
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = octets as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (kind === 6) {
    if (normalized === "::" || normalized === "::1") return true;
    if (normalized.startsWith("fe80:") || normalized.startsWith("fc") || normalized.startsWith("fd")) {
      return true;
    }
    return false;
  }
  return false;
}

export function normalizeSkillSourceUrl(rawSource: string): string | null {
  const trimmed = rawSource.trim();
  if (!trimmed) return null;

  // Allow shorthand: github:owner/repo/path/to/SKILL.md or owner/repo@skill
  if (trimmed.startsWith("github:")) {
    const rest = trimmed.slice("github:".length).replace(/^\/+/, "");
    const parts = rest.split("/").filter(Boolean);
    if (parts.length < 2) return null;
    const [owner, repo, ...sub] = parts;
    const filePath = sub.length > 0 ? sub.join("/") : "SKILL.md";
    const finalPath = filePath.endsWith(".md") ? filePath : `${filePath.replace(/\/+$/, "")}/SKILL.md`;
    return `https://raw.githubusercontent.com/${owner}/${repo}/HEAD/${finalPath}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;

  if (parsed.hostname.toLowerCase() === "github.com") {
    const segs = parsed.pathname.split("/").filter(Boolean);
    if (segs.length >= 5 && (segs[2] === "blob" || segs[2] === "tree")) {
      const [owner, repo, mode, branch, ...rest] = segs;
      const tail = rest.join("/");
      const finalTail =
        mode === "tree" && !tail.endsWith(".md")
          ? `${tail.replace(/\/+$/, "")}/SKILL.md`
          : tail;
      return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${finalTail}`;
    }
  }
  return parsed.toString();
}

async function assertSafePublicHttpsUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:") {
    throw new Error("skill-source-requires-https");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host === "metadata.google.internal" ||
    host === "metadata.goog" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new Error("skill-source-host-blocked");
  }
  if (net.isIP(host) && isDisallowedIpAddress(host)) {
    throw new Error("skill-source-ip-blocked");
  }
  try {
    const resolved = await dns.lookup(host, { all: true });
    for (const addr of resolved) {
      if (isDisallowedIpAddress(addr.address)) {
        throw new Error("skill-source-ip-blocked");
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("skill-source-")) {
      throw err;
    }
    throw new Error("skill-source-dns-failed");
  }
  return parsed;
}

async function fetchPublicSkillMarkdown(sourceUrl: string): Promise<string> {
  let currentUrl = sourceUrl;
  for (let hop = 0; hop <= 3; hop += 1) {
    const safeUrl = await assertSafePublicHttpsUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(safeUrl.toString(), {
        method: "GET",
        redirect: "manual",
        headers: {
          Accept: "text/markdown, text/plain, */*",
          "User-Agent": "MyShell-Agent-Skills/1.0",
        },
        signal: controller.signal,
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) throw new Error("skill-source-invalid-redirect");
        currentUrl = new URL(location, safeUrl).toString();
        continue;
      }
      if (!res.ok) {
        throw new Error(`skill-source-http-${res.status}`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength === 0) throw new Error("skill-source-empty");
      if (buf.byteLength > MAX_SKILL_FILE_BYTES) throw new Error("skill-source-too-large");
      return buf.toString("utf8");
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("skill-source-too-many-redirects");
}

function writeFileAtomic(targetPath: string, content: string): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmp = `${targetPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, targetPath);
}

export async function listAgentSkills(overrideDir?: string): Promise<AgentSkillOpResult> {
  const skillsRoot = resolveSkillsRoot(overrideDir);
  if (!fs.existsSync(skillsRoot)) {
    return {
      allowed: true,
      reason: "permitted",
      output: JSON.stringify({
        skillsRoot,
        skills: [],
        total: 0,
      }),
      redactedCount: 0,
      truncated: false,
    };
  }

  const realRoot = ensureRealSkillsRoot(skillsRoot);
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(realRoot, { withFileTypes: true });
  } catch (err) {
    return {
      allowed: false,
      reason: err instanceof Error ? err.message : "skills-read-failed",
      redactedCount: 0,
      truncated: false,
    };
  }

  const summaries: AgentSkillSummary[] = [];
  let totalRedacted = 0;

  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const validName = validateSkillName(entry.name);
    if (!validName) continue;
    const candidateDir = path.join(realRoot, entry.name);
    let realDir: string;
    try {
      realDir = fs.realpathSync(candidateDir);
    } catch {
      continue;
    }
    if (!isStrictlyInside(realDir, realRoot)) continue;
    let stat: fs.Stats;
    try {
      stat = fs.statSync(realDir);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;

    const skillMdPath = path.join(realDir, "SKILL.md");
    let rawMd = "";
    let sizeBytes = 0;
    try {
      const mdStat = fs.statSync(skillMdPath);
      if (!mdStat.isFile()) continue;
      sizeBytes = mdStat.size;
      rawMd = fs.readFileSync(skillMdPath, "utf8").slice(0, MAX_SKILL_FILE_BYTES);
    } catch {
      continue;
    }

    const parsed = parseSkillFrontmatter(rawMd);
    const meta = readStoredMeta(realDir);
    const files = collectSkillFiles(realDir, realRoot);
    const rawDesc =
      parsed.frontmatter["description"] ||
      meta?.description ||
      extractFallbackDescription(parsed.body);
    const redactedDesc = redactSensitiveOutput(rawDesc);
    totalRedacted += redactedDesc.redactedCount;

    summaries.push({
      name: validName,
      description: redactedDesc.text,
      path: realDir,
      hasScripts: files.some((f) => f.startsWith("scripts/")),
      hasReferences: files.some((f) => f.startsWith("references/")),
      files,
      ...(meta?.sourceUrl ? { sourceUrl: meta.sourceUrl } : {}),
      ...(meta?.installedAt ? { installedAt: meta.installedAt } : {}),
      sizeBytes,
    });
  }

  summaries.sort((a, b) => a.name.localeCompare(b.name));
  return {
    allowed: true,
    reason: "permitted",
    output: JSON.stringify({
      skillsRoot: realRoot,
      skills: summaries,
      total: summaries.length,
    }),
    redactedCount: totalRedacted,
    truncated: false,
  };
}

export async function loadAgentSkill(input: {
  name: string;
  file?: string;
  overrideDir?: string;
}): Promise<AgentSkillOpResult> {
  const name = validateSkillName(input.name);
  if (!name) {
    return { allowed: false, reason: "invalid-skill-name", redactedCount: 0, truncated: false };
  }

  const relFile = input.file ? validateSkillRelativeFile(input.file) : "SKILL.md";
  if (!relFile) {
    return { allowed: false, reason: "invalid-skill-file-path", redactedCount: 0, truncated: false };
  }

  const skillsRoot = resolveSkillsRoot(input.overrideDir);
  if (!fs.existsSync(skillsRoot)) {
    return { allowed: false, reason: "skill-not-found", redactedCount: 0, truncated: false };
  }
  const realRoot = ensureRealSkillsRoot(skillsRoot);

  let realSkillDir: string;
  try {
    realSkillDir = fs.realpathSync(path.join(realRoot, name));
  } catch {
    return { allowed: false, reason: "skill-not-found", redactedCount: 0, truncated: false };
  }
  if (!isStrictlyInside(realSkillDir, realRoot)) {
    return { allowed: false, reason: "path-outside-skills-root", redactedCount: 0, truncated: false };
  }

  let realTargetFile: string;
  try {
    realTargetFile = fs.realpathSync(path.join(realSkillDir, relFile));
  } catch {
    return { allowed: false, reason: "skill-file-not-found", redactedCount: 0, truncated: false };
  }
  if (!isStrictlyInside(realTargetFile, realSkillDir)) {
    return { allowed: false, reason: "path-outside-skills-root", redactedCount: 0, truncated: false };
  }

  const stat = fs.statSync(realTargetFile);
  if (!stat.isFile()) {
    return { allowed: false, reason: "skill-file-not-found", redactedCount: 0, truncated: false };
  }
  if (stat.size > MAX_SKILL_FILE_BYTES) {
    return { allowed: false, reason: "skill-file-too-large", redactedCount: 0, truncated: true };
  }

  const rawContent = fs.readFileSync(realTargetFile, "utf8");
  const redactedContent = redactSensitiveOutput(rawContent);
  const parsed = relFile === "SKILL.md" ? parseSkillFrontmatter(redactedContent.text) : { frontmatter: {}, body: redactedContent.text };
  const files = collectSkillFiles(realSkillDir, realRoot);
  const meta = readStoredMeta(realSkillDir);
  const rawDesc =
    parsed.frontmatter["description"] ||
    meta?.description ||
    extractFallbackDescription(parsed.body);

  const detail: AgentSkillDetail = {
    name,
    description: redactSensitiveOutput(rawDesc).text,
    path: realSkillDir,
    hasScripts: files.some((f) => f.startsWith("scripts/")),
    hasReferences: files.some((f) => f.startsWith("references/")),
    files,
    ...(meta?.sourceUrl ? { sourceUrl: meta.sourceUrl } : {}),
    ...(meta?.installedAt ? { installedAt: meta.installedAt } : {}),
    sizeBytes: stat.size,
    frontmatter: parsed.frontmatter,
    content: redactedContent.text,
    loadedFile: relFile,
    redactedCount: redactedContent.redactedCount,
  };

  return {
    allowed: true,
    reason: "permitted",
    output: JSON.stringify(detail),
    redactedCount: redactedContent.redactedCount,
    truncated: false,
  };
}

export async function installAgentSkill(input: {
  name: string;
  description?: string;
  content?: string;
  files?: Record<string, string>;
  sourceUrl?: string;
  overwrite?: boolean;
  overrideDir?: string;
}): Promise<AgentSkillOpResult> {
  const name = validateSkillName(input.name);
  if (!name) {
    return { allowed: false, reason: "invalid-skill-name", redactedCount: 0, truncated: false };
  }

  const skillsRoot = resolveSkillsRoot(input.overrideDir);
  fs.mkdirSync(skillsRoot, { recursive: true });
  const realRoot = ensureRealSkillsRoot(skillsRoot);
  const skillDir = path.join(realRoot, name);
  if (!isStrictlyInside(skillDir, realRoot)) {
    return { allowed: false, reason: "path-outside-skills-root", redactedCount: 0, truncated: false };
  }

  if (fs.existsSync(skillDir) && !input.overwrite) {
    return { allowed: false, reason: "skill-already-exists", redactedCount: 0, truncated: false };
  }

  let normalizedSourceUrl: string | undefined;
  let primaryMarkdown = typeof input.content === "string" ? input.content : "";

  if (!primaryMarkdown.trim() && input.sourceUrl?.trim()) {
    const normalized = normalizeSkillSourceUrl(input.sourceUrl);
    if (!normalized) {
      return { allowed: false, reason: "invalid-skill-source-url", redactedCount: 0, truncated: false };
    }
    normalizedSourceUrl = normalized;
    try {
      primaryMarkdown = await fetchPublicSkillMarkdown(normalized);
    } catch (err) {
      return {
        allowed: false,
        reason: err instanceof Error ? err.message : "skill-fetch-failed",
        redactedCount: 0,
        truncated: false,
      };
    }
  }

  const filesToWrite = new Map<string, string>();
  if (input.files && typeof input.files === "object") {
    const entries = Object.entries(input.files);
    if (entries.length > MAX_FILES_PER_SKILL) {
      return { allowed: false, reason: "too-many-skill-files", redactedCount: 0, truncated: false };
    }
    for (const [rawRel, rawBody] of entries) {
      const rel = validateSkillRelativeFile(rawRel);
      if (!rel || typeof rawBody !== "string") {
        return { allowed: false, reason: "invalid-skill-file-path", redactedCount: 0, truncated: false };
      }
      if (Buffer.byteLength(rawBody, "utf8") > MAX_SKILL_FILE_BYTES) {
        return { allowed: false, reason: "skill-file-too-large", redactedCount: 0, truncated: true };
      }
      filesToWrite.set(rel, rawBody);
    }
  }

  if (primaryMarkdown.trim()) {
    filesToWrite.set("SKILL.md", ensureSkillFrontmatter(name, input.description, primaryMarkdown));
  } else if (filesToWrite.has("SKILL.md")) {
    filesToWrite.set(
      "SKILL.md",
      ensureSkillFrontmatter(name, input.description, filesToWrite.get("SKILL.md")!),
    );
  }

  const skillMdBody = filesToWrite.get("SKILL.md");
  if (!skillMdBody || !skillMdBody.trim()) {
    return { allowed: false, reason: "skill-content-or-source-required", redactedCount: 0, truncated: false };
  }
  if (Buffer.byteLength(skillMdBody, "utf8") > MAX_SKILL_FILE_BYTES) {
    return { allowed: false, reason: "skill-file-too-large", redactedCount: 0, truncated: true };
  }

  fs.mkdirSync(skillDir, { recursive: true });
  const realSkillDir = fs.realpathSync(skillDir);
  if (!isStrictlyInside(realSkillDir, realRoot)) {
    return { allowed: false, reason: "path-outside-skills-root", redactedCount: 0, truncated: false };
  }

  for (const [rel, body] of filesToWrite.entries()) {
    const dest = path.resolve(realSkillDir, rel);
    if (!isStrictlyInside(dest, realSkillDir)) {
      return { allowed: false, reason: "path-outside-skills-root", redactedCount: 0, truncated: false };
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const realParent = fs.realpathSync(path.dirname(dest));
    if (realParent !== realSkillDir && !isStrictlyInside(realParent, realSkillDir)) {
      return { allowed: false, reason: "path-outside-skills-root", redactedCount: 0, truncated: false };
    }
    writeFileAtomic(dest, body);
  }

  const parsed = parseSkillFrontmatter(skillMdBody);
  const meta: StoredSkillMetadata = {
    name,
    description:
      parsed.frontmatter["description"] ||
      input.description?.trim() ||
      extractFallbackDescription(parsed.body),
    ...(normalizedSourceUrl ? { sourceUrl: normalizedSourceUrl } : {}),
    installedAt: new Date().toISOString(),
  };
  writeFileAtomic(path.join(realSkillDir, SKILL_METADATA_FILE), `${JSON.stringify(meta, null, 2)}\n`);

  const files = collectSkillFiles(realSkillDir, realRoot);
  return {
    allowed: true,
    reason: "permitted",
    output: JSON.stringify({
      installed: true,
      skill: {
        name,
        description: meta.description,
        path: realSkillDir,
        hasScripts: files.some((f) => f.startsWith("scripts/")),
        hasReferences: files.some((f) => f.startsWith("references/")),
        files,
        ...(meta.sourceUrl ? { sourceUrl: meta.sourceUrl } : {}),
        ...(meta.installedAt ? { installedAt: meta.installedAt } : {}),
        sizeBytes: Buffer.byteLength(skillMdBody, "utf8"),
      },
    }),
    redactedCount: 0,
    truncated: false,
  };
}

export async function uninstallAgentSkill(input: {
  name: string;
  overrideDir?: string;
}): Promise<AgentSkillOpResult> {
  const name = validateSkillName(input.name);
  if (!name) {
    return { allowed: false, reason: "invalid-skill-name", redactedCount: 0, truncated: false };
  }
  const skillsRoot = resolveSkillsRoot(input.overrideDir);
  if (!fs.existsSync(skillsRoot)) {
    return { allowed: false, reason: "skill-not-found", redactedCount: 0, truncated: false };
  }
  const realRoot = ensureRealSkillsRoot(skillsRoot);
  const candidate = path.join(realRoot, name);
  let lstat: fs.Stats;
  try {
    lstat = fs.lstatSync(candidate);
  } catch {
    return { allowed: false, reason: "skill-not-found", redactedCount: 0, truncated: false };
  }
  if (lstat.isSymbolicLink() || !lstat.isDirectory()) {
    return { allowed: false, reason: "path-outside-skills-root", redactedCount: 0, truncated: false };
  }
  const realSkillDir = fs.realpathSync(candidate);
  if (realSkillDir === realRoot || !isStrictlyInside(realSkillDir, realRoot)) {
    return { allowed: false, reason: "path-outside-skills-root", redactedCount: 0, truncated: false };
  }

  fs.rmSync(realSkillDir, { recursive: true, force: true });
  return {
    allowed: true,
    reason: "permitted",
    output: JSON.stringify({
      uninstalled: true,
      name,
      skillsRoot: realRoot,
    }),
    redactedCount: 0,
    truncated: false,
  };
}
