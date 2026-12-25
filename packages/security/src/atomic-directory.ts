import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

/** Replace a directory transactionally using same-filesystem staging and rollback. */
export function replaceDirectoryAtomically(targetDirectory: string, files: ReadonlyMap<string, string>, metadataFile: string, metadataContent: string): void {
  const target = path.resolve(targetDirectory);
  const parent = path.dirname(target);
  fs.mkdirSync(parent, { recursive: true });
  const realParent = fs.realpathSync(parent);
  const stage = fs.mkdtempSync(path.join(realParent, "." + path.basename(target) + ".stage-"));
  const backup = path.join(realParent, "." + path.basename(target) + ".backup-" + randomUUID());
  let movedExisting = false;
  const writeInsideStage = (relativePath: string, content: string): void => {
    if (!relativePath || path.isAbsolute(relativePath)) throw new Error("invalid-skill-file-path");
    const destination = path.resolve(stage, relativePath);
    const relative = path.relative(stage, destination);
    if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) throw new Error("path-outside-skills-root");
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    const realDirectory = fs.realpathSync(path.dirname(destination));
    const realStage = fs.realpathSync(stage);
    const parentRelative = path.relative(realStage, realDirectory);
    if (parentRelative === ".." || parentRelative.startsWith(".." + path.sep) || path.isAbsolute(parentRelative)) throw new Error("path-outside-skills-root");
    fs.writeFileSync(destination, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
  };
  try {
    for (const [relativePath, content] of files) writeInsideStage(relativePath, content);
    writeInsideStage(metadataFile, metadataContent);
    if (fs.existsSync(target)) {
      const stat = fs.lstatSync(target);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("skill-target-not-directory");
      fs.renameSync(target, backup);
      movedExisting = true;
    }
    try { fs.renameSync(stage, target); }
    catch (error) {
      if (movedExisting && !fs.existsSync(target)) { fs.renameSync(backup, target); movedExisting = false; }
      throw error;
    }
    if (movedExisting) { fs.rmSync(backup, { recursive: true, force: true }); movedExisting = false; }
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
    if (movedExisting && !fs.existsSync(target) && fs.existsSync(backup)) fs.renameSync(backup, target);
  }
}