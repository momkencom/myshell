import { afterEach, describe, expect, it, vi } from "vitest";
import { setMcpReadOnlyMode } from "@myshell/security";
import {
  executeToolkitTool,
  isToolkitTool,
  listToolkitTools,
  STANDALONE_TOOLKIT_TOOL_DEFINITIONS,
} from "./index.js";

describe("@myshell/mcp-toolkit", () => {
  it("exposes 62 well-formed tool definitions with strict schemas and keeps standalone list to 14 local utilities", () => {
    const tools = listToolkitTools();
    expect(tools).toHaveLength(62);
    expect(STANDALONE_TOOLKIT_TOOL_DEFINITIONS).toHaveLength(14);
    for (const tool of tools) {
      expect(isToolkitTool(tool.name)).toBe(true);
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.inputSchema.additionalProperties).toBe(false);
    }
    const standaloneNames = new Set(STANDALONE_TOOLKIT_TOOL_DEFINITIONS.map((t) => t.name));
    expect(standaloneNames.has("command_exec")).toBe(false);
    expect(standaloneNames.has("files_read")).toBe(false);
    expect(standaloneNames.has("backup_database_create")).toBe(false);
    expect(standaloneNames.has("skills_list")).toBe(false);
    expect(standaloneNames.has("run_command")).toBe(false);
    expect(standaloneNames.has("read_file")).toBe(false);
  });

  it("enforces --readonly mode in toolkit by switching off mutating tools and keeping read tools", async () => {
    setMcpReadOnlyMode(true);
    try {
      const activeTools = listToolkitTools();
      const activeNames = new Set(activeTools.map((t) => t.name));
      // Mutating tools should be absent from list
      expect(activeNames.has("run_command")).toBe(false);
      expect(activeNames.has("start_process")).toBe(false);
      expect(activeNames.has("interact_with_process")).toBe(false);
      expect(activeNames.has("force_terminate")).toBe(false);
      expect(activeNames.has("write_file")).toBe(false);
      expect(activeNames.has("edit_block")).toBe(false);
      expect(activeNames.has("move_file")).toBe(false);
      expect(activeNames.has("create_directory")).toBe(false);
      expect(activeNames.has("download_file")).toBe(false);

      // Read tools should remain present
      expect(activeNames.has("read_file")).toBe(true);
      expect(activeNames.has("read_multiple_files")).toBe(true);
      expect(activeNames.has("list_directory")).toBe(true);
      expect(activeNames.has("get_file_info")).toBe(true);
      expect(activeNames.has("open_file")).toBe(true);
      expect(activeNames.has("search_files")).toBe(true);
      expect(activeNames.has("start_search")).toBe(true);
      expect(activeNames.has("get_more_search_results")).toBe(true);
      expect(activeNames.has("stop_search")).toBe(true);
      expect(activeNames.has("list_devices")).toBe(true);
      expect(activeNames.has("read_process_output")).toBe(true);
      expect(activeNames.has("list_sessions")).toBe(true);
      expect(activeNames.has("list_processes")).toBe(true);

      // Execution of switched-off tools returns clean error
      const blocked = await executeToolkitTool("run_command", { command: "ls" });
      expect(blocked?.ok).toBe(false);
      expect(blocked?.isError).toBe(true);
      expect(blocked?.text).toContain("is switched off in --readonly mode");
    } finally {
      setMcpReadOnlyMode(null);
    }
  });

  it("computes SHA-256 and HMAC digests cleanly", async () => {
    const hashRes = await executeToolkitTool("util_hash_digest", { text: "myshell" });
    expect(hashRes?.ok).toBe(true);
    const parsedHash = JSON.parse(hashRes!.text) as { algorithm: string; digest: string };
    expect(parsedHash.algorithm).toBe("sha256");
    expect(parsedHash.digest).toMatch(/^[a-f0-9]{64}$/);

    const hmacRes = await executeToolkitTool("util_hash_digest", {
      text: "payload",
      hmacKey: "secret",
      encoding: "base64url",
    });
    expect(hmacRes?.ok).toBe(true);
    expect(JSON.parse(hmacRes!.text).mode).toBe("hmac");
  });

  it("generates UUIDs and random tokens", async () => {
    const res = await executeToolkitTool("util_uuid_generate", { mode: "uuid", count: 3 });
    expect(res?.ok).toBe(true);
    const parsed = JSON.parse(res!.text) as { values: string[] };
    expect(parsed.values).toHaveLength(3);
    expect(parsed.values[0]).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it("encodes and decodes base64url", async () => {
    const enc = await executeToolkitTool("util_base64", {
      action: "encode",
      input: "hello world",
      urlSafe: true,
    });
    const encoded = JSON.parse(enc!.text).output as string;
    const dec = await executeToolkitTool("util_base64", {
      action: "decode",
      input: encoded,
      urlSafe: true,
    });
    expect(JSON.parse(dec!.text).output).toBe("hello world");
  });

  it("decodes JWT claims without claiming signature verification", async () => {
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({ sub: "user-1", exp: 1000 })).toString("base64url");
    const res = await executeToolkitTool("util_jwt_decode", { token: `${header}.${payload}.sig` });
    const parsed = JSON.parse(res!.text) as {
      signatureVerified: boolean;
      expired: boolean;
      payload: { sub: string };
    };
    expect(parsed.signatureVerified).toBe(false);
    expect(parsed.expired).toBe(true);
    expect(parsed.payload.sub).toBe("user-1");
  });

  it("scans secrets and estimates password entropy without echoing raw values", async () => {
    const fakeKey = "AKIA" + "0123456789ABCDEF";
    const scan = await executeToolkitTool("util_secret_scan", { text: `AWS_KEY=${fakeKey}` });
    const parsedScan = JSON.parse(scan!.text) as { clean: boolean; totalFindings: number };
    expect(parsedScan.clean).toBe(false);
    expect(parsedScan.totalFindings).toBeGreaterThanOrEqual(1);
    expect(scan!.text).not.toContain(fakeKey);

    const ent = await executeToolkitTool("util_password_entropy", {
      value: "Tr0ub4dor&3!UltraStrong#2026",
    });
    const parsedEnt = JSON.parse(ent!.text) as { grade: string; entropyBits: number };
    expect(parsedEnt.grade).toBe("strong");
    expect(parsedEnt.entropyBits).toBeGreaterThan(100);
    expect(ent!.text).not.toContain("Tr0ub4dor");
  });

  it("queries JSON safely and blocks prototype traversal", async () => {
    const ok = await executeToolkitTool("data_json_query", {
      json: JSON.stringify({ items: [{ name: "alpha" }, { name: "beta" }] }),
      path: "items[1].name",
    });
    expect(JSON.parse(ok!.text).value).toBe("beta");

    const blocked = await executeToolkitTool("data_json_query", {
      json: JSON.stringify({ a: 1 }),
      path: "__proto__.polluted",
    });
    expect(JSON.parse(blocked!.text).found).toBe(false);
  });

  it("diffs text, tests safe regexes, and rejects nested-quantifier ReDoS patterns", async () => {
    const diff = await executeToolkitTool("data_text_diff", {
      before: "line1\nline2",
      after: "line1\nline3",
    });
    expect(diff!.text).toContain("- line2");
    expect(diff!.text).toContain("+ line3");

    const rxOk = await executeToolkitTool("data_regex_test", {
      pattern: "id=(\\d+)",
      text: "user id=42 and id=99",
    });
    expect(JSON.parse(rxOk!.text).matchCount).toBe(2);

    const rxBad = await executeToolkitTool("data_regex_test", {
      pattern: "(a+)+$",
      text: "aaaaaaaaaa!",
    });
    expect(rxBad?.ok).toBe(false);
    expect(rxBad?.isError).toBe(true);
  });

  it("parses URLs and classifies private/metadata hosts", async () => {
    const pub = await executeToolkitTool("data_url_parse", {
      url: "https://api.example.com/v1/items?limit=10",
    });
    expect(JSON.parse(pub!.text).hostClassification).toBe("public-candidate");

    const meta = await executeToolkitTool("data_url_parse", {
      url: "http://169.254.169.254/latest/meta-data/",
    });
    expect(JSON.parse(meta!.text).hostClassification).toBe("cloud-metadata-blocked");
  });

  it("explains cron expressions and converts timestamps across timezones", async () => {
    const cron = await executeToolkitTool("ops_cron_explain", {
      expression: "*/15 9-17 * * 1-5",
      count: 4,
    });
    expect(JSON.parse(cron!.text).nextRunsUtc).toHaveLength(4);

    const time = await executeToolkitTool("ops_time_convert", {
      input: "1700000000",
      timezone: "UTC",
    });
    expect(JSON.parse(time!.text).isoUtc).toBe("2023-11-14T22:13:20.000Z");
  });

  it("blocks internal hostnames and IP literals for DNS & TLS tools", async () => {
    const dnsLocal = await executeToolkitTool("net_dns_lookup", { hostname: "localhost" });
    expect(dnsLocal?.ok).toBe(false);

    const dnsIp = await executeToolkitTool("net_dns_lookup", { hostname: "127.0.0.1" });
    expect(dnsIp?.ok).toBe(false);

    const tlsInternal = await executeToolkitTool("net_tls_inspect", {
      hostname: "metadata.google.internal",
    });
    expect(tlsInternal?.ok).toBe(false);
  });

  it("rejects unexpected arguments fail-closed", async () => {
    const bad = await executeToolkitTool("util_uuid_generate", { extraParam: true });
    expect(bad?.ok).toBe(false);
    expect(bad?.isError).toBe(true);
  });

  describe("operations tools (backups & ephemeral tunnels)", () => {
    const prevEnv = {
      url: process.env["MYSHELL_API_URL"],
      apiTok: process.env["MYSHELL_API_TOKEN"],
      mcpTok: process.env["MYSHELL_MCP_TOKEN"],
    };

    afterEach(() => {
      vi.unstubAllGlobals();
      if (prevEnv.url === undefined) delete process.env["MYSHELL_API_URL"];
      else process.env["MYSHELL_API_URL"] = prevEnv.url;
      if (prevEnv.apiTok === undefined) delete process.env["MYSHELL_API_TOKEN"];
      else process.env["MYSHELL_API_TOKEN"] = prevEnv.apiTok;
      if (prevEnv.mcpTok === undefined) delete process.env["MYSHELL_MCP_TOKEN"];
      else process.env["MYSHELL_MCP_TOKEN"] = prevEnv.mcpTok;
    });

    it("rejects invalid engines, ports, TTLs, and missing targets before calling API", async () => {
      const badEngine = await executeToolkitTool("backup_database_create", {
        deviceId: "dev_host",
        engine: "oracle",
        connectionId: "workspace-sqlite-ro",
      });
      expect(badEngine?.ok).toBe(false);

      const missingTarget = await executeToolkitTool("backup_database_create", {
        deviceId: "dev_host",
        engine: "sqlite",
      });
      expect(missingTarget?.ok).toBe(false);

      const badLocalPort = await executeToolkitTool("tunnel_forward_open", {
        deviceId: "dev_host",
        localPort: 80,
        remotePort: 3000,
      });
      expect(badLocalPort?.ok).toBe(false);

      const badRemoteZero = await executeToolkitTool("tunnel_forward_open", {
        deviceId: "dev_host",
        localPort: 0,
        remotePort: 0,
      });
      expect(badRemoteZero?.ok).toBe(false);

      const badTtl = await executeToolkitTool("tunnel_forward_open", {
        deviceId: "dev_host",
        localPort: 0,
        remotePort: 3000,
        ttlMinutes: 999,
      });
      expect(badTtl?.ok).toBe(false);
    });

    it("blocks cloud metadata hosts in MYSHELL_API_URL and requires a token", async () => {
      process.env["MYSHELL_API_URL"] = "http://169.254.169.254";
      process.env["MYSHELL_API_TOKEN"] = "msh_tok_test";
      const metaBlocked = await executeToolkitTool("tunnel_forward_close", { tunnelId: "tun_1" });
      expect(metaBlocked?.ok).toBe(false);
      expect(metaBlocked?.text).toContain("Blocked metadata host");

      process.env["MYSHELL_API_URL"] = "http://127.0.0.1:3000";
      delete process.env["MYSHELL_API_TOKEN"];
      delete process.env["MYSHELL_MCP_TOKEN"];
      const noToken = await executeToolkitTool("tunnel_forward_close", { tunnelId: "tun_1" });
      expect(noToken?.ok).toBe(false);
      expect(noToken?.text).toContain("MYSHELL_API_TOKEN");
    });

    it("forwards valid backup and tunnel calls to /mcp JSON-RPC endpoint", async () => {
      process.env["MYSHELL_API_URL"] = "http://127.0.0.1:3000";
      process.env["MYSHELL_API_TOKEN"] = "msh_tok_sample_123";
      const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          method: string;
          params: { name: string; arguments: Record<string, unknown> };
        };
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: "1",
            result: {
              isError: false,
              content: [{ type: "text", text: JSON.stringify({ echoedTool: body.params.name, args: body.params.arguments }) }],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      });
      vi.stubGlobal("fetch", fetchMock);

      const bkp = await executeToolkitTool("backup_database_create", {
        deviceId: "dev_host",
        engine: "sqlite",
        connectionId: "workspace-sqlite-ro",
        retentionCount: 5,
      });
      expect(bkp?.ok).toBe(true);
      expect(JSON.parse(bkp!.text).echoedTool).toBe("myshell.backup_create");

      const sched = await executeToolkitTool("backup_job_schedule", {
        deviceId: "dev_host",
        name: "Nightly DB",
        engine: "postgres",
        connectionId: "pg_1",
        scheduleExpression: "0 3 * * *",
      });
      expect(sched?.ok).toBe(true);
      expect(JSON.parse(sched!.text).echoedTool).toBe("myshell.backup_job_create");

      const tunOpen = await executeToolkitTool("tunnel_forward_open", {
        deviceId: "dev_host",
        localPort: 0,
        remotePort: 5432,
        ttlMinutes: 30,
      });
      expect(tunOpen?.ok).toBe(true);
      expect(JSON.parse(tunOpen!.text).echoedTool).toBe("myshell.tunnel_open");

      const tunClose = await executeToolkitTool("tunnel_forward_close", { tunnelId: "tun_42" });
      expect(tunClose?.ok).toBe(true);
      expect(JSON.parse(tunClose!.text).echoedTool).toBe("myshell.tunnel_close");
      expect(fetchMock).toHaveBeenCalledTimes(4);
    });

    it("validates and forwards command_exec and full-access CLI tools to /mcp", async () => {
      process.env["MYSHELL_API_URL"] = "http://127.0.0.1:3000";
      process.env["MYSHELL_MCP_TOKEN"] = "msh_tok_cli_123";

      const badCmd = await executeToolkitTool("command_exec", {
        deviceId: "dev_host",
        command: "",
      });
      expect(badCmd?.ok).toBe(false);

      const extraArg = await executeToolkitTool("command_exec", {
        deviceId: "dev_host",
        command: "ls -la",
        unexpected: true,
      });
      expect(extraArg?.ok).toBe(false);

      const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          params: { name: string; arguments: Record<string, unknown> };
        };
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: "1",
            result: {
              isError: false,
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    echoedTool: body.params.name,
                    args: body.params.arguments,
                  }),
                },
              ],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      });
      vi.stubGlobal("fetch", fetchMock);

      const cmdExec = await executeToolkitTool("command_exec", {
        deviceId: "dev_host",
        command: "pwd",
        cwd: "/tmp/workspace",
      });
      expect(cmdExec?.ok).toBe(true);
      expect(JSON.parse(cmdExec!.text)).toMatchObject({
        echoedTool: "myshell.command_exec",
        args: {
          deviceId: "dev_host",
          command: "pwd",
          cwd: "/tmp/workspace",
        },
      });

      const cmdMany = await executeToolkitTool("command_exec_many", {
        deviceIds: ["dev_a", "dev_b"],
        command: "uname -a",
      });
      expect(cmdMany?.ok).toBe(true);
      expect(JSON.parse(cmdMany!.text).echoedTool).toBe("myshell.command_exec_many");

      const cliExec = await executeToolkitTool("cli_exec", {
        deviceId: "dev_host",
        command: "git status",
      });
      expect(cliExec?.ok).toBe(true);
      expect(JSON.parse(cliExec!.text).echoedTool).toBe("myshell.cli_exec");

      const fileRead = await executeToolkitTool("files_read", {
        deviceId: "dev_host",
        path: "/tmp/workspace/README.md",
      });
      expect(fileRead?.ok).toBe(true);
      expect(JSON.parse(fileRead!.text).echoedTool).toBe("myshell.files_read");

      const sessionExec = await executeToolkitTool("session_exec", {
        sessionId: "sess_1",
        command: "ls",
      });
      expect(sessionExec?.ok).toBe(true);
      expect(JSON.parse(sessionExec!.text).echoedTool).toBe("myshell.session_exec");

      const jobStart = await executeToolkitTool("job_start", {
        deviceId: "dev_host",
        command: "npm test",
        cwd: "/tmp/workspace",
      });
      expect(jobStart?.ok).toBe(true);
      expect(JSON.parse(jobStart!.text).echoedTool).toBe("myshell.job_start");

      const skillLoadRemote = await executeToolkitTool("skills_load", {
        deviceId: "dev_host",
        name: "docker-ops",
      });
      expect(skillLoadRemote?.ok).toBe(true);
      expect(JSON.parse(skillLoadRemote!.text).echoedTool).toBe("myshell.skills_load");
      expect(fetchMock).toHaveBeenCalledTimes(7);
    });

    it("supports confined local ~/.agents/skills operations when no control-plane token is set", async () => {
      const fs = await import("node:fs");
      const os = await import("node:os");
      const path = await import("node:path");
      const prevSkillsDir = process.env["MYSHELL_SKILLS_DIR"];
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "myshell-tk-skills-"));
      process.env["MYSHELL_SKILLS_DIR"] = tmpDir;
      delete process.env["MYSHELL_API_TOKEN"];
      delete process.env["MYSHELL_MCP_TOKEN"];

      try {
        const badTraversal = await executeToolkitTool("skills_load", {
          name: "../outside",
        });
        expect(badTraversal?.ok).toBe(false);

        const installed = await executeToolkitTool("skills_install", {
          name: "k8s-debug",
          description: "Kubernetes pod check",
          content: "Inspect failing pods with `kubectl get pods`.",
        });
        expect(installed?.ok).toBe(true);

        const listed = await executeToolkitTool("skills_list", {});
        expect(listed?.ok).toBe(true);
        expect(JSON.parse(listed!.text).total).toBe(1);

        const loaded = await executeToolkitTool("skills_load", { name: "k8s-debug" });
        expect(loaded?.ok).toBe(true);
        expect(JSON.parse(loaded!.text).content).toContain("kubectl get pods");

        const removed = await executeToolkitTool("skills_uninstall", { name: "k8s-debug" });
        expect(removed?.ok).toBe(true);
      } finally {
        if (prevSkillsDir === undefined) delete process.env["MYSHELL_SKILLS_DIR"];
        else process.env["MYSHELL_SKILLS_DIR"] = prevSkillsDir;
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });
});
