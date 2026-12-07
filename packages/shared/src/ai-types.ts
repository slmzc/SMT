/**
 * AI feature types — shared between server and client.
 *
 * The app supports four AI-powered features:
 * 1. Wallet Analysis — behavioral profile + strategy summary for any wallet
 * 2. Alert Summary — daily/weekly natural-language digest of monitoring events
 * 3. Trade Signal Commentary — contextual analysis when multiple wallets buy same token
 * 4. Auto-Naming — suggest readable labels for unlabeled wallets from on-chain patterns
 */

/** Which AI feature is being invoked. */
export type AiFeature = "wallet-analysis" | "alert-summary" | "trade-signals" | "auto-naming";

/** Provider-agnostic AI request. */
export interface AiRequest {
  feature: AiFeature;
  /** System prompt setting the AI's role. */
  system: string;
  /** User prompt with the data to analyze. */
  prompt: string;
  /** Max tokens for the response (default 1024). */
  maxTokens?: number;
}

/** Provider-agnostic AI response. */
export interface AiResponse {
  text: string;
  /** Which provider actually served the request. */
  provider: string;
  /** Tokens consumed (if reported by provider). */
  tokensUsed?: number;
  /** Wall-clock ms. */
  durationMs: number;
}

/** AI provider configuration stored in settings. */
export interface AiProviderConfig {
  /** Which provider: "openai" | "anthropic" | "ollama" | "none". */
  provider: string;
  /** Model name (e.g. "gpt-4o-mini", "claude-sonnet-4-20250514"). */
  model: string;
  /** API endpoint (for self-hosted / ollama). */
  baseUrl?: string;
  /** Whether this feature is enabled. */
  enabled: boolean;
}

/** Default (disabled) AI config. */
export const AI_PROVIDER_DEFAULTS: AiProviderConfig = {
  provider: "none",
  model: "",
  enabled: false,
};

// ── Wallet Analysis ──────────────────────────────────

export interface WalletAnalysisInput {
  address: string;
  chain: string;
  label?: string;
  tradeCount: number;
  winRate?: number;
  avgHoldTime?: string;
  totalPnl?: string;
  recentTokens: string[];
  lifecycleState?: string;
  clusterInfo?: string;
  relationshipCount: number;
}

export interface WalletAnalysisResult {
  /** 2-3 sentence behavioral summary. */
  summary: string;
  /** Inferred strategy type (e.g. "sniper", "swing trader", "accumulator"). */
  strategy: string;
  /** Risk level 1-5. */
  riskLevel: number;
  /** Key observations. */
  observations: string[];
}

// ── Alert Summary ────────────────────────────────────

export interface AlertSummaryInput {
  period: "daily" | "weekly";
  newSignals: number;
  dismissedSignals: number;
  activeSignals: number;
  topTokens: { symbol: string; walletCount: number }[];
  newWallets: number;
  statusChanges: { wallet: string; from: string; to: string }[];
  healthIssues: string[];
}

export interface AlertSummaryResult {
  /** Natural-language digest (2-4 paragraphs). */
  digest: string;
  /** Priority items to review. */
  actionItems: string[];
}

// ── Trade Signal Commentary ──────────────────────────

export interface TradeSignalInput {
  tokenSymbol: string;
  tokenName: string;
  walletCount: number;
  walletLabels: string[];
  windowHours: number;
  riskStatus: string;
  marketData?: {
    price?: string;
    volume24h?: string;
    liquidity?: string;
    priceChange24h?: string;
  };
}

export interface TradeSignalResult {
  /** 2-3 sentence context. */
  commentary: string;
  /** Confluence strength: "weak" | "moderate" | "strong". */
  confluence: "weak" | "moderate" | "strong";
  /** Points of concern. */
  caveats: string[];
}

// ── Auto-Naming ──────────────────────────────────────

export interface AutoNamingInput {
  address: string;
  chain: string;
  topTokensTraded: string[];
  avgTradeSize?: string;
  tradeFrequency?: string;
  knownRelationships: string[];
  fundingSource?: string;
}

export interface AutoNamingResult {
  /** Suggested label. */
  suggestedLabel: string;
  /** Why this name fits. */
  reasoning: string;
  /** Confidence 0-1. */
  confidence: number;
  /** Alternative labels. */
  alternatives: string[];
}
