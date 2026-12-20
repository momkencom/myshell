export interface McpArgumentValidation { valid: boolean; issues: string[]; }
type Schema = { type?: string | string[]; properties?: Record<string, unknown>; required?: string[]; additionalProperties?: boolean; enum?: unknown[]; minLength?: number; maxLength?: number; minimum?: number; maximum?: number; items?: unknown; };
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function matchesType(value: unknown, type: Schema["type"]): boolean {
  if (!type) return true;
  return (Array.isArray(type) ? type : [type]).some((candidate) => {
    switch (candidate) {
      case "object": return isRecord(value);
      case "array": return Array.isArray(value);
      case "string": return typeof value === "string";
      case "integer": return typeof value === "number" && Number.isInteger(value);
      case "number": return typeof value === "number" && Number.isFinite(value);
      case "boolean": return typeof value === "boolean";
      case "null": return value === null;
      default: return true;
    }
  });
}
/** Validate the JSON Schema subset used by MCP tool input schemas. */
export function validateMcpArguments(schemaValue: unknown, args: Record<string, unknown>): McpArgumentValidation {
  const issues: string[] = [];
  const visit = (schemaInput: unknown, value: unknown, path: string): void => {
    if (!isRecord(schemaInput)) return;
    const schema = schemaInput as Schema;
    if (!matchesType(value, schema.type)) {
      issues.push(`${path}: expected ${Array.isArray(schema.type) ? schema.type.join(" or ") : schema.type}`);
      return;
    }
    if (Array.isArray(schema.enum) && !schema.enum.some((entry) => Object.is(entry, value))) issues.push(`${path}: value is not in the allowed set`);
    if (typeof value === "string") {
      if (typeof schema.minLength === "number" && value.length < schema.minLength) issues.push(`${path}: must contain at least ${schema.minLength} characters`);
      if (typeof schema.maxLength === "number" && value.length > schema.maxLength) issues.push(`${path}: must contain at most ${schema.maxLength} characters`);
    }
    if (typeof value === "number") {
      if (typeof schema.minimum === "number" && value < schema.minimum) issues.push(`${path}: is below minimum`);
      if (typeof schema.maximum === "number" && value > schema.maximum) issues.push(`${path}: is above maximum`);
    }
    if (Array.isArray(value) && schema.items) value.forEach((item, index) => visit(schema.items, item, `${path}[${index}]`));
    if (isRecord(value) && schema.properties) {
      for (const key of schema.required ?? []) if (!(key in value)) issues.push(`${path}.${key}: is required`);
      if (schema.additionalProperties === false) {
        for (const key of Object.keys(value)) if (!(key in schema.properties)) issues.push(`${path}.${key}: is not allowed`);
      }
      for (const [key, childSchema] of Object.entries(schema.properties)) if (key in value) visit(childSchema, value[key], `${path}.${key}`);
    }
  };
  visit(schemaValue, args, "arguments");
  return { valid: issues.length === 0, issues };
}
