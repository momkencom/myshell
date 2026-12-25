#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("../src/myshell.ts", import.meta.url));
const child = spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), entry, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: process.env,
});
if (child.error) {
  process.stderr.write(`myshell: failed to launch TypeScript runtime: ${child.error.message}\n`);
  process.exitCode = 1;
} else {
  process.exitCode = child.status ?? 1;
}
