import { validateServiceEndpointUrl } from "../proxy-security.js";
import { fetchDirectService } from "../proxy-transport.js";

const MAX_OPENAPI_BYTES = 1024 * 1024;
const MAX_IMPORTED_TOOLS = 50;
const SUPPORTED_METHODS = new Set(["get", "post", "put", "patch", "delete"]);

export interface ImportedOpenApiTool {
  name: string;
  description: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  riskLevel: "read" | "write" | "destructive";
  parametersSchemaJson: Record<string, unknown>;
}

export interface ImportedOpenApiSpec {
  name: string;
  description: string;
  baseUrl: string;
  version: string;
  sourceSpecVersion: string;
  tools: ImportedOpenApiTool[];
  truncatedTools: boolean;
}

function sanitizeToolName(raw: string, method: string, path: string): string {
  const base = raw.trim() || `${method}_${path.replace(/\{([^}]+)\}/g, "$1")}`;
  const cleaned = base
    .replace(/[^a-zA-Z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .toLowerCase();
  return (cleaned || `${method.toLowerCase()}_endpoint`).slice(0, 64);
}

function inferRiskLevel(method: string): "read" | "write" | "destructive" {
  const upper = method.toUpperCase();
  if (upper === "GET") return "read";
  if (upper === "DELETE") return "destructive";
  return "write";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function extractBaseUrl(doc: Record<string, unknown>, fallbackUrl?: string): string {
  // OpenAPI 3.x: servers[0].url
  if (Array.isArray(doc["servers"]) && doc["servers"].length > 0) {
    const first = asRecord(doc["servers"][0]);
    if (typeof first?.["url"] === "string" && first["url"].trim()) {
      const candidate = first["url"].trim();
      if (/^https?:\/\//i.test(candidate)) return candidate.replace(/\/$/, "");
      if (fallbackUrl && candidate.startsWith("/")) {
        try {
          return new URL(candidate, fallbackUrl).toString().replace(/\/$/, "");
        } catch {
          // fall through
        }
      }
    }
  }

  // Swagger 2.0: schemes + host + basePath
  const host = typeof doc["host"] === "string" ? doc["host"].trim() : "";
  if (host) {
    const schemes = Array.isArray(doc["schemes"])
      ? doc["schemes"].filter((s): s is string => s === "https" || s === "http")
      : [];
    const scheme = schemes.includes("https") ? "https" : schemes[0] ?? "https";
    const basePath = typeof doc["basePath"] === "string" ? doc["basePath"].trim() : "";
    const normalizedPath = basePath && !basePath.startsWith("/") ? `/${basePath}` : basePath;
    return `${scheme}://${host}${normalizedPath}`.replace(/\/$/, "");
  }

  if (fallbackUrl) {
    try {
      return new URL(fallbackUrl).origin;
    } catch {
      return "";
    }
  }
  return "";
}

function buildParametersSchema(
  op: Record<string, unknown>,
  pathItem: Record<string, unknown>,
): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required = new Set<string>();

  const mergedParams = [
    ...(Array.isArray(pathItem["parameters"]) ? pathItem["parameters"] : []),
    ...(Array.isArray(op["parameters"]) ? op["parameters"] : []),
  ];

  for (const rawParam of mergedParams) {
    const param = asRecord(rawParam);
    if (!param) continue;
    const paramName = typeof param["name"] === "string" ? param["name"].trim() : "";
    if (!paramName) continue;
    const paramSchema = asRecord(param["schema"]);
    const type =
      typeof paramSchema?.["type"] === "string"
        ? paramSchema["type"]
        : typeof param["type"] === "string"
          ? param["type"]
          : "string";
    properties[paramName] = {
      type,
      ...(typeof param["description"] === "string" ? { description: param["description"].slice(0, 240) } : {}),
    };
    if (param["required"] === true || param["in"] === "path") {
      required.add(paramName);
    }
  }

  // OpenAPI 3.x requestBody JSON properties
  const requestBody = asRecord(op["requestBody"]);
  const content = asRecord(requestBody?.["content"]);
  const jsonContent = asRecord(content?.["application/json"]);
  const bodySchema = asRecord(jsonContent?.["schema"]);
  const bodyProps = asRecord(bodySchema?.["properties"]);
  if (bodyProps) {
    for (const [key, value] of Object.entries(bodyProps)) {
      if (!key || properties[key]) continue;
      const propRec = asRecord(value);
      properties[key] = {
        type: typeof propRec?.["type"] === "string" ? propRec["type"] : "string",
        ...(typeof propRec?.["description"] === "string"
          ? { description: propRec["description"].slice(0, 240) }
          : {}),
      };
    }
    if (Array.isArray(bodySchema?.["required"])) {
      for (const reqKey of bodySchema["required"]) {
        if (typeof reqKey === "string" && reqKey.trim()) required.add(reqKey.trim());
      }
    }
  }

  const schema: Record<string, unknown> = {
    type: "object",
    properties,
  };
  if (required.size > 0) {
    schema["required"] = [...required];
  }
  return schema;
}

export function parseOpenApiDocument(
  rawSpec: string | Record<string, unknown>,
  fallbackUrl?: string,
): ImportedOpenApiSpec {
  let parsed: unknown = rawSpec;
  if (typeof rawSpec === "string") {
    const trimmed = rawSpec.trim();
    if (!trimmed) throw new Error("openapi-spec-empty");
    if (trimmed.length > MAX_OPENAPI_BYTES) throw new Error("openapi-spec-too-large");
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error("openapi-invalid-json");
    }
  }

  const doc = asRecord(parsed);
  if (!doc) throw new Error("openapi-invalid-object");

  const openApiVersion =
    typeof doc["openapi"] === "string"
      ? doc["openapi"].trim()
      : typeof doc["swagger"] === "string"
        ? doc["swagger"].trim()
        : "";
  if (!openApiVersion || (!openApiVersion.startsWith("3.") && !openApiVersion.startsWith("2."))) {
    throw new Error("openapi-unsupported-version");
  }

  const paths = asRecord(doc["paths"]);
  if (!paths) throw new Error("openapi-missing-paths");

  const info = asRecord(doc["info"]);
  const name = typeof info?.["title"] === "string" ? info["title"].trim().slice(0, 120) : "Imported API";
  const description =
    typeof info?.["description"] === "string" ? info["description"].trim().slice(0, 400) : "";
  const version = typeof info?.["version"] === "string" ? info["version"].trim().slice(0, 32) : "1.0.0";
  const baseUrl = extractBaseUrl(doc, fallbackUrl);

  const tools: ImportedOpenApiTool[] = [];
  const usedNames = new Set<string>();
  let truncatedTools = false;

  for (const [rawPath, rawPathItem] of Object.entries(paths)) {
    const path = rawPath.trim();
    if (!path.startsWith("/") || /[\u0000-\u001f\u007f\\]/.test(path)) continue;
    const pathItem = asRecord(rawPathItem);
    if (!pathItem) continue;

    for (const [rawMethod, rawOp] of Object.entries(pathItem)) {
      const lowerMethod = rawMethod.toLowerCase();
      if (!SUPPORTED_METHODS.has(lowerMethod)) continue;
      const op = asRecord(rawOp);
      if (!op) continue;

      if (tools.length >= MAX_IMPORTED_TOOLS) {
        truncatedTools = true;
        break;
      }

      const method = lowerMethod.toUpperCase() as ImportedOpenApiTool["method"];
      const opId = typeof op["operationId"] === "string" ? op["operationId"] : "";
      let toolName = sanitizeToolName(opId, method, path);
      let suffix = 2;
      while (usedNames.has(toolName)) {
        toolName = `${sanitizeToolName(opId, method, path).slice(0, 58)}_${suffix}`;
        suffix += 1;
      }
      usedNames.add(toolName);

      const summary =
        typeof op["summary"] === "string" && op["summary"].trim()
          ? op["summary"].trim()
          : typeof op["description"] === "string" && op["description"].trim()
            ? op["description"].trim()
            : `${method} ${path}`;

      tools.push({
        name: toolName,
        description: summary.slice(0, 280),
        method,
        path,
        riskLevel: inferRiskLevel(method),
        parametersSchemaJson: buildParametersSchema(op, pathItem),
      });
    }
    if (truncatedTools) break;
  }

  if (tools.length === 0) {
    throw new Error("openapi-no-operations-found");
  }

  return {
    name,
    description,
    baseUrl,
    version,
    sourceSpecVersion: openApiVersion,
    tools,
    truncatedTools,
  };
}

export async function importOpenApiSpec(input: {
  url?: string;
  spec?: string | Record<string, unknown>;
}): Promise<ImportedOpenApiSpec> {
  if (typeof input.url === "string" && input.url.trim()) {
    const rawUrl = input.url.trim();
    const check = validateServiceEndpointUrl(rawUrl, "direct-http");
    if (!check.ok) {
      throw new Error(check.error);
    }
    if (check.url.protocol !== "https:") {
      throw new Error("openapi-url-must-be-https");
    }

    const { response, truncated } = await fetchDirectService(check.url.toString(), {
      method: "GET",
      headers: { Accept: "application/json, application/openapi+json;q=0.9, */*;q=0.5" },
      signal: AbortSignal.timeout(10_000),
      maxResponseBytes: MAX_OPENAPI_BYTES,
    });
    if (truncated) {
      throw new Error("openapi-spec-too-large");
    }
    if (!response.ok) {
      throw new Error(`openapi-fetch-failed-${response.status}`);
    }
    const text = await response.text();
    return parseOpenApiDocument(text, check.url.toString());
  }

  if (input.spec !== undefined) {
    return parseOpenApiDocument(input.spec);
  }

  throw new Error("openapi-url-or-spec-required");
}
