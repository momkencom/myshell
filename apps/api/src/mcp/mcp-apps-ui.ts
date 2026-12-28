/**
 * Dual-standard interactive UI widgets for ChatGPT Apps SDK (text/html+skybridge)
 * and the open MCP Apps UI specification (text/html;profile=mcp-app).
 * All widgets use strict textContent escaping and zero external network dependencies.
 */

export interface McpUiResourceDefinition {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
  html: string;
}

const SHARED_STYLE = `
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 14px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    background: #ffffff; color: #0f172a; font-size: 13px; line-height: 1.45;
  }
  @media (prefers-color-scheme: dark) {
    body { background: #0f172a; color: #f8fafc; }
    .card { background: #1e293b; border-color: #334155; }
    .row { border-color: #334155; }
    .muted { color: #94a3b8; }
    .bar-bg { background: #334155; }
  }
  .card {
    border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px;
    background: #ffffff;
  }
  .hdr {
    display: flex; align-items: baseline; justify-content: space-between;
    gap: 8px; margin-bottom: 10px; flex-wrap: wrap;
  }
  .title { font-size: 14px; font-weight: 600; margin: 0; }
  .muted { color: #64748b; font-size: 11px; }
  .row {
    display: flex; align-items: center; justify-content: space-between;
    gap: 10px; padding: 8px 0; border-top: 1px solid #e2e8f0;
  }
  .name { font-weight: 600; font-size: 12px; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; font-size: 11px; }
  .st-ok { color: #15803d; font-weight: 600; font-size: 11px; }
  .st-warn { color: #b45309; font-weight: 600; font-size: 11px; }
  .st-fail { color: #b91c1c; font-weight: 600; font-size: 11px; }
  .bar-bg { width: 72px; height: 6px; border-radius: 999px; background: #e2e8f0; overflow: hidden; }
  .bar-fill { height: 100%; background: #0f172a; border-radius: 999px; }
  @media (prefers-color-scheme: dark) { .bar-fill { background: #e2e8f0; } }
  .btn {
    display: inline-block; margin-top: 10px; padding: 6px 12px;
    border-radius: 6px; border: 1px solid #cbd5e1;
    color: inherit; background: transparent; cursor: pointer;
    text-decoration: none; font-size: 12px; font-weight: 500;
  }
  .btn:disabled { opacity: .6; cursor: wait; }
`;

const SHARED_BRIDGE = `
  var activeRenderer = null;
  function normalizeToolOutput(payload) {
    var data = payload && payload.result && typeof payload.result === 'object' ? payload.result : payload;
    if (!data || typeof data !== 'object' || data.isError) return null;
    if (data.structuredContent && typeof data.structuredContent === 'object') return data.structuredContent;
    if (Array.isArray(data.content)) {
      var textBlock = data.content.find(function(item) {
        return item && item.type === 'text' && typeof item.text === 'string';
      });
      if (textBlock) {
        try {
          var parsed = JSON.parse(textBlock.text);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
        } catch (_) {
          // Preserve non-JSON text results for graceful fallback rendering.
        }
      }
    }
    return data;
  }
  function readData(cb) {
    activeRenderer = cb;
    function deliver(payload) {
      var normalized = normalizeToolOutput(payload);
      if (normalized && typeof normalized === 'object') cb(normalized);
    }
    if (window.openai && window.openai.toolOutput) {
      deliver(window.openai.toolOutput);
    }
    window.addEventListener('openai:set_globals', function (ev) {
      if (ev && ev.detail && ev.detail.globals && ev.detail.globals.toolOutput) {
        deliver(ev.detail.globals.toolOutput);
      }
    });
    window.addEventListener('message', function (ev) {
      if (ev.source !== window.parent) return;
      var d = ev && ev.data;
      if (!d || typeof d !== 'object') return;
      if (d.method === 'ui/notifications/tool-result' && d.params) {
        deliver(d.params);
      } else if (d.toolOutput) {
        deliver(d.toolOutput);
      }
    });
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  var rpcId = 0;
  var pendingRequests = new Map();
  function rpcNotify(method, params) {
    window.parent.postMessage({ jsonrpc: "2.0", method: method, params: params }, "*");
  }
  function rpcRequest(method, params) {
    return new Promise(function(resolve, reject) {
      var id = ++rpcId;
      var timeout = setTimeout(function() {
        pendingRequests.delete(id);
        reject(new Error("mcp-app-request-timeout"));
      }, 15000);
      pendingRequests.set(id, { resolve: resolve, reject: reject, timeout: timeout });
      window.parent.postMessage({ jsonrpc: "2.0", id: id, method: method, params: params }, "*");
    });
  }
  window.addEventListener("message", function(event) {
    if (event.source !== window.parent) return;
    var message = event.data;
    if (!message || message.jsonrpc !== "2.0" || message.id === undefined) return;
    var pending = pendingRequests.get(message.id);
    if (!pending) return;
    pendingRequests.delete(message.id);
    clearTimeout(pending.timeout);
    if (message.error) pending.reject(new Error("mcp-app-host-request-failed"));
    else pending.resolve(message.result);
  }, { passive: true });
  var bridgeFailure = "mcp-app-bridge-unavailable";
  var bridgeReady = (async function() {
    try {
      var initializeResult = await rpcRequest("ui/initialize", {
        appInfo: { name: "myshell-widget", version: "0.3.0" },
        appCapabilities: {},
        protocolVersion: "2026-01-26"
      });
      rpcNotify("ui/notifications/initialized", {});
      if (!initializeResult || !initializeResult.hostCapabilities ||
          !initializeResult.hostCapabilities.serverTools) {
        bridgeFailure = "mcp-app-server-tools-unsupported";
        return false;
      }
      return true;
    } catch (_) {
      return false;
    }
  })();
  async function callMcpTool(name, args) {
    if (!(await bridgeReady)) throw new Error(bridgeFailure);
    return await rpcRequest("tools/call", { name: name, arguments: args || {} });
  }
  function bindRefresh(buttonId, toolName, args) {
    var button = document.getElementById(buttonId);
    var status = document.getElementById("refresh-status");
    if (!button) return;
    button.addEventListener("click", async function() {
      if (button.disabled) return;
      button.disabled = true;
      button.textContent = "Refreshing…";
      if (status) status.textContent = "";
      try {
        var response = await callMcpTool(toolName, args);
        var data = normalizeToolOutput(response);
        if (!data) throw new Error("mcp-tool-call-failed");
        if (typeof activeRenderer === "function") activeRenderer(data);
        if (status) status.textContent = "Updated";
      } catch (_) {
        if (status) status.textContent = "Refresh unavailable or failed";
      } finally {
        button.disabled = false;
        button.textContent = "Refresh";
      }
    });
  }
`;

export const MYSHELL_UI_RESOURCES: McpUiResourceDefinition[] = [
  {
    uri: "ui://myshell/device-fleet.html",
    name: "MyShell Device Fleet Card",
    description: "Interactive overview card showing connected devices, live status, and resource headroom.",
    mimeType: "text/html;profile=mcp-app",
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${SHARED_STYLE}</style></head><body><div class="card"><div class="hdr"><h1 class="title">MyShell Devices</h1><span id="meta" class="muted mono">Waiting for tool output</span><button id="refresh" class="btn" type="button">Refresh</button><span id="refresh-status" class="muted" role="status" aria-live="polite"></span></div><div id="list"></div></div><script>${SHARED_BRIDGE}
readData(function(data){
  var devices = Array.isArray(data.devices) ? data.devices : (data.device ? [data.device] : []);
  var list = document.getElementById('list');
  var meta = document.getElementById('meta');
  list.textContent = '';
  meta.textContent = devices.length + (devices.length === 1 ? ' device' : ' devices');
  if (!devices.length) {
    list.appendChild(el('div','muted','No devices returned yet.'));
    return;
  }
  devices.forEach(function(d){
    var row = el('div','row');
    var left = el('div');
    left.appendChild(el('div','name', d.name || d.id || 'Device'));
    var sub = [d.platform || '', d.hostname || '', d.agentVersion ? ('v' + d.agentVersion) : ''].filter(Boolean).join(' · ');
    left.appendChild(el('div','muted mono', sub));
    var right = el('div');
    var st = String(d.status || 'offline');
    right.appendChild(el('div', st === 'online' ? 'st-ok' : (st === 'revoked' ? 'st-fail' : 'st-warn'), st));
    if (d.metrics && typeof d.metrics.cpuPercent === 'number') {
      right.appendChild(el('div','muted mono','CPU ' + Math.round(d.metrics.cpuPercent) + '% · RAM ' + Math.round(d.metrics.memoryPercent || 0) + '%'));
    }
    row.appendChild(left);
    row.appendChild(right);
    list.appendChild(row);
  });
});
bindRefresh("refresh", "myshell.list_devices", {});
</script></body></html>`,
  },
  {
    uri: "ui://myshell/discovery-review.html",
    name: "MyShell Discovery Review Card",
    description: "Approval-gated inventory card for discovered local MCP servers (HTTP & stdio), skills, and CLI tools.",
    mimeType: "text/html;profile=mcp-app",
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${SHARED_STYLE}</style></head><body><div class="card"><div class="hdr"><h1 class="title">Discovered Local Assets</h1><span id="meta" class="muted mono">Waiting for scan</span><button id="refresh" class="btn" type="button">Refresh</button><span id="refresh-status" class="muted" role="status" aria-live="polite"></span></div><div id="list"></div></div><script>${SHARED_BRIDGE}
readData(function(data){
  var assets = Array.isArray(data.assets) ? data.assets : [];
  var list = document.getElementById('list');
  var meta = document.getElementById('meta');
  list.textContent = '';
  var pending = assets.filter(function(a){ return a.status === 'pending'; }).length;
  meta.textContent = assets.length + ' total · ' + pending + ' pending review';
  if (!assets.length) {
    list.appendChild(el('div','muted','No discovered assets yet. Run myshell discover --sync on a paired device.'));
    return;
  }
  assets.slice(0, 20).forEach(function(a){
    var row = el('div','row');
    var left = el('div');
    left.appendChild(el('div','name', a.name || a.kind));
    left.appendChild(el('div','muted mono', [a.kind, a.transport || a.sourceLabel || ''].filter(Boolean).join(' · ')));
    var st = String(a.status || 'pending');
    var cls = st === 'approved' ? 'st-ok' : (st === 'rejected' ? 'st-fail' : 'st-warn');
    row.appendChild(left);
    row.appendChild(el('div', cls, st));
    list.appendChild(row);
  });
});
bindRefresh("refresh", "myshell.list_discovered_assets", {});
</script></body></html>`,
  },
  {
    uri: "ui://myshell/health-checks.html",
    name: "MyShell Scheduled Health Checks Card",
    description: "Compact diagnostics card displaying recent local agent check runs and findings.",
    mimeType: "text/html;profile=mcp-app",
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${SHARED_STYLE}</style></head><body><div class="card"><div class="hdr"><h1 class="title">Scheduled Health Checks</h1><span id="meta" class="muted mono">Waiting for results</span><button id="refresh" class="btn" type="button">Refresh</button><span id="refresh-status" class="muted" role="status" aria-live="polite"></span></div><div id="list"></div></div><script>${SHARED_BRIDGE}
readData(function(data){
  var runs = Array.isArray(data.taskRuns) ? data.taskRuns : [];
  var list = document.getElementById('list');
  var meta = document.getElementById('meta');
  list.textContent = '';
  meta.textContent = runs.length + ' recent runs';
  if (!runs.length) {
    list.appendChild(el('div','muted','No scheduled task runs recorded yet.'));
    return;
  }
  runs.slice(0, 15).forEach(function(r){
    var row = el('div','row');
    var left = el('div');
    left.appendChild(el('div','name', r.scheduleName || r.kind || 'Check'));
    left.appendChild(el('div','muted', r.summary || ''));
    var st = String(r.status || 'ok');
    var cls = st === 'ok' ? 'st-ok' : (st === 'fail' ? 'st-fail' : 'st-warn');
    row.appendChild(left);
    row.appendChild(el('div', cls + ' mono', st + (r.durationMs ? (' · ' + r.durationMs + 'ms') : '')));
    list.appendChild(row);
  });
});
bindRefresh("refresh", "myshell.list_device_task_runs", {});
</script></body></html>`,
  },
];

export const TOOL_UI_TEMPLATE_MAP: Record<string, { uri: string; invoking: string; invoked: string }> = {
  "myshell.list_devices": {
    uri: "ui://myshell/device-fleet.html",
    invoking: "Loading connected devices…",
    invoked: "Loaded connected devices",
  },
  "myshell.get_device": {
    uri: "ui://myshell/device-fleet.html",
    invoking: "Checking device status…",
    invoked: "Device status ready",
  },
  "myshell.list_discovered_assets": {
    uri: "ui://myshell/discovery-review.html",
    invoking: "Scanning discovered local MCPs, skills, and CLIs…",
    invoked: "Discovery inventory ready",
  },
  "myshell.list_device_task_runs": {
    uri: "ui://myshell/health-checks.html",
    invoking: "Loading scheduled health checks…",
    invoked: "Health checks ready",
  },
};

export function getUiResourceMeta(uri: string) {
  return {
    "openai/widgetAccessible": true,
    "openai/widgetCSP": {
      connect_domains: [] as string[],
      resource_domains: [] as string[],
    },
    ui: {
      resourceUri: uri,
    },
  };
}
