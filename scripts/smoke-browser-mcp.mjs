const endpoint = process.env.BROWSER_MCP_URL ?? "http://127.0.0.1:8931/mcp";
const timeoutMs = 5_000;
const protocolVersion = "2025-03-26";

async function rpc(id, method, params, sessionId) {
  const headers = {
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
    Host: "localhost:8931",
    "MCP-Protocol-Version": protocolVersion,
  };
  if (sessionId) headers["MCP-Session-Id"] = sessionId;

  const response = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Browser MCP ${method} failed: HTTP ${response.status}: ${text.slice(0, 300)}`);
  }

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    const dataLine = text.split(/\r?\n/).find((line) => line.startsWith("data:"));
    if (!dataLine) throw new Error(`Browser MCP ${method} returned neither JSON nor an MCP event: ${text.slice(0, 300)}`);
    payload = JSON.parse(dataLine.slice(5).trim());
  }
  if (payload.error) throw new Error(`Browser MCP ${method} RPC error: ${JSON.stringify(payload.error)}`);
  return { payload, sessionId: response.headers.get("mcp-session-id") ?? sessionId };
}

const initialized = await rpc(1, "initialize", {
  protocolVersion,
  capabilities: {},
  clientInfo: { name: "myshell-container-healthcheck", version: "1.0.0" },
});
if (initialized.payload.result?.protocolVersion !== protocolVersion) {
  throw new Error("Browser MCP initialize response did not negotiate the requested protocol version.");
}

const sessionId = initialized.sessionId;
const listed = await rpc(2, "tools/list", {}, sessionId);
if (!Array.isArray(listed.payload.result?.tools)) {
  throw new Error("Browser MCP tools/list did not return a tools array.");
}
console.log(`Browser MCP protocol ready; discovered ${listed.payload.result.tools.length} tools.`);
