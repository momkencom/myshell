import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { replaceDirectoryAtomically } from "./atomic-directory.js";
const roots: string[] = [];
function tempTarget(): string { const root = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-atomic-skill-")); roots.push(root); return path.join(root, "skill"); }
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
describe("replaceDirectoryAtomically", () => {
  it("publishes files and removes stale files on update", () => {
    const target = tempTarget(); fs.mkdirSync(target); fs.writeFileSync(path.join(target, "stale.txt"), "old");
    replaceDirectoryAtomically(target, new Map([["SKILL.md", "new skill"], ["nested/help.md", "help"]]), ".myshell-skill.json", '{"name":"skill"}');
    expect(fs.readFileSync(path.join(target, "SKILL.md"), "utf8")).toBe("new skill");
    expect(fs.readFileSync(path.join(target, "nested/help.md"), "utf8")).toBe("help");
    expect(fs.existsSync(path.join(target, "stale.txt"))).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(target, ".myshell-skill.json"), "utf8"))).toEqual({ name: "skill" });
  });
  it("rejects traversal without changing the installed directory", () => {
    const target = tempTarget(); fs.mkdirSync(target); fs.writeFileSync(path.join(target, "SKILL.md"), "preserve");
    expect(() => replaceDirectoryAtomically(target, new Map([["../escape", "nope"]]), ".myshell-skill.json", "{}")).toThrow("path-outside-skills-root");
    expect(fs.readFileSync(path.join(target, "SKILL.md"), "utf8")).toBe("preserve");
  });
  it("rejects a symlink target", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-atomic-link-")); roots.push(root);
    const actual = path.join(root, "actual"); const link = path.join(root, "skill"); fs.mkdirSync(actual); fs.symlinkSync(actual, link, "dir");
    expect(() => replaceDirectoryAtomically(link, new Map([["SKILL.md", "x"]]), ".myshell-skill.json", "{}")).toThrow("skill-target-not-directory");
    expect(fs.readdirSync(actual)).toEqual([]);
  });
});