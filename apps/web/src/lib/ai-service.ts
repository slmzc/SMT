import "server-only";
import type {
  AiProviderConfig, AiResponse,
  WalletAnalysisInput, WalletAnalysisResult,
  AlertSummaryInput, AlertSummaryResult,
  TradeSignalInput, TradeSignalResult,
  AutoNamingInput, AutoNamingResult,
} from "@smia/shared";
import { AI_PROVIDER_DEFAULTS } from "@smia/shared";
import { aiComplete } from "./ai-provider";
import { logger } from "./logger";

// ── Config loader ────────────────────────────────────

/** Load AI config from environment. Users can set:
 *  AI_PROVIDER=openai|anthropic|ollama|none
 *  AI_MODEL=gpt-4o-mini (etc.)
 *  AI_BASE_URL= (optional, for self-hosted)
 *  AI_ENABLED=true|false
 */
export function getAiConfig(): AiProviderConfig {
  const provider = process.env.AI_PROVIDER ?? "none";
  const model = process.env.AI_MODEL ?? "";
  const baseUrl = process.env.AI_BASE_URL;
  const enabled = process.env.AI_ENABLED === "true";
  if (!enabled) return AI_PROVIDER_DEFAULTS;
  return { provider, model, baseUrl, enabled };
}

/** Check if AI features are available. */
export function isAiEnabled(): boolean {
  return getAiConfig().enabled;
}

// ── System prompts ───────────────────────────────────

const WALLET_ANALYSIS_SYSTEM = `You are a blockchain wallet analyst for a research tool called Smart Money Radar. Analyze the wallet data provided and return a JSON object with these fields:
- summary: 2-3 sentence behavioral profile
- strategy: one of "sniper", "swing_trader", "accumulator", "day_trader", "whale", "bot", "market_maker", "unknown"
- riskLevel: 1 (conservative) to 5 (aggressive)
- observations: array of 3-5 key behavioral observations

Be factual and analytical. This is research input only — never say "profitable", "guaranteed", or make investment recommendations. Output ONLY valid JSON.`;

const ALERT_SUMMARY_SYSTEM = `You are a monitoring assistant for Smart Money Radar, a blockchain research tool. Summarize the monitoring activity into a concise briefing. Return a JSON object with:
- digest: 2-4 paragraph natural-language summary of what happened
- actionItems: array of 1-5 items that deserve review

Be concise and actionable. Never use "profitable" or "guaranteed". Output ONLY valid JSON.`;

const TRADE_SIGNAL_SYSTEM = `You are a blockchain research analyst. Multiple tracked wallets have bought the same token. Provide context about this convergence. Return a JSON object with:
- commentary: 2-3 sentence analysis of the convergence pattern
- confluence: "weak" (2 wallets), "moderate" (3-4), or "strong" (5+)
- caveats: array of 1-3 risk considerations

This is research input only — never recommend buying/selling. Never use "profitable" or "guaranteed". Output ONLY valid JSON.`;

const AUTO_NAMING_SYSTEM = `You are a blockchain address labeling assistant. Based on on-chain activity patterns, suggest a readable label for this wallet. Return a JSON object with:
- suggestedLabel: short name (2-4 words, e.g. "SOL Swing Trader", "PEPE Accumulator", "Bot #42")
- reasoning: one sentence explaining the label
- confidence: 0.0 to 1.0
- alternatives: array of 2-3 other possible labels

Base names on OBSERVED patterns only. Never guess exchange names or real identities. Output ONLY valid JSON.`;

// ── Feature implementations ──────────────────────────

function parseJson<T>(text: string): T | null {
  try {
    // Strip markdown code fences if present
    const cleaned = text.replace(/^```(?:json)?\n?/m, "").replace(/\n?```$/m, "").trim();
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

export async function analyzeWallet(input: WalletAnalysisInput): Promise<WalletAnalysisResult | null> {
  const config = getAiConfig();
  const prompt = `Analyze this wallet:
Address: ${input.address}
Chain: ${input.chain}
Label: ${input.label ?? "unlabeled"}
Total trades: ${input.tradeCount}
Win rate: ${input.winRate != null ? `${(input.winRate * 100).toFixed(1)}%` : "unknown"}
Avg hold time: ${input.avgHoldTime ?? "unknown"}
Total PnL: ${input.totalPnl ?? "unknown"}
Lifecycle state: ${input.lifecycleState ?? "unknown"}
Cluster info: ${input.clusterInfo ?? "none"}
Relationships: ${input.relationshipCount}
Recent tokens traded: ${input.recentTokens.slice(0, 10).join(", ") || "none"}`;

  const res = await aiComplete(config, { feature: "wallet-analysis", system: WALLET_ANALYSIS_SYSTEM, prompt, maxTokens: 512 });
  if (!res?.text) return null;
  return parseJson<WalletAnalysisResult>(res.text);
}

export async function summarizeAlerts(input: AlertSummaryInput): Promise<AlertSummaryResult | null> {
  const config = getAiConfig();
  const prompt = `Summarize this ${input.period} monitoring activity:
New signals: ${input.newSignals}
Dismissed: ${input.dismissedSignals}
Active: ${input.activeSignals}
Top tokens: ${input.topTokens.map((t) => `${t.symbol} (${t.walletCount} wallets)`).join(", ") || "none"}
New wallets discovered: ${input.newWallets}
Status changes: ${input.statusChanges.map((c) => `${c.wallet}: ${c.from} → ${c.to}`).join(", ") || "none"}
Health issues: ${input.healthIssues.join(", ") || "none"}`;

  const res = await aiComplete(config, { feature: "alert-summary", system: ALERT_SUMMARY_SYSTEM, prompt, maxTokens: 768 });
  if (!res?.text) return null;
  return parseJson<AlertSummaryResult>(res.text);
}

export async function commentOnSignal(input: TradeSignalInput): Promise<TradeSignalResult | null> {
  const config = getAiConfig();
  const prompt = `Multiple wallets converged on the same token:
Token: ${input.tokenSymbol} (${input.tokenName})
Wallets buying: ${input.walletCount}
Wallet labels: ${input.walletLabels.join(", ") || "unlabeled"}
Time window: ${input.windowHours}h
Token screen result: ${input.riskStatus}
${input.marketData ? `Market data:
  Price: ${input.marketData.price ?? "unknown"}
  24h Volume: ${input.marketData.volume24h ?? "unknown"}
  Liquidity: ${input.marketData.liquidity ?? "unknown"}
  24h Change: ${input.marketData.priceChange24h ?? "unknown"}` : "No market data available"}`;

  const res = await aiComplete(config, { feature: "trade-signals", system: TRADE_SIGNAL_SYSTEM, prompt, maxTokens: 512 });
  if (!res?.text) return null;
  return parseJson<TradeSignalResult>(res.text);
}

export async function suggestWalletName(input: AutoNamingInput): Promise<AutoNamingResult | null> {
  const config = getAiConfig();
  const prompt = `Suggest a label for this wallet based on its activity:
Address: ${input.address}
Chain: ${input.chain}
Top tokens traded: ${input.topTokensTraded.slice(0, 10).join(", ") || "none"}
Avg trade size: ${input.avgTradeSize ?? "unknown"}
Trade frequency: ${input.tradeFrequency ?? "unknown"}
Known relationships: ${input.knownRelationships.join(", ") || "none"}
Funding source: ${input.fundingSource ?? "unknown"}`;

  const res = await aiComplete(config, { feature: "auto-naming", system: AUTO_NAMING_SYSTEM, prompt, maxTokens: 256 });
  if (!res?.text) return null;
  return parseJson<AutoNamingResult>(res.text);
}

/** Run AI analysis and return the raw response (for action endpoints). */
export async function rawAiComplete(feature: string, system: string, prompt: string): Promise<AiResponse | null> {
  const config = getAiConfig();
  if (!config.enabled) return null;
  return aiComplete(config, { feature: feature as "wallet-analysis", system, prompt });
}
