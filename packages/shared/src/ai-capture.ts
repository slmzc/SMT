/**
 * AI Auto-Capture types — shared between server and client.
 *
 * Auto-Capture automatically fetches data from configured sources,
 * passes it through AI for analysis/summarization, and stores results.
 *
 * Source types:
 * - on_chain: wallet activity, token launches, whale movements
 * - market:   price/volume anomalies, liquidity changes
 * - social:   Twitter/X mentions, Telegram signals
 * - news:     crypto news feeds, blog posts
 * - custom:   user-defined API endpoints
 */

export type CaptureSourceType = "on_chain" | "market" | "social" | "news" | "custom";
export type CaptureStatus = "pending" | "analyzed" | "dismissed" | "starred";

/** Config shape for each source type. */
export interface OnChainCaptureConfig {
  chains: string[];
  /** Watch large transfers above this USD threshold. */
  minTransferUsd?: number;
  /** Watch new token launches. */
  watchNewTokens?: boolean;
  /** Watch whale wallet movements. */
  watchWhales?: boolean;
  /** Addresses to specifically monitor. */
  addresses?: string[];
}

export interface MarketCaptureConfig {
  /** Token symbols or CoinGecko IDs. */
  tokens: string[];
  /** Alert on price change exceeding this %. */
  priceChangeThreshold?: number;
  /** Alert on volume spike multiplier. */
  volumeSpikeMultiplier?: number;
  /** Alert on liquidity drops. */
  liquidityDropThreshold?: number;
}

export interface SocialCaptureConfig {
  /** Search keywords. */
  keywords: string[];
  /** Minimum engagement score to capture. */
  minEngagement?: number;
  /** Sources: "twitter", "telegram", "discord". */
  platforms: string[];
}

export interface NewsCaptureConfig {
  /** Topic keywords. */
  topics: string[];
  /** Sources to watch (RSS feeds, news sites). */
  feedUrls?: string[];
  /** Language filter. */
  language?: string;
}

export interface CustomCaptureConfig {
  /** Endpoint URL to poll. */
  url: string;
  /** HTTP method. */
  method?: "GET" | "POST";
  /** Headers. */
  headers?: Record<string, string>;
  /** Body template (POST). */
  bodyTemplate?: string;
  /** JSONPath to extract data from response. */
  dataPath?: string;
}

export type CaptureConfig = OnChainCaptureConfig | MarketCaptureConfig | SocialCaptureConfig | NewsCaptureConfig | CustomCaptureConfig;

/** A configured capture source. */
export interface CaptureSource {
  id: string;
  name: string;
  sourceType: CaptureSourceType;
  config: CaptureConfig;
  scheduleCron: string | null;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  createdAt: string;
}

/** A captured data point with AI analysis. */
export interface CaptureEntry {
  id: string;
  sourceId: string;
  capturedAt: string;
  rawData: Record<string, unknown>;
  aiSummary: string | null;
  aiTags: string[];
  aiScore: number | null;
  status: CaptureStatus;
  metadata: Record<string, unknown>;
}

/** Stats for the capture dashboard. */
export interface CaptureStats {
  totalSources: number;
  activeSources: number;
  totalCaptures: number;
  pendingCaptures: number;
  starredCaptures: number;
  capturesLast24h: number;
}

/** Repository interface for AI captures. */
export interface AiCaptureRepository {
  listSources(): Promise<CaptureSource[]>;
  getSource(id: string): Promise<CaptureSource | null>;
  createSource(src: Omit<CaptureSource, "id" | "createdAt" | "lastRunAt" | "nextRunAt">): Promise<CaptureSource>;
  updateSource(id: string, patch: Partial<Pick<CaptureSource, "name" | "config" | "scheduleCron" | "enabled">>): Promise<void>;
  deleteSource(id: string): Promise<void>;
  markSourceRun(id: string, ranAt: string): Promise<void>;

  listCaptures(opts: { sourceId?: string; status?: CaptureStatus; limit?: number; offset?: number }): Promise<CaptureEntry[]>;
  createCapture(entry: Omit<CaptureEntry, "id">): Promise<CaptureEntry>;
  updateCaptureStatus(id: string, status: CaptureStatus): Promise<void>;
  getStats(): Promise<CaptureStats>;
}

/** Default capture configs for quick setup. */
export const CAPTURE_PRESETS: Record<string, { name: string; sourceType: CaptureSourceType; config: CaptureConfig; cron: string }> = {
  whale_tracker: {
    name: "Whale Movement Tracker",
    sourceType: "on_chain",
    config: { chains: ["solana", "ethereum"], minTransferUsd: 100_000, watchWhales: true } as OnChainCaptureConfig,
    cron: "*/30 * * * *",
  },
  new_tokens: {
    name: "New Token Launches",
    sourceType: "on_chain",
    config: { chains: ["solana"], watchNewTokens: true } as OnChainCaptureConfig,
    cron: "*/15 * * * *",
  },
  market_anomalies: {
    name: "Market Anomalies",
    sourceType: "market",
    config: { tokens: [], priceChangeThreshold: 10, volumeSpikeMultiplier: 3 } as MarketCaptureConfig,
    cron: "*/10 * * * *",
  },
  crypto_news: {
    name: "Crypto News Feed",
    sourceType: "news",
    config: { topics: ["bitcoin", "ethereum", "solana", "defi"], language: "en" } as NewsCaptureConfig,
    cron: "0 * * * *",
  },
};
