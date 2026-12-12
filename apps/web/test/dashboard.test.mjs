import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");

describe("MyShell dashboard preview", () => {
  it("identifies the development dashboard and supported platforms", () => {
    expect(html).toContain("<title>MyShell · Remote Operations</title>");
    expect(html).toContain("Linux · Windows · macOS");
    expect(html).toContain("DEVELOPMENT");
  });

  it("communicates restrictive defaults without implying live execution", () => {
    expect(html).toContain("Read-only");
    expect(html).toContain("Shell execution");
    expect(html).toContain("Disabled");
    expect(html).toContain("live services are not connected");
  });

  it("does not expose a command execution form or public MCP endpoint", () => {
    expect(html).not.toMatch(/<form[\s>]/i);
    expect(html).not.toMatch(/terminal_exec|mcp\/sse|mcp\/http/i);
  });
});
