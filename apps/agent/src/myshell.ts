#!/usr/bin/env node
import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { AGENT_VERSION } from "./version.js";
import {
  controlAgentService,
  getAgentServiceStatus,
} from "./service.js";
import {
  installAgentSkill,
  listAgentSkills,
  loadAgentSkill,
  resolveSkillsRoot,
  uninstallAgentSkill,
} from "./skills.js";

export const MYSHELL_CLI_VERSION = "0.1.0";

type OutputMode = "text" | "json";
type ParsedCommand = { group: string; action: string; args: string[]; flags: Map<string, string | boolean> };

export function parseCliArgs(argv: string[]): ParsedCommand {
  const positional: string[] = [];
  const flags = new Map<string, string | boolean>();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (token === "--") continue;
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }
    const [key, inlineValue] = token.slice(2).split("=", 2);
    if (inlineValue !== undefined) flags.set(key!, inlineValue);
    else if (argv[i + 1] && !argv[i + 1]!.startsWith("--")) flags.set(key!, argv[++i]!);
    else flags.set(key!, true);
  }
  return {
    group: positional[0] ?? "help",
    action: positional[1] ?? "",
    args: positional.slice(2),
    flags,
  };
}

function flag(parsed: ParsedCommand, name: string): string | undefined {
  const value = parsed.flags.get(name);
  return typeof value === "string" ? value : undefined;
}

function wantsJson(parsed: ParsedCommand): boolean {
  return parsed.flags.has("json") || process.env.MYSHELL_OUTPUT === "json";
}

function print(value: unknown, mode: OutputMode): void {
  if (mode === "json") {
    process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
    return;
  }
  if (typeof value === "string") process.stdout.write(`${value}\n`);
  else process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function help(): void {
  print(`MyShell CLI v${MYSHELL_CLI_VERSION}

Usage:
  myshell <command> [options]

Commands:
  version                         Print CLI version
  status [--json]                 Show local agent and service status
  doctor [--json]                 Diagnose local runtime prerequisites
  agent status|start|stop|restart Manage the existing Connector Agent service
  skills list                     List installed Agent Skills
  skills load <name> [--file <relative-path>]
  skills install <name> --source <https-url> [--description <text>]
  skills uninstall <name> --yes   Remove an installed skill
  completion bash|zsh|fish         Print shell completion script

Options:
  --json                          Machine-readable JSON output
  --config-dir <path>             Override agent configuration directory
  --skills-dir <path>             Override Agent Skills directory
  --help                          Show this help

Security:
  Credentials are never printed. Skill files are loaded as untrusted instructions;
  installing a skill does not execute its scripts.`, "text");
}

async function readAgentConfig(configDir: string): Promise<{ enrolled: boolean; deviceId?: string; serverUrl?: string }> {
  try {
    const raw = await fs.readFile(path.join(configDir, "agent.json"), "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      enrolled: typeof parsed["deviceId"] === "string" && typeof parsed["agentToken"] === "string",
      ...(typeof parsed["deviceId"] === "string" ? { deviceId: parsed["deviceId"] } : {}),
      ...(typeof parsed["serverUrl"] === "string" ? { serverUrl: parsed["serverUrl"] } : {}),
    };
  } catch {
    return { enrolled: false };
  }
}

async function inspectSkillsDirectory(skillsDir: string): Promise<{ ok: boolean; detail: string }> {
  try {
    const stat = await fs.stat(skillsDir);
    if (!stat.isDirectory()) return { ok: false, detail: "path exists but is not a directory" };
    await fs.access(skillsDir, fsConstants.R_OK | fsConstants.W_OK | fsConstants.X_OK);
    return { ok: true, detail: "directory exists and is readable/writable" };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") return { ok: false, detail: "directory is not accessible" };
  }

  let parent = path.dirname(skillsDir);
  while (parent !== path.dirname(parent)) {
    try {
      await fs.access(parent, fsConstants.W_OK | fsConstants.X_OK);
      return { ok: true, detail: `directory can be created under ${parent}` };
    } catch {
      parent = path.dirname(parent);
    }
  }
  return { ok: false, detail: "no writable parent directory found" };
}

async function run(): Promise<void> {
  const parsed = parseCliArgs(process.argv.slice(2));
  const mode: OutputMode = wantsJson(parsed) ? "json" : "text";
  const configDir = path.resolve(flag(parsed, "config-dir") ?? process.env.MYSHELL_CONFIG_DIR ?? path.join(os.homedir(), ".myshell"));
  const skillsDir = path.resolve(flag(parsed, "skills-dir") ?? process.env.MYSHELL_SKILLS_DIR ?? resolveSkillsRoot());

  if (parsed.group === "help" || parsed.flags.has("help") || parsed.group === "--help") {
    help();
    return;
  }
  if (parsed.group === "version") {
    print({ name: "myshell", version: MYSHELL_CLI_VERSION, agentVersion: AGENT_VERSION }, mode);
    return;
  }

  if (parsed.group === "status" || (parsed.group === "agent" && parsed.action === "status")) {
    const [service, config] = await Promise.all([getAgentServiceStatus(), readAgentConfig(configDir)]);
    print({
      cli: { version: MYSHELL_CLI_VERSION },
      agent: { service: service.status, serviceName: service.serviceName, manager: service.manager, enrolled: config.enrolled, ...(config.deviceId ? { deviceId: config.deviceId } : {}), ...(config.serverUrl ? { serverUrl: config.serverUrl } : {}) },
      configDir,
      skillsDir,
    }, mode);
    return;
  }

  if (parsed.group === "doctor") {
    const [service, config, skillsCheck] = await Promise.all([
      getAgentServiceStatus(),
      readAgentConfig(configDir),
      inspectSkillsDirectory(skillsDir),
    ]);
    const checks = [
      { name: "node", ok: Number(process.versions.node.split(".")[0]) >= 22, detail: process.version },
      { name: "agent-config", ok: config.enrolled, detail: config.enrolled ? "enrolled; credential redacted" : "not enrolled" },
      { name: "agent-service", ok: service.status === "running", detail: service.message },
      { name: "skills-directory", ...skillsCheck },
    ];
    const result = { ok: checks.every((item) => item.ok), checks };
    print(result, mode);
    if (!result.ok) process.exitCode = 1;
    return;
  }

  if (parsed.group === "agent") {
    if (!["start", "stop", "restart"].includes(parsed.action)) throw new Error("usage: myshell agent status|start|stop|restart");
    const result = await controlAgentService(parsed.action as "start" | "stop" | "restart");
    print(result, mode);
    if (!result.ok) process.exitCode = 1;
    return;
  }

  if (parsed.group === "skills") {
    const name = parsed.args[0] ?? "";
    let result;
    if (parsed.action === "list" || !parsed.action) {
      result = await listAgentSkills(skillsDir);
    } else if (parsed.action === "load") {
      if (!name) throw new Error("usage: myshell skills load <name> [--file <relative-path>]");
      const file = flag(parsed, "file");
      result = await loadAgentSkill({ name, ...(file !== undefined ? { file } : {}), overrideDir: skillsDir });
    } else if (parsed.action === "install") {
      if (!name || !flag(parsed, "source")) throw new Error("usage: myshell skills install <name> --source <https-url>");
      const sourceUrl = flag(parsed, "source")!;
      const description = flag(parsed, "description");
      result = await installAgentSkill({ name, sourceUrl, ...(description ? { description } : {}), overrideDir: skillsDir });
    } else if (parsed.action === "uninstall") {
      if (!name) throw new Error("usage: myshell skills uninstall <name> --yes");
      if (!parsed.flags.has("yes")) throw new Error("confirmation-required: pass --yes to uninstall a skill");
      result = await uninstallAgentSkill({ name, overrideDir: skillsDir });
    } else {
      throw new Error("unknown skills command; use myshell skills list|load|install|uninstall");
    }
    const output = result.output ? JSON.parse(result.output) as unknown : { reason: result.reason };
    print({ allowed: result.allowed, reason: result.reason, redactedCount: result.redactedCount, truncated: result.truncated, result: output }, mode);
    if (!result.allowed) process.exitCode = 1;
    return;
  }

  if (parsed.group === "completion") {
    const shell = parsed.action;
    const scripts: Record<string, string> = {
      bash: `_myshell_complete() { COMPREPLY=( $(compgen -W "version status doctor agent skills completion" -- "${"$"}{COMP_WORDS[COMP_CWORD]}") ); }\ncomplete -F _myshell_complete myshell\n`,
      zsh: `#compdef myshell\n_arguments '1:command:(version status doctor agent skills completion)'\n`,
      fish: `complete -c myshell -f -a "version status doctor agent skills completion"\n`,
    };
    if (!scripts[shell]) throw new Error("usage: myshell completion bash|zsh|fish");
    process.stdout.write(scripts[shell]!);
    return;
  }

  throw new Error(`unknown command: ${parsed.group}. Run myshell --help.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  run().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "unknown-error";
    if (wantsJson(parseCliArgs(process.argv.slice(2)))) {
      process.stderr.write(`${JSON.stringify({ error: message })}\n`);
    } else {
      process.stderr.write(`myshell: ${message}\n`);
    }
    process.exitCode = 1;
  });
}
