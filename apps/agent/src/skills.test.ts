import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  installAgentSkill,
  listAgentSkills,
  loadAgentSkill,
  normalizeSkillSourceUrl,
  uninstallAgentSkill,
} from "./skills.js";

const tempDirs: string[] = [];

function createTempSkillsDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-skills-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Agent Skills (~/.agents/skills)", () => {
  it("lists empty skills directory cleanly", async () => {
    const dir = createTempSkillsDir();
    const res = await listAgentSkills(dir);
    expect(res.allowed).toBe(true);
    const parsed = JSON.parse(res.output ?? "{}") as { skills: unknown[]; total: number };
    expect(parsed.total).toBe(0);
    expect(parsed.skills).toEqual([]);
  });

  it("installs, lists, loads, redacts secrets, and uninstalls a skill cleanly", async () => {
    const dir = createTempSkillsDir();
    const fakeSecret = "sk-proj-" + "abcdef1234567890abcdef1234567890";

    const installed = await installAgentSkill({
      name: "docker-ops",
      description: "Docker diagnostics",
      content: `# Docker Ops\n\nCheck \`docker ps\`.\nNever leak ${fakeSecret}\n`,
      files: {
        "references/checklist.md": "## Checklist\n- Verify healthcheck\n",
      },
      overrideDir: dir,
    });
    expect(installed.allowed).toBe(true);

    // Reject duplicate without overwrite
    const dup = await installAgentSkill({
      name: "docker-ops",
      content: "duplicate",
      overwrite: false,
      overrideDir: dir,
    });
    expect(dup.allowed).toBe(false);
    expect(dup.reason).toBe("skill-already-exists");

    const listed = await listAgentSkills(dir);
    expect(listed.allowed).toBe(true);
    const listData = JSON.parse(listed.output ?? "{}") as {
      total: number;
      skills: Array<{ name: string; files: string[]; hasReferences: boolean }>;
    };
    expect(listData.total).toBe(1);
    expect(listData.skills[0]?.name).toBe("docker-ops");
    expect(listData.skills[0]?.hasReferences).toBe(true);
    expect(listData.skills[0]?.files).toContain("SKILL.md");
    expect(listData.skills[0]?.files).toContain("references/checklist.md");

    const loaded = await loadAgentSkill({ name: "docker-ops", overrideDir: dir });
    expect(loaded.allowed).toBe(true);
    const detail = JSON.parse(loaded.output ?? "{}") as {
      content: string;
      frontmatter: Record<string, string>;
      redactedCount: number;
    };
    expect(detail.frontmatter["name"]).toBe("docker-ops");
    expect(detail.frontmatter["description"]).toBe("Docker diagnostics");
    expect(detail.content).not.toContain(fakeSecret);
    expect(detail.redactedCount).toBeGreaterThanOrEqual(1);

    const loadedRef = await loadAgentSkill({
      name: "docker-ops",
      file: "references/checklist.md",
      overrideDir: dir,
    });
    expect(loadedRef.allowed).toBe(true);
    expect(JSON.parse(loadedRef.output ?? "{}").content).toContain("Verify healthcheck");

    const removed = await uninstallAgentSkill({ name: "docker-ops", overrideDir: dir });
    expect(removed.allowed).toBe(true);

    const afterRemove = await listAgentSkills(dir);
    expect(JSON.parse(afterRemove.output ?? "{}").total).toBe(0);
  });

  it("blocks path traversal, symlink escapes, and SSRF source URLs", async () => {
    const dir = createTempSkillsDir();
    const outsideDir = createTempSkillsDir();
    fs.writeFileSync(path.join(outsideDir, "SKILL.md"), "escaped");

    // Traversal names and files
    const badName = await loadAgentSkill({ name: "../etc", overrideDir: dir });
    expect(badName.allowed).toBe(false);

    const badFile = await loadAgentSkill({
      name: "valid-name",
      file: "../../etc/passwd",
      overrideDir: dir,
    });
    expect(badFile.allowed).toBe(false);

    // Symlink escape inside skills root
    fs.symlinkSync(outsideDir, path.join(dir, "symlink-escape"));
    const symLoad = await loadAgentSkill({ name: "symlink-escape", overrideDir: dir });
    expect(symLoad.allowed).toBe(false);
    expect(symLoad.reason).toBe("path-outside-skills-root");

    const symUninstall = await uninstallAgentSkill({ name: "symlink-escape", overrideDir: dir });
    expect(symUninstall.allowed).toBe(false);

    // SSRF & non-HTTPS URLs
    expect(normalizeSkillSourceUrl("http://example.com/SKILL.md")).toBeNull();
    expect(normalizeSkillSourceUrl("github:acme/repo/skills/deploy")).toBe(
      "https://raw.githubusercontent.com/acme/repo/HEAD/skills/deploy/SKILL.md",
    );

    const blockedLocal = await installAgentSkill({
      name: "ssrf-local",
      sourceUrl: "https://127.0.0.1/SKILL.md",
      overrideDir: dir,
    });
    expect(blockedLocal.allowed).toBe(false);

    const blockedMeta = await installAgentSkill({
      name: "ssrf-meta",
      sourceUrl: "https://169.254.169.254/latest/meta-data/",
      overrideDir: dir,
    });
    expect(blockedMeta.allowed).toBe(false);

    const blockedHost = await installAgentSkill({
      name: "ssrf-host",
      sourceUrl: "https://localhost/SKILL.md",
      overrideDir: dir,
    });
    expect(blockedHost.allowed).toBe(false);
  });
});
