"use client";

import * as React from "react";
import type { DeviceRecord } from "@myshell/contracts";
import { Blocks, Layers, Radar, Route, ShieldCheck, Wrench } from "lucide-react";
import { useLocale } from "@/components/providers";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DiscoveredAssetsPanel } from "../discovered-assets-panel";
import { McpToolSuiteSection } from "../mcp-tool-suite-section";
import { McpClientSnippetsCard } from "./mcp-client-snippets-card";
import { McpFirewallPanel } from "./mcp-firewall-panel";
import { McpGatewaysPanel } from "./mcp-gateways-panel";
import { UnifiedConnectionsTable } from "./unified-connections-table";

type HubTab = "unified" | "gateways" | "firewall" | "discovery" | "clients" | "tools";

interface McpConnectionsPageProps {
  devices: DeviceRecord[];
  onUpdated?: (() => Promise<void> | void) | undefined;
}

export function McpConnectionsPage({ devices, onUpdated }: McpConnectionsPageProps) {
  const { locale, dir } = useLocale();
  const ar = locale === "ar";
  const [tab, setTab] = React.useState<HubTab>("unified");

  return (
    <Tabs dir={dir} value={tab} onValueChange={(v) => setTab(v as HubTab)} className="space-y-5">
      <div className="border-b border-border pb-px overflow-x-auto">
        <TabsList variant="line" className="h-10 w-full justify-start gap-2 sm:w-fit">
          <TabsTrigger value="unified" className="min-h-[36px] px-3 whitespace-nowrap shrink-0">
            <Layers className="size-3.5" aria-hidden="true" />
            <span>{ar ? "القائمة الموحدة" : "Unified List"}</span>
          </TabsTrigger>
          <TabsTrigger value="gateways" className="min-h-[36px] px-3 whitespace-nowrap shrink-0">
            <Route className="size-3.5" aria-hidden="true" />
            <span>{ar ? "البوابات والموجّه" : "Gateways & Router"}</span>
          </TabsTrigger>
          <TabsTrigger value="firewall" className="min-h-[36px] px-3 whitespace-nowrap shrink-0">
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            <span>{ar ? "جدار الحماية" : "Firewall & Guard"}</span>
          </TabsTrigger>
          <TabsTrigger value="discovery" className="min-h-[36px] px-3 whitespace-nowrap shrink-0">
            <Radar className="size-3.5" aria-hidden="true" />
            <span>{ar ? "الاكتشاف والفحوصات" : "Discovery & Health"}</span>
          </TabsTrigger>
          <TabsTrigger value="clients" className="min-h-[36px] px-3 whitespace-nowrap shrink-0">
            <Blocks className="size-3.5" aria-hidden="true" />
            <span>{ar ? "إعداد العملاء وحزمة OpenAI" : "Client Setup & Plugin Pack"}</span>
          </TabsTrigger>
          <TabsTrigger value="tools" className="min-h-[36px] px-3 whitespace-nowrap shrink-0">
            <Wrench className="size-3.5" aria-hidden="true" />
            <span>{ar ? "مجموعة الأدوات والتنفيذ" : "MCP Tool Suite"}</span>
          </TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="unified" className="space-y-5">
        <UnifiedConnectionsTable />
      </TabsContent>

      <TabsContent value="gateways" className="space-y-5">
        <McpGatewaysPanel onUpdated={onUpdated} />
      </TabsContent>

      <TabsContent value="firewall" className="space-y-5">
        <McpFirewallPanel />
      </TabsContent>

      <TabsContent value="discovery" className="space-y-5">
        <DiscoveredAssetsPanel onGatewayChanged={onUpdated} />
      </TabsContent>

      <TabsContent value="clients" className="space-y-5">
        <McpClientSnippetsCard />
      </TabsContent>

      <TabsContent value="tools" className="space-y-5">
        <McpToolSuiteSection devices={devices} />
      </TabsContent>
    </Tabs>
  );
}
