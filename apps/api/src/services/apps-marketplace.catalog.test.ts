import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "myshell-catalog-test-"));
process.env["SQLITE_PATH"] = join(directory, "catalog-test.sqlite");

await import("@myshell/database");

const { APP_MARKETPLACE } = await import("./apps-marketplace.catalog.js");
const { ensureOfficialMarketplaceCatalogSeeded } = await import("./marketplace-seed.js");
const { getUnifiedAppActions, getUnifiedMarketplaceApps } = await import("./dynamic-marketplace.js");

afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe("apps-marketplace catalog & seeding", () => {
  it("contains at least 100 unique GitHub MCP & integration apps with official logos and trading servers", () => {
    expect(APP_MARKETPLACE.length).toBeGreaterThanOrEqual(100);

    const uniqueIds = new Set(APP_MARKETPLACE.map((item) => item.id));
    expect(uniqueIds.size).toBe(APP_MARKETPLACE.length);

    const tradingApps = APP_MARKETPLACE.filter((item) => item.category === "trading-finance");
    expect(tradingApps.length).toBeGreaterThanOrEqual(20);
    expect(tradingApps.some((a) => a.id === "alpaca-mcp")).toBe(true);
    expect(tradingApps.some((a) => a.id === "ccxt-mcp")).toBe(true);
    expect(tradingApps.some((a) => a.id === "binance-mcp")).toBe(true);
    expect(tradingApps.some((a) => a.id === "tradingview-mcp")).toBe(true);

    for (const app of APP_MARKETPLACE) {
      expect(app.logoUrl, `${app.id} missing logoUrl`).toMatch(/^https:\/\//);
      expect(app.sourceRepo, `${app.id} missing sourceRepo`).toMatch(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
      expect(app.protocols.length).toBeGreaterThan(0);
    }
  });

  it("seeds 100+ official apps into SQLite with synthesized MCP tools and logoUrl/sourceRepo metadata", () => {
    ensureOfficialMarketplaceCatalogSeeded(true);

    const apps = getUnifiedMarketplaceApps();
    expect(apps.length).toBeGreaterThanOrEqual(100);

    const alpaca = apps.find((a) => a.id === "alpaca-mcp");
    expect(alpaca).toBeDefined();
    expect(alpaca?.logoUrl).toMatch(/^https:\/\//);
    expect(alpaca?.sourceRepo).toBe("alpacahq/alpaca-mcp-server");

    const alpacaActions = getUnifiedAppActions("alpaca-mcp");
    expect(alpacaActions.length).toBeGreaterThanOrEqual(2);
    expect(alpacaActions.some((a) => a.id.endsWith(".tools.list"))).toBe(true);
    expect(alpacaActions.some((a) => a.id.endsWith(".tools.call"))).toBe(true);
  });
});
