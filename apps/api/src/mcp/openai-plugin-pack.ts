/**
 * OpenAI / Codex / portable Agent Plugin manifests, bundled SKILL.md pack,
 * client setup configurations (ChatGPT, Codex, Claude, Gemini, Generic),
 * interactive ui:// MCP Apps widgets, and a zero-dependency pure-Node ZIP builder.
 */

import { MYSHELL_UI_RESOURCES } from "./mcp-apps-ui.js";

export interface BundledSkillFile {
  slug: string;
  title: string;
  description: string;
  markdown: string;
}

export const MYSHELL_BUNDLED_SKILLS: BundledSkillFile[] = [
  {
    slug: "myshell-fleet",
    title: "MyShell Fleet Overview",
    description: "Inspect connected devices, telemetry, jobs, and active tunnels safely.",
    markdown: `---
name: myshell-fleet
description: Inspect connected MyShell devices, host telemetry, recent jobs, and live tunnel status.
---

Use the MyShell MCP server to inspect workspace hosts before taking action:

1. Call \`myshell.list_devices\` to see online, offline, and revoked devices.
2. For any host that needs investigation, call \`myshell.get_device_metrics\` and \`myshell.list_device_task_runs\`.
3. Never assume write permissions — surface any approval link returned by the server directly in chat.
`,
  },
  {
    slug: "myshell-discovery",
    title: "MyShell Local Discovery Review",
    description: "Review locally discovered HTTP/stdio MCP servers, skills, and CLI tools before approval.",
    markdown: `---
name: myshell-discovery
description: Review locally discovered MCP servers (HTTP & stdio), SKILL.md modules, and CLI tools reported by agent-go.
---

Discovered local assets stay **pending** until approved by the workspace owner:

1. Call \`myshell.list_discovered_assets\` to inspect pending MCP servers, skills, and CLI tools.
2. Highlight transport type (\`streamable-http\`, \`sse\`, or \`stdio\`), source config path, and env/header key names (never secret values).
3. Direct the owner to MyShell's Discovery Review panel to approve or reject each item before calling it.
`,
  },
  {
    slug: "myshell-diagnostics",
    title: "MyShell Host Diagnostics",
    description: "Diagnose scheduled toolchain, MCP config, disk, and agent health checks.",
    markdown: `---
name: myshell-diagnostics
description: Inspect scheduled health checks recorded in the client device's local embedded database.
---

1. Call \`myshell.list_device_task_runs\` for the target device to inspect toolchain, MCP config, disk, and agent health runs.
2. Call \`myshell.get_account_limits\` if pending approvals or secret requests are blocking automation.
3. Recommend \`myshell schedule run\`, \`myshell discover --sync\`, or \`myshell logs\` on the host when further local inspection is needed.
`,
  },
];

export function buildPluginManifests(origin: string) {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const mcpUrl = `${cleanOrigin}/mcp`;

  const codexPlugin = {
    name: "myshell",
    version: "1.0.0",
    description:
      "Connect ChatGPT, Codex, Claude, and Gemini to MyShell-managed hosts, approval-gated local discovery, and scheduled health diagnostics.",
    skills: "./skills/",
    mcpServers: "./.mcp.json",
  };

  const portablePlugin = {
    name: "myshell",
    version: "1.0.0",
    description: codexPlugin.description,
    homepage: cleanOrigin,
    mcp_servers: "./.mcp.json",
    skills: "./skills/",
  };

  const mcpJson = {
    mcpServers: {
      myshell: {
        type: "http",
        url: mcpUrl,
        headers: {
          Authorization: "Bearer msh_tok_YOUR_TOKEN",
          "MCP-Protocol-Version": "2025-11-25",
        },
      },
    },
  };

  const aiPlugin = {
    schema_version: "v1",
    name_for_human: "MyShell",
    name_for_model: "myshell",
    description_for_human:
      "Connect AI assistants to MyShell devices, discovery reviews, and scheduled diagnostics.",
    description_for_model: codexPlugin.description,
    auth: { type: "bearer" },
    mcp: {
      url: mcpUrl,
      transport: "streamable-http",
      protocol_version: "2025-11-25",
    },
    widgets: MYSHELL_UI_RESOURCES.map((w) => ({
      uri: w.uri,
      name: w.name,
      mimeType: w.mimeType,
      path: `widgets/${w.uri.replace("ui://myshell/", "")}`,
    })),
  };

  return {
    origin: cleanOrigin,
    mcpUrl,
    codexPlugin,
    portablePlugin,
    aiPlugin,
    mcpJson,
    skills: MYSHELL_BUNDLED_SKILLS.map((s) => ({
      slug: s.slug,
      title: s.title,
      description: s.description,
      path: `skills/${s.slug}/SKILL.md`,
    })),
    widgets: aiPlugin.widgets,
  };
}

export function buildClientSetupConfigs(origin: string) {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const mcpUrl = `${cleanOrigin}/mcp`;

  return {
    chatgpt: {
      label: "ChatGPT Apps / Connectors",
      mcpUrl,
      instructions:
        "In ChatGPT Settings -> Apps & Connectors -> Create Connector, enter the MCP Server URL below and paste your MyShell Bearer token (with devices:read, metrics:read, connections:read, schedules:read scopes). Interactive ui:// widgets render automatically inside chat.",
      snippet: JSON.stringify(
        {
          name: "MyShell",
          server_url: mcpUrl,
          auth_header: "Authorization: Bearer msh_tok_YOUR_TOKEN",
          protocol_version: "2025-11-25",
        },
        null,
        2,
      ),
    },
    codex: {
      label: "OpenAI Codex CLI & Plugin",
      mcpUrl,
      instructions:
        "Add the block below to ~/.codex/config.toml (and export MYSHELL_MCP_TOKEN), or download the plugin zip and install its skills + .mcp.json.",
      snippet: `[mcp_servers.myshell]\nurl = "${mcpUrl}"\nbearer_token_env_var = "MYSHELL_MCP_TOKEN"\nstartup_timeout_sec = 20\n`,
    },
    claude: {
      label: "Claude Desktop & Claude Code",
      mcpUrl,
      instructions:
        "Add to Claude Desktop config or run `claude mcp add --transport http myshell ...` in Claude Code.",
      snippet: JSON.stringify(
        {
          mcpServers: {
            myshell: {
              type: "http",
              url: mcpUrl,
              headers: {
                Authorization: "Bearer msh_tok_YOUR_TOKEN",
              },
            },
          },
        },
        null,
        2,
      ),
    },
    gemini: {
      label: "Gemini CLI",
      mcpUrl,
      instructions:
        "Merge this entry into ~/.gemini/settings.json under mcpServers.",
      snippet: JSON.stringify(
        {
          mcpServers: {
            myshell: {
              httpUrl: mcpUrl,
              headers: {
                Authorization: "Bearer msh_tok_YOUR_TOKEN",
                Accept: "application/json, text/event-stream",
              },
            },
          },
        },
        null,
        2,
      ),
    },
    generic: {
      label: "All MCP Clients (Streamable HTTP)",
      mcpUrl,
      instructions:
        "Works with any MCP 2024-11-05 through 2025-11-25 compatible client supporting Streamable HTTP or SSE responses.",
      snippet: JSON.stringify(
        {
          mcpServers: {
            myshell: {
              type: "streamable-http",
              url: mcpUrl,
              headers: {
                Authorization: "Bearer msh_tok_YOUR_TOKEN",
                Accept: "application/json, text/event-stream",
                "MCP-Protocol-Version": "2025-11-25",
              },
            },
          },
        },
        null,
        2,
      ),
    },
  };
}

// CRC32 table for pure-Node uncompressed ("store") ZIP builder.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function buildPluginZipBuffer(origin: string): Buffer {
  const manifests = buildPluginManifests(origin);
  const clients = buildClientSetupConfigs(origin);
  const files: Array<{ name: string; content: string }> = [
    { name: "plugin.json", content: JSON.stringify(manifests.portablePlugin, null, 2) + "\n" },
    { name: ".codex-plugin/plugin.json", content: JSON.stringify(manifests.codexPlugin, null, 2) + "\n" },
    { name: ".well-known/ai-plugin.json", content: JSON.stringify(manifests.aiPlugin, null, 2) + "\n" },
    { name: ".mcp.json", content: JSON.stringify(manifests.mcpJson, null, 2) + "\n" },
    { name: "clients/chatgpt-connector.json", content: clients.chatgpt.snippet + "\n" },
    { name: "clients/codex-config.toml", content: clients.codex.snippet },
    { name: "clients/claude-desktop.json", content: clients.claude.snippet + "\n" },
    { name: "clients/gemini-settings.json", content: clients.gemini.snippet + "\n" },
    { name: "clients/mcp-streamable-http.json", content: clients.generic.snippet + "\n" },
    ...MYSHELL_BUNDLED_SKILLS.map((s) => ({
      name: `skills/${s.slug}/SKILL.md`,
      content: s.markdown,
    })),
    ...MYSHELL_UI_RESOURCES.map((w) => ({
      name: `widgets/${w.uri.replace("ui://myshell/", "")}`,
      content: w.html,
    })),
    {
      name: "README.md",
      content: `# MyShell MCP Plugin\n\nMCP Endpoint: ${manifests.mcpUrl}\n\nIncludes:\n- OpenAI / Codex plugin manifests (\`plugin.json\`, \`.codex-plugin/plugin.json\`, \`.well-known/ai-plugin.json\`)\n- Client configs under \`clients/\` for ChatGPT, Codex CLI, Claude Desktop/Code, Gemini CLI, and Streamable HTTP\n- 3 workflow playbooks under \`skills/*/SKILL.md\`\n- Interactive \`ui://\` MCP Apps HTML widgets under \`widgets/\`\n\nReplace \`msh_tok_YOUR_TOKEN\` with a scoped Bearer token generated inside MyShell.\n`,
    },
  ];

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, "utf8");
    const dataBuf = Buffer.from(file.content, "utf8");
    const crc = crc32(dataBuf);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); // store (no compression)
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    localParts.push(local, dataBuf);
    centralParts.push(central);
    offset += local.length + dataBuf.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}
