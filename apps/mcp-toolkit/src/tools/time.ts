import type { ToolkitToolDefinition, ToolkitToolResult } from "./security.js";

export const TIME_TOOL_DEFINITIONS: ToolkitToolDefinition[] = [
  {
    name: "ops_cron_explain",
    description:
      "Parse a 5-field cron expression (minute hour day-of-month month day-of-week) and compute the next 1-10 UTC run timestamps.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["expression"],
      properties: {
        expression: { type: "string", minLength: 5, maxLength: 100 },
        count: { type: "integer", minimum: 1, maximum: 10, description: "Defaults to 5" },
      },
    },
  },
  {
    name: "ops_time_convert",
    description:
      "Convert between ISO 8601, Unix seconds, Unix milliseconds, and a named IANA timezone (or return current UTC time).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        input: {
          type: "string",
          maxLength: 80,
          description: "ISO timestamp or Unix epoch integer (defaults to current time)",
        },
        timezone: {
          type: "string",
          maxLength: 64,
          description: "IANA timezone name such as UTC, Asia/Riyadh, America/New_York",
        },
      },
    },
  },
];

function checkAllowedKeys(args: Record<string, unknown>, allowed: string[]): string | null {
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) return `Unexpected argument '${key}'`;
  }
  return null;
}

function parseCronField(field: string, min: number, max: number): Set<number> | null {
  const result = new Set<number>();
  for (const part of field.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) return null;
    const [rangeRaw, stepRaw] = trimmed.split("/");
    const step = stepRaw === undefined ? 1 : Number(stepRaw);
    if (!Number.isInteger(step) || step < 1 || step > max - min + 1) return null;
    if (!rangeRaw) return null;

    let start = min;
    let end = max;
    if (rangeRaw !== "*") {
      if (rangeRaw.includes("-")) {
        const [a, b] = rangeRaw.split("-");
        start = Number(a);
        end = Number(b);
      } else {
        start = Number(rangeRaw);
        end = stepRaw === undefined ? start : max;
      }
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < min || end > max || start > end) {
        return null;
      }
    }
    for (let v = start; v <= end; v += step) result.add(v);
  }
  return result.size > 0 ? result : null;
}

export function executeTimeTool(name: string, args: Record<string, unknown>): ToolkitToolResult | null {
  if (name === "ops_cron_explain") {
    const err = checkAllowedKeys(args, ["expression", "count"]);
    if (err || typeof args["expression"] !== "string") {
      return { ok: false, isError: true, text: err ?? "Invalid 'expression' argument for ops_cron_explain" };
    }
    const fields = args["expression"].trim().split(/\s+/);
    if (fields.length !== 5) {
      return { ok: false, isError: true, text: "Cron expression must have exactly 5 whitespace-separated fields" };
    }
    const minutes = parseCronField(fields[0]!, 0, 59);
    const hours = parseCronField(fields[1]!, 0, 23);
    const doms = parseCronField(fields[2]!, 1, 31);
    const months = parseCronField(fields[3]!, 1, 12);
    const dows = parseCronField(fields[4]!, 0, 6);
    if (!minutes || !hours || !doms || !months || !dows) {
      return { ok: false, isError: true, text: "Invalid numeric range or step in cron expression" };
    }

    const count =
      typeof args["count"] === "number" ? Math.min(10, Math.max(1, Math.trunc(args["count"]))) : 5;
    const nextRunsUtc: string[] = [];
    const cursor = new Date();
    cursor.setUTCSeconds(0, 0);
    cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);

    const limitIterations = 525_600 * 2; // up to 2 years of minutes
    let iterations = 0;
    while (nextRunsUtc.length < count && iterations < limitIterations) {
      iterations += 1;
      if (!months.has(cursor.getUTCMonth() + 1)) {
        cursor.setUTCMonth(cursor.getUTCMonth() + 1, 1);
        cursor.setUTCHours(0, 0, 0, 0);
        continue;
      }
      if (!doms.has(cursor.getUTCDate()) || !dows.has(cursor.getUTCDay())) {
        cursor.setUTCDate(cursor.getUTCDate() + 1);
        cursor.setUTCHours(0, 0, 0, 0);
        continue;
      }
      if (!hours.has(cursor.getUTCHours())) {
        cursor.setUTCHours(cursor.getUTCHours() + 1, 0, 0, 0);
        continue;
      }
      if (minutes.has(cursor.getUTCMinutes())) {
        nextRunsUtc.push(cursor.toISOString());
      }
      cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);
    }

    return {
      ok: true,
      text: JSON.stringify(
        {
          expression: fields.join(" "),
          timezone: "UTC",
          summary: {
            minutes: [...minutes].sort((a, b) => a - b).slice(0, 12),
            hours: [...hours].sort((a, b) => a - b).slice(0, 12),
            dayOfMonth: fields[2],
            month: fields[3],
            dayOfWeek: fields[4],
          },
          nextRunsUtc,
        },
        null,
        2,
      ),
    };
  }

  if (name === "ops_time_convert") {
    const err = checkAllowedKeys(args, ["input", "timezone"]);
    if (err) return { ok: false, isError: true, text: err };
    let date: Date;
    if (typeof args["input"] === "string" && args["input"].trim()) {
      const raw = args["input"].trim();
      if (/^-?\d{10,13}$/.test(raw)) {
        const num = Number(raw);
        date = new Date(raw.length <= 10 ? num * 1000 : num);
      } else {
        date = new Date(raw);
      }
    } else {
      date = new Date();
    }
    if (Number.isNaN(date.getTime())) {
      return { ok: false, isError: true, text: "Invalid date or Unix timestamp input" };
    }
    const timezone =
      typeof args["timezone"] === "string" && args["timezone"].trim() ? args["timezone"].trim() : "UTC";
    let localized: string;
    try {
      localized = new Intl.DateTimeFormat("en-US", {
        timeZone: timezone,
        dateStyle: "full",
        timeStyle: "long",
      }).format(date);
    } catch {
      return { ok: false, isError: true, text: `Invalid IANA timezone '${timezone}'` };
    }
    return {
      ok: true,
      text: JSON.stringify(
        {
          isoUtc: date.toISOString(),
          unixSeconds: Math.floor(date.getTime() / 1000),
          unixMilliseconds: date.getTime(),
          timezone,
          localized,
        },
        null,
        2,
      ),
    };
  }

  return null;
}
