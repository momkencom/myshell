import { describe, expect, it } from "vitest";
import { executeToolkitTool, isToolkitTool, listToolkitTools } from "./index.js";

describe("@myshell/mcp-toolkit", () => {
  it("exposes 14 well-formed tool definitions with strict schemas", () => {
    const tools = listToolkitTools();
    expect(tools).toHaveLength(14);
    for (const tool of tools) {
      expect(isToolkitTool(tool.name)).toBe(true);
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.inputSchema.additionalProperties).toBe(false);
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
});
