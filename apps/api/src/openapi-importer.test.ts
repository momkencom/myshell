import { describe, expect, it } from "vitest";
import { importOpenApiSpec, parseOpenApiDocument } from "./services/openapi-importer.js";

describe("OpenAPI & Swagger importer", () => {
  it("parses OpenAPI 3.0 JSON, infers risk levels, and builds parameter schema", () => {
    const spec = parseOpenApiDocument({
      openapi: "3.0.3",
      info: { title: "Orders API", version: "2.1.0", description: "Manage orders" },
      servers: [{ url: "https://api.orders.example.com/" }],
      paths: {
        "/orders/{orderId}": {
          parameters: [{ name: "orderId", in: "path", required: true, schema: { type: "string" } }],
          get: { operationId: "getOrder", summary: "Fetch an order" },
          delete: { operationId: "deleteOrder", summary: "Delete an order" },
        },
        "/orders": {
          post: {
            operationId: "createOrder",
            summary: "Create order",
            requestBody: {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["sku"],
                    properties: {
                      sku: { type: "string", description: "Product SKU" },
                      qty: { type: "integer" },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    expect(spec.name).toBe("Orders API");
    expect(spec.baseUrl).toBe("https://api.orders.example.com");
    expect(spec.sourceSpecVersion).toBe("3.0.3");
    expect(spec.tools).toHaveLength(3);

    const getTool = spec.tools.find((t) => t.name === "getorder");
    const delTool = spec.tools.find((t) => t.name === "deleteorder");
    const postTool = spec.tools.find((t) => t.name === "createorder");

    expect(getTool?.riskLevel).toBe("read");
    expect(getTool?.parametersSchemaJson["required"]).toEqual(["orderId"]);
    expect(delTool?.riskLevel).toBe("destructive");
    expect(postTool?.riskLevel).toBe("write");
    expect(postTool?.parametersSchemaJson["required"]).toEqual(["sku"]);
  });

  it("parses Swagger 2.0 JSON and constructs baseUrl from schemes/host/basePath", () => {
    const spec = parseOpenApiDocument({
      swagger: "2.0",
      info: { title: "Legacy CRM", version: "1.0" },
      schemes: ["http", "https"],
      host: "crm.example.com",
      basePath: "/v2/",
      paths: {
        "/contacts": {
          get: { summary: "List contacts", parameters: [{ name: "limit", in: "query", type: "integer" }] },
        },
      },
    });

    expect(spec.baseUrl).toBe("https://crm.example.com/v2");
    expect(spec.tools[0]?.method).toBe("GET");
    expect(spec.tools[0]?.riskLevel).toBe("read");
  });

  it("rejects HTTP URLs and private/loopback hosts for SSRF protection", async () => {
    await expect(importOpenApiSpec({ url: "http://example.com/openapi.json" })).rejects.toThrow(
      "openapi-url-must-be-https",
    );
    await expect(importOpenApiSpec({ url: "https://127.0.0.1/openapi.json" })).rejects.toThrow(
      "private-host-requires-device-tunnel",
    );
    await expect(importOpenApiSpec({ url: "https://169.254.169.254/latest/meta-data/" })).rejects.toThrow(
      "metadata-host-blocked",
    );
  });

  it("rejects invalid JSON and unsupported versions", () => {
    expect(() => parseOpenApiDocument("{not-json")).toThrow("openapi-invalid-json");
    expect(() => parseOpenApiDocument({ openapi: "1.0.0", paths: {} })).toThrow(
      "openapi-unsupported-version",
    );
  });
});
