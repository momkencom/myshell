import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { redactSensitiveOutput } from "@myshell/security";
import { callMyShellMcpTool, resolveToolkitControlPlaneConfig } from "./operations.js";
import type { ToolkitToolDefinition, ToolkitToolResult } from "./security.js";

const MAX_SKILL_FILE_BYTES = 256 * 1024;
const MAX_FILES_PER_SKILL = 32;
const FETCH_TIMEOUT_MS = 10_000;
const SKILL_NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
const SKILL_METADATA_FILE = ".myshell-skill.json";

export const SKILLS_TOOL_DEFINITIONS: ToolkitToolDefinition[] = [
  {
    name: "skills_list",
    description:
      "List installed Agent Skills in ~/.agents/skills (either on a remote MyShell device via deviceId/token or locally).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "skills_load",
    description:
      "Load an Agent Skill's SKILL.md instructions (or a confined relative file) from ~/.agents/skills.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        name: { type: "string", minLength: 1, maxLength: 80 },
        skillName: { type: "string", minLength: 1, maxLength: 80 },
        file: { type: "string", minLength: 1, maxLength: 160 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "skills_install",
    description:
      "Install or update an Agent Skill in ~/.agents/skills from Markdown content, a file map, or a validated HTTPS/github: source URL.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["name"],
      properties: {
        name: { type: "string", minLength: 1, maxLength: 80 },
        description: { type: "string", maxLength: 280 },
        content: { type: "string" },
        files: {
          type: "object",
          additionalProperties: { type: "string" },
        },
        sourceUrl: { type: "string", minLength: 8, maxLength: 1024 },
        overwrite: { type: "boolean" },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
  {
    name: "skills_uninstall",
    description:
      "Remove an installed Agent Skill directory from ~/.agents/skills.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["name"],
      properties: {
        name: { type: "string", minLength: 1, maxLength: 80 },
        deviceId: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
  },
];

function checkAllowedKeys(args: Record<string, unknown>, allowed: string[]): string | null {
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) return `Unexpected argument '${key}'`;
  }
  return null;
}

function strArg(args: Record<string, unknown>, key: string): string {
  const val = args[key];
  return typeof val === "string" ? val.trim() : "";
}

function resolveSkillsRoot(): string {
  const custom = process.env["MYSHELL_SKILLS_DIR"]?.trim();
  if (custom) return path.resolve(custom);
  return path.resolve(path.join(os.homedir(), ".agents", "skills"));
}

function isStrictlyInside(target: string, parentDir: string): boolean {
  const normParent = parentDir.endsWith(path.sep) ? parentDir : parentDir + path.sep;
  return target.startsWith(normParent);
}

function validateSkillName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "." || trimmed === ".." || trimmed.includes("/") || trimmed.includes("\\")) {
    return null;
  }
  if (!SKILL_NAME_REGEX.test(trimmed)) return null;
  return trimmed;
}

function validateRelativeFile(raw: unknown): string | null {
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

function parseFrontmatter(markdown: string): { frontmatter: Record<string, string>; body: string } {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { frontmatter: {}, body: markdown };
  const frontmatter: Record<string, string> = {};
  for (const line of match[1]!.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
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

function ensureFrontmatter(name: string, description: string | undefined, content: string): string {
  if (/^---\r?\n[\s\S]*?\r?\n---/.test(content.trimStart())) return content;
  const safeDesc = (description?.trim() || extractFallbackDescription(content)).replace(/\r?\n/g, " ");
  return `---\nname: ${name}\ndescription: ${safeDesc}\n---\n\n${content.trimStart()}`;
}

function isDisallowedIp(rawIp: string): boolean {
  const normalized = rawIp.toLowerCase().replace(/^\[|\]$/g, "");
  if (normalized.startsWith("::ffff:")) return isDisallowedIp(normalized.slice(7));
  const kind = net.isIP(normalized);
  if (kind === 4) {
    const octets = normalized.split(".").map((n) => Number(n));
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
    return normalized.startsWith("fe80:") || normalized.startsWith("fc") || normalized.startsWith("fd");
  }
  return false;
}

function normalizeSourceUrl(rawSource: string): string | null {
  const trimmed = rawSource.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("github:")) {
    const parts = trimmed.slice("github:".length).replace(/^\/+/, "").split("/").filter(Boolean);
    if (parts.length < 2) return null;
    const [owner, repo, ...sub] = parts;
    const tail = sub.length > 0 ? sub.join("/") : "SKILL.md";
    const finalTail = tail.endsWith(".md") ? tail : `${tail.replace(/\/+$/, "")}/SKILL.md`;
    return `https://raw.githubusercontent.com/${owner}/${repo}/HEAD/${finalTail}`;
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
        mode === "tree" && !tail.endsWith(".md") ? `${tail.replace(/\/+$/, "")}/SKILL.md` : tail;
      return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${finalTail}`;
    }
  }
  return parsed.toString();
}

async function fetchPublicMarkdown(sourceUrl: string): Promise<string> {
  let current = sourceUrl;
  for (let hop = 0; hop <= 3; hop += 1) {
    const parsed = new URL(current);
    if (parsed.protocol !== "https:") throw new Error("skill-source-requires-https");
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
    if (net.isIP(host) && isDisallowedIp(host)) throw new Error("skill-source-ip-blocked");
    const resolved = await dns.lookup(host, { all: true });
    for (const addr of resolved) {
      if (isDisallowedIp(addr.address)) throw new Error("skill-source-ip-blocked");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(parsed.toString(), {
        method: "GET",
        redirect: "manual",
        headers: {
          Accept: "text/markdown, text/plain, */*",
          "User-Agent": "MyShell-MCP-Toolkit-Skills/1.0",
        },
        signal: controller.signal,
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) throw new Error("skill-source-invalid-redirect");
        current = new URL(loc, parsed).toString();
        continue;
      }
      if (!res.ok) throw new Error(`skill-source-http-${res.status}`);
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

function collectFiles(skillDir: string, realRoot: string): string[] {
  const files: string[] = [];
  const walk = (dir: string, prefix: string, depth: number) => {
    if (depth > 3 || files.length >= 100) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      let realPath: string;
      try {
        realPath = fs.realpathSync(path.join(dir, entry.name));
      } catch {
        continue;
      }
      if (!isStrictlyInside(realPath, realRoot)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(realPath, rel, depth + 1);
      else if (entry.isFile()) files.push(rel);
    }
  };
  walk(skillDir, "", 0);
  return files.sort();
}

function writeFileAtomic(targetPath: string, body: string): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmp = `${targetPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, body, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, targetPath);
}

function shouldProxyRemote(deviceId: string): boolean {
  if (deviceId) return true;
  return resolveToolkitControlPlaneConfig().ok;
}

export async function executeSkillsTool(
  name: string,
  args: Record<string, unknown>,
): Promise<ToolkitToolResult | null> {
  if (name === "skills_list") {
    const err = checkAllowedKeys(args, ["deviceId"]);
    if (err) return { ok: false, isError: true, text: err };
    const deviceId = strArg(args, "deviceId");
    if (shouldProxyRemote(deviceId)) {
      return callMyShellMcpTool("myshell.skills_list", deviceId ? { deviceId } : {});
    }

    const skillsRoot = resolveSkillsRoot();
    if (!fs.existsSync(skillsRoot)) {
      return { ok: true, text: JSON.stringify({ skillsRoot, skills: [], total: 0 }) };
    }
    const realRoot = fs.realpathSync(skillsRoot);
    const entries = fs.readdirSync(realRoot, { withFileTypes: true });
    const skills = [];
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const valid = validateSkillName(entry.name);
      if (!valid) continue;
      let realDir: string;
      try {
        realDir = fs.realpathSync(path.join(realRoot, entry.name));
      } catch {
        continue;
      }
      if (!isStrictlyInside(realDir, realRoot) || !fs.statSync(realDir).isDirectory()) continue;
      const mdPath = path.join(realDir, "SKILL.md");
      if (!fs.existsSync(mdPath)) continue;
      const stat = fs.statSync(mdPath);
      const rawMd = fs.readFileSync(mdPath, "utf8").slice(0, MAX_SKILL_FILE_BYTES);
      const parsed = parseFrontmatter(rawMd);
      const files = collectFiles(realDir, realRoot);
      const desc = redactSensitiveOutput(
        parsed.frontmatter["description"] || extractFallbackDescription(parsed.body),
      ).text;
      skills.push({
        name: valid,
        description: desc,
        path: realDir,
        hasScripts: files.some((f) => f.startsWith("scripts/")),
        hasReferences: files.some((f) => f.startsWith("references/")),
        files,
        sizeBytes: stat.size,
      });
    }
    skills.sort((a, b) => a.name.localeCompare(b.name));
    return { ok: true, text: JSON.stringify({ skillsRoot: realRoot, skills, total: skills.length }) };
  }

  if (name === "skills_load") {
    const err = checkAllowedKeys(args, ["name", "skillName", "file", "deviceId"]);
    if (err) return { ok: false, isError: true, text: err };
    const skillName = validateSkillName(strArg(args, "name") || strArg(args, "skillName"));
    const fileArg = strArg(args, "file");
    const relFile = fileArg ? validateRelativeFile(fileArg) : "SKILL.md";
    if (!skillName) return { ok: false, isError: true, text: "Valid skill name is required" };
    if (!relFile) return { ok: false, isError: true, text: "Invalid skill relative file path" };

    const deviceId = strArg(args, "deviceId");
    if (shouldProxyRemote(deviceId)) {
      return callMyShellMcpTool("myshell.skills_load", {
        name: skillName,
        ...(fileArg ? { file: relFile } : {}),
        ...(deviceId ? { deviceId } : {}),
      });
    }

    const skillsRoot = resolveSkillsRoot();
    if (!fs.existsSync(skillsRoot)) return { ok: false, isError: true, text: "skill-not-found" };
    const realRoot = fs.realpathSync(skillsRoot);
    let realSkillDir: string;
    let realTarget: string;
    try {
      realSkillDir = fs.realpathSync(path.join(realRoot, skillName));
      if (!isStrictlyInside(realSkillDir, realRoot)) {
        return { ok: false, isError: true, text: "path-outside-skills-root" };
      }
      realTarget = fs.realpathSync(path.join(realSkillDir, relFile));
      if (!isStrictlyInside(realTarget, realSkillDir)) {
        return { ok: false, isError: true, text: "path-outside-skills-root" };
      }
    } catch {
      return { ok: false, isError: true, text: "skill-or-file-not-found" };
    }
    const stat = fs.statSync(realTarget);
    if (!stat.isFile() || stat.size > MAX_SKILL_FILE_BYTES) {
      return { ok: false, isError: true, text: "invalid-skill-file" };
    }
    const redacted = redactSensitiveOutput(fs.readFileSync(realTarget, "utf8"));
    const parsed = relFile === "SKILL.md" ? parseFrontmatter(redacted.text) : { frontmatter: {}, body: redacted.text };
    return {
      ok: true,
      text: JSON.stringify({
        name: skillName,
        description:
          parsed.frontmatter["description"] || extractFallbackDescription(parsed.body),
        path: realSkillDir,
        loadedFile: relFile,
        files: collectFiles(realSkillDir, realRoot),
        frontmatter: parsed.frontmatter,
        content: redacted.text,
        redactedCount: redacted.redactedCount,
      }),
    };
  }

  if (name === "skills_install") {
    const err = checkAllowedKeys(args, [
      "name",
      "description",
      "content",
      "files",
      "sourceUrl",
      "overwrite",
      "deviceId",
    ]);
    if (err) return { ok: false, isError: true, text: err };
    const skillName = validateSkillName(strArg(args, "name"));
    const description = strArg(args, "description");
    const content = typeof args["content"] === "string" ? args["content"] : undefined;
    const sourceUrl = strArg(args, "sourceUrl");
    const overwrite = args["overwrite"] === true;
    const files =
      args["files"] && typeof args["files"] === "object" && !Array.isArray(args["files"])
        ? (args["files"] as Record<string, string>)
        : undefined;
    if (!skillName || (!content && !files && !sourceUrl)) {
      return {
        ok: false,
        isError: true,
        text: "Valid skill name and either content, files, or sourceUrl are required",
      };
    }

    const deviceId = strArg(args, "deviceId");
    if (shouldProxyRemote(deviceId)) {
      return callMyShellMcpTool("myshell.skills_install", {
        name: skillName,
        ...(description ? { description } : {}),
        ...(content !== undefined ? { content } : {}),
        ...(files ? { files } : {}),
        ...(sourceUrl ? { sourceUrl } : {}),
        overwrite,
        ...(deviceId ? { deviceId } : {}),
      });
    }

    const skillsRoot = resolveSkillsRoot();
    fs.mkdirSync(skillsRoot, { recursive: true });
    const realRoot = fs.realpathSync(skillsRoot);
    const skillDir = path.join(realRoot, skillName);
    if (!isStrictlyInside(skillDir, realRoot)) {
      return { ok: false, isError: true, text: "path-outside-skills-root" };
    }
    if (fs.existsSync(skillDir) && !overwrite) {
      return { ok: false, isError: true, text: "skill-already-exists" };
    }

    let primaryMd = content ?? "";
    let normalizedSource: string | undefined;
    if (!primaryMd.trim() && sourceUrl) {
      const norm = normalizeSourceUrl(sourceUrl);
      if (!norm) return { ok: false, isError: true, text: "invalid-skill-source-url" };
      normalizedSource = norm;
      try {
        primaryMd = await fetchPublicMarkdown(norm);
      } catch (fetchErr) {
        return {
          ok: false,
          isError: true,
          text: fetchErr instanceof Error ? fetchErr.message : "skill-fetch-failed",
        };
      }
    }

    const toWrite = new Map<string, string>();
    if (files) {
      const entries = Object.entries(files);
      if (entries.length > MAX_FILES_PER_SKILL) {
        return { ok: false, isError: true, text: "too-many-skill-files" };
      }
      for (const [rawRel, body] of entries) {
        const rel = validateRelativeFile(rawRel);
        if (!rel || typeof body !== "string" || Buffer.byteLength(body, "utf8") > MAX_SKILL_FILE_BYTES) {
          return { ok: false, isError: true, text: "invalid-skill-file-entry" };
        }
        toWrite.set(rel, body);
      }
    }
    if (primaryMd.trim()) {
      toWrite.set("SKILL.md", ensureFrontmatter(skillName, description || undefined, primaryMd));
    } else if (toWrite.has("SKILL.md")) {
      toWrite.set("SKILL.md", ensureFrontmatter(skillName, description || undefined, toWrite.get("SKILL.md")!));
    }
    if (!toWrite.get("SKILL.md")?.trim()) {
      return { ok: false, isError: true, text: "skill-content-or-source-required" };
    }

    fs.mkdirSync(skillDir, { recursive: true });
    const realSkillDir = fs.realpathSync(skillDir);
    if (!isStrictlyInside(realSkillDir, realRoot)) {
      return { ok: false, isError: true, text: "path-outside-skills-root" };
    }
    for (const [rel, body] of toWrite.entries()) {
      const dest = path.resolve(realSkillDir, rel);
      if (!isStrictlyInside(dest, realSkillDir)) {
        return { ok: false, isError: true, text: "path-outside-skills-root" };
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const realParent = fs.realpathSync(path.dirname(dest));
      if (realParent !== realSkillDir && !isStrictlyInside(realParent, realSkillDir)) {
        return { ok: false, isError: true, text: "path-outside-skills-root" };
      }
      writeFileAtomic(dest, body);
    }
    const meta = {
      name: skillName,
      ...(normalizedSource ? { sourceUrl: normalizedSource } : {}),
      installedAt: new Date().toISOString(),
    };
    writeFileAtomic(path.join(realSkillDir, SKILL_METADATA_FILE), `${JSON.stringify(meta, null, 2)}\n`);
    return {
      ok: true,
      text: JSON.stringify({
        installed: true,
        skill: {
          name: skillName,
          path: realSkillDir,
          files: collectFiles(realSkillDir, realRoot),
          ...(normalizedSource ? { sourceUrl: normalizedSource } : {}),
        },
      }),
    };
  }

  if (name === "skills_uninstall") {
    const err = checkAllowedKeys(args, ["name", "deviceId"]);
    if (err) return { ok: false, isError: true, text: err };
    const skillName = validateSkillName(strArg(args, "name"));
    if (!skillName) return { ok: false, isError: true, text: "Valid skill name is required" };

    const deviceId = strArg(args, "deviceId");
    if (shouldProxyRemote(deviceId)) {
      return callMyShellMcpTool("myshell.skills_uninstall", {
        name: skillName,
        ...(deviceId ? { deviceId } : {}),
      });
    }

    const skillsRoot = resolveSkillsRoot();
    if (!fs.existsSync(skillsRoot)) return { ok: false, isError: true, text: "skill-not-found" };
    const realRoot = fs.realpathSync(skillsRoot);
    const candidate = path.join(realRoot, skillName);
    let lstat: fs.Stats;
    try {
      lstat = fs.lstatSync(candidate);
    } catch {
      return { ok: false, isError: true, text: "skill-not-found" };
    }
    if (lstat.isSymbolicLink() || !lstat.isDirectory()) {
      return { ok: false, isError: true, text: "path-outside-skills-root" };
    }
    const realSkillDir = fs.realpathSync(candidate);
    if (realSkillDir === realRoot || !isStrictlyInside(realSkillDir, realRoot)) {
      return { ok: false, isError: true, text: "path-outside-skills-root" };
    }
    fs.rmSync(realSkillDir, { recursive: true, force: true });
    return {
      ok: true,
      text: JSON.stringify({ uninstalled: true, name: skillName, skillsRoot: realRoot }),
    };
  }

  return null;
}
