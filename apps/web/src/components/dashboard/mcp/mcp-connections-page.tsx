"use client";

import * as React from "react";
import type { DeviceRecord } from "@myshell/contracts";
import { Blocks, Plug, Radar, Wrench } from "lucide-react";
import { useLocale } from "@/components/providers";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DiscoveredAssetsPanel } from "../discovered-assets-panel";
import { McpServerRegistrySection } from "../mcp-server-registry-section";
import { ServiceConnectionsSection } from "../service-connections-section";
import { McpToolSuiteSection } from "../mcp-tool-suite-section";
import { McpClientSnippetsCard } from "./mcp-client-snippets-card";

type HubTab = "discovery" | "connections" | "clients" | "tools";

interface McpConnectionsPageProps {
  devices: DeviceRecord[];
  onUpdated?: (() => Promise<void> | void) | undefined;
}

export function McpConnectionsPage({ devices, onUpdated }: McpConnectionsPageProps) {
  const { locale, dir } = useLocale();
  const ar = locale === "ar";
  const [tab, setTab] = React.useState<HubTab>("discovery");

  return (
    <Tabs dir={dir} value={tab} onValueChange={(v) => setTab(v as HubTab)} className="space-y-5">
      <div className="border-b border-border pb-px overflow-x-auto">
        <TabsList variant="line" className="h-10 w-full justify-start gap-2 sm:w-fit">
          <TabsTrigger value="discovery" className="min-h-[36px] px-3 whitespace-nowrap shrink-0">
            <Radar className="size-3.5" aria-hidden="true" />
            <span>{ar ? "الاكتشاف والفحوصات" : "Discovery & Health"}</span>
          </TabsTrigger>
          <TabsTrigger value="connections" className="min-h-[36px] px-3 whitespace-nowrap shrink-0">
            <Plug className="size-3.5" aria-hidden="true" />
            <span>{ar ? "الخوادم والاتصالات" : "Registry & Connections"}</span>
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

      <TabsContent value="discovery" className="space-y-5">
        <DiscoveredAssetsPanel onGatewayChanged={onUpdated} />
      </TabsContent>

      <TabsContent value="connections" className="space-y-6">
        <McpServerRegistrySection />
        <ServiceConnectionsSection devices={devices} onUpdated={onUpdated} />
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
