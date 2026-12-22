import { describe, expect, it } from "vitest";
import {
  buildLocalMcpAttachPayload,
  formatCommandPreview,
  parseCommandString,
  slugifyServerName,
  validateBinaryPath,
  validateEnvKey,
} from "./local-mcp-wizard.js";

describe("local-mcp-wizard helpers", () => {
  it("parses quoted and escaped command lines into binary and args", () => {
    const parsed = parseCommandString(
      '/opt/HexStrike-AI/hexstrike-env/bin/python "/opt/HexStrike-AI/hexstrike mcp.py" --server \'http://127.0.0.1:8888\' --tag foo\\ bar',
    );
    expect(parsed.command).toBe("/opt/HexStrike-AI/hexstrike-env/bin/python");
    expect(parsed.args).toEqual([
      "/opt/HexStrike-AI/hexstrike mcp.py",
      "--server",
      "http://127.0.0.1:8888",
      "--tag",
      "foo bar",
    ]);
  });

  it("validates binary paths and env keys safely", () => {
    expect(validateBinaryPath("").valid).toBe(false);
    expect(validateBinaryPath("/usr/bin/node\nrm -rf /").valid).toBe(false);
    expect(validateBinaryPath("/opt/bin/mcp-server").valid).toBe(true);

    expect(validateEnvKey("API_TOKEN")).toBe(true);
    expect(validateEnvKey("123_BAD")).toBe(false);
    expect(validateEnvKey("BAD-KEY")).toBe(false);
  });

  it("formats command previews with quoting only when needed", () => {
    expect(
      formatCommandPreview("npx", ["-y", "@modelcontextprotocol/server-filesystem", "/my folder"]),
    ).toBe('npx -y @modelcontextprotocol/server-filesystem "/my folder"');
  });

  it("slugifies display names and builds clean attach-local payloads", () => {
    expect(slugifyServerName("HexStrike AI (Local)!")).toBe("hexstrike-ai-local");

    const stdioPayload = buildLocalMcpAttachPayload({
      name: "My Fileserver",
      slug: "",
      description: "  Local FS MCP  ",
      transport: "stdio-mcp",
      command: " npx ",
      args: ["-y", " ", "pkg"],
      localPath: "/workspace",
      httpHost: "127.0.0.1",
      httpPort: "8888",
      healthPath: "health",
      mcpEndpointPath: "mcp",
      env: [
        { id: "1", key: "VALID_KEY", value: "abc", isSecret: true },
        { id: "2", key: "invalid-key", value: "ignored", isSecret: false },
      ],
      exposeViaMcp: true,
      defaultRisk: "write",
    });

    expect(stdioPayload.slug).toBe("my-fileserver");
    expect(stdioPayload.description).toBe("Local FS MCP");
    expect(stdioPayload.localConfig.httpPort).toBeUndefined();
    expect(stdioPayload.localConfig.args).toEqual(["-y", "pkg"]);
    expect(stdioPayload.env).toEqual([{ key: "VALID_KEY", value: "abc", isSecret: true }]);

    const httpPayload = buildLocalMcpAttachPayload({
      name: "HexStrike-AI",
      slug: "hexstrike-ai",
      description: "",
      transport: "dual-http-mcp",
      command: "/opt/HexStrike-AI/bin/python",
      args: ["server.py"],
      localPath: "",
      httpHost: "127.0.0.1",
      httpPort: "8888",
      healthPath: "health",
      mcpEndpointPath: "mcp",
      env: [],
      exposeViaMcp: false,
      defaultRisk: "privileged",
    });

    expect(httpPayload.description).toBeUndefined();
    expect(httpPayload.env).toBeUndefined();
    expect(httpPayload.localConfig.httpPort).toBe(8888);
    expect(httpPayload.localConfig.healthPath).toBe("/health");
    expect(httpPayload.localConfig.mcpEndpointPath).toBe("/mcp");
  });
});
