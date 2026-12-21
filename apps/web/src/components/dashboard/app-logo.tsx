"use client";

import * as React from "react";
import {
  BookOpen,
  Boxes,
  Braces,
  Brain,
  CandlestickChart,
  Cloud,
  Code2,
  Coins,
  Cpu,
  Database,
  Flame,
  GitBranch,
  Globe,
  KeyRound,
  Landmark,
  Layers,
  LineChart,
  MessageSquare,
  Network,
  Package,
  Search,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  TrendingUp,
  Triangle,
  Zap,
} from "lucide-react";
import {
  si1password,
  siAirtable,
  siAsana,
  siBinance,
  siBrave,
  siClickhouse,
  siClickup,
  siCloudflare,
  siCoinbase,
  siCoinmarketcap,
  siConfluence,
  siCoolify,
  siDatadog,
  siDigitalocean,
  siDiscord,
  siDocker,
  siDuckdb,
  siElasticsearch,
  siElevenlabs,
  siFigma,
  siFlydotio,
  siGit,
  siGithub,
  siGitlab,
  siGmail,
  siGooglebigquery,
  siGooglecalendar,
  siGooglechrome,
  siGooglecloud,
  siGoogledrive,
  siGooglemaps,
  siGrafana,
  siHelm,
  siHubspot,
  siHuggingface,
  siJira,
  siKubernetes,
  siLinear,
  siMixpanel,
  siMongodb,
  siMysql,
  siN8n,
  siNeon,
  siNetlify,
  siNewrelic,
  siNotion,
  siObsidian,
  siOkta,
  siOllama,
  siPagerduty,
  siPaypal,
  siPerplexity,
  siPolygon,
  siPortainer,
  siPostgresql,
  siPosthog,
  siPostman,
  siPrisma,
  siPrometheus,
  siPuppeteer,
  siQdrant,
  siRailway,
  siRazorpay,
  siRedis,
  siRender,
  siReplicate,
  siResend,
  siSentry,
  siShopify,
  siSnowflake,
  siSnyk,
  siSolana,
  siSqlite,
  siStripe,
  siSupabase,
  siTelegram,
  siTerraform,
  siTodoist,
  siTradingview,
  siTrello,
  siTurso,
  siUpstash,
  siVault,
  siVercel,
  siZapier,
  siZendesk,
  type SimpleIcon,
} from "simple-icons";

const SIMPLE_ICON_MAP: Record<string, SimpleIcon> = {
  binance: siBinance,
  coinbase: siCoinbase,
  tradingview: siTradingview,
  polygon: siPolygon,
  coinmarketcap: siCoinmarketcap,
  solana: siSolana,
  stripe: siStripe,
  paypal: siPaypal,
  razorpay: siRazorpay,
  github: siGithub,
  gitlab: siGitlab,
  git: siGit,
  chrome: siGooglechrome,
  puppeteer: siPuppeteer,
  upstash: siUpstash,
  docker: siDocker,
  coolify: siCoolify,
  vercel: siVercel,
  cloudflare: siCloudflare,
  kubernetes: siKubernetes,
  helm: siHelm,
  terraform: siTerraform,
  googlecloud: siGooglecloud,
  netlify: siNetlify,
  render: siRender,
  railway: siRailway,
  digitalocean: siDigitalocean,
  flydotio: siFlydotio,
  portainer: siPortainer,
  postman: siPostman,
  snyk: siSnyk,
  n8n: siN8n,
  zapier: siZapier,
  postgres: siPostgresql,
  postgresql: siPostgresql,
  supabase: siSupabase,
  neon: siNeon,
  sqlite: siSqlite,
  mysql: siMysql,
  redis: siRedis,
  mongodb: siMongodb,
  qdrant: siQdrant,
  elasticsearch: siElasticsearch,
  clickhouse: siClickhouse,
  duckdb: siDuckdb,
  snowflake: siSnowflake,
  googlebigquery: siGooglebigquery,
  turso: siTurso,
  prisma: siPrisma,
  brave: siBrave,
  perplexity: siPerplexity,
  huggingface: siHuggingface,
  ollama: siOllama,
  elevenlabs: siElevenlabs,
  replicate: siReplicate,
  sentry: siSentry,
  grafana: siGrafana,
  datadog: siDatadog,
  prometheus: siPrometheus,
  pagerduty: siPagerduty,
  posthog: siPosthog,
  mixpanel: siMixpanel,
  newrelic: siNewrelic,
  onepassword: si1password,
  vault: siVault,
  okta: siOkta,
  discord: siDiscord,
  linear: siLinear,
  notion: siNotion,
  jira: siJira,
  confluence: siConfluence,
  figma: siFigma,
  shopify: siShopify,
  hubspot: siHubspot,
  zendesk: siZendesk,
  asana: siAsana,
  trello: siTrello,
  clickup: siClickup,
  todoist: siTodoist,
  airtable: siAirtable,
  googledrive: siGoogledrive,
  googlecalendar: siGooglecalendar,
  googlemaps: siGooglemaps,
  gmail: siGmail,
  obsidian: siObsidian,
  resend: siResend,
  telegram: siTelegram,
};

const LUCIDE_FALLBACK_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  alpaca: CandlestickChart,
  ccxt: Coins,
  kraken: CandlestickChart,
  bybit: TrendingUp,
  metatrader: CandlestickChart,
  ibkr: Landmark,
  yahoo: LineChart,
  chart: LineChart,
  landmark: Landmark,
  trending: TrendingUp,
  coingecko: Coins,
  candlestick: CandlestickChart,
  github: Code2,
  coolify: Cloud,
  docker: Boxes,
  gitlab: GitBranch,
  slack: MessageSquare,
  linear: Layers,
  notion: BookOpen,
  vercel: Triangle,
  cloudflare: Zap,
  sentry: ShieldAlert,
  discord: MessageSquare,
  grafana: LineChart,
  postgres: Database,
  database: Database,
  pinecone: Database,
  playwright: Globe,
  globe: Globe,
  aws: Cloud,
  azure: Cloud,
  heroku: Cloud,
  semgrep: ShieldCheck,
  sonarqube: ShieldCheck,
  shield: ShieldCheck,
  onepassword: KeyRound,
  terminal: Terminal,
  dbt: Database,
  flame: Flame,
  search: Search,
  brain: Brain,
  cpu: Cpu,
  langfuse: LineChart,
  apify: Globe,
  braces: Braces,
  network: Network,
  salesforce: Cloud,
  twilio: MessageSquare,
  teams: MessageSquare,
  "generic-rest": Network,
  "generic-mcp": Package,
};

function isLowLuminanceHex(hex: string): boolean {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return false;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance < 64;
}

interface AppLogoProps {
  id: string;
  name: string;
  icon?: string | undefined;
  logoUrl?: string | undefined;
  size?: "sm" | "md" | "lg" | undefined;
  className?: string | undefined;
}

export function AppLogo({
  id,
  name,
  icon,
  logoUrl,
  size = "md",
  className = "",
}: AppLogoProps) {
  const [imgFailed, setImgFailed] = React.useState(false);
  const iconKey = (icon || id).toLowerCase();
  const brandSvg = SIMPLE_ICON_MAP[iconKey] ?? SIMPLE_ICON_MAP[id.toLowerCase()];
  const FallbackIcon =
    LUCIDE_FALLBACK_ICONS[iconKey] ?? LUCIDE_FALLBACK_ICONS[id.toLowerCase()] ?? Package;

  React.useEffect(() => {
    setImgFailed(false);
  }, [logoUrl, id]);

  const boxSize =
    size === "sm" ? "size-9 rounded-lg" : size === "lg" ? "size-12 rounded-xl" : "size-10 rounded-lg";
  const svgSize = size === "sm" ? "size-4" : size === "lg" ? "size-6" : "size-5";

  if (logoUrl && /^https?:\/\//i.test(logoUrl) && !imgFailed) {
    return (
      <div
        className={`relative flex shrink-0 items-center justify-center overflow-hidden border border-border/80 bg-white dark:bg-zinc-900 ${boxSize} ${className}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={logoUrl}
          alt={name}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="size-full object-cover"
        />
      </div>
    );
  }

  if (brandSvg) {
    const darkInk = isLowLuminanceHex(brandSvg.hex);
    return (
      <div
        className={`flex shrink-0 items-center justify-center border border-border/80 bg-muted/40 ${boxSize} ${className}`}
      >
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className={`${svgSize} ${darkInk ? "text-foreground" : ""}`}
          style={darkInk ? { fill: "currentColor" } : { fill: `#${brandSvg.hex}` }}
        >
          <path d={brandSvg.path} />
        </svg>
      </div>
    );
  }

  return (
    <div
      className={`flex shrink-0 items-center justify-center border border-border/80 bg-muted/40 ${boxSize} ${className}`}
    >
      <FallbackIcon className={`${svgSize} text-foreground`} aria-hidden="true" />
    </div>
  );
}
