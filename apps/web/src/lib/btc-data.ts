import "server-only";
import { logger } from "./logger";

/**
 * BTC market data — CoinGecko (keyless, cloud-friendly) + Alternative.me.
 *
 * Both Binance and Bybit block US datacenter IPs (HTTP 451/403).
 * CoinGecko and Alternative.me work from any cloud server, no API key needed.
 *
 * CoinGecko endpoints (keyless, ~5 req/min shared):
 *   - /coins/bitcoin/ohlc          — OHLC candles (30 days)
 *   - /coins/bitcoin/market_chart   — price + volume time series
 *   - /derivatives                  — derivatives tickers (all exchanges)
 *
 * Alternative.me:
 *   - /fng/?limit=30                — Fear & Greed Index (30 days)
 */

const CG = "https://api.coingecko.com/api/v3";
const ALT = "https://api.alternative.me";
const CACHE_TTL_MS = 5 * 60_000; // 5 min

interface CacheEntry<T> { at: number; value: T }
const cache: Map<string, CacheEntry<unknown>> =
  (globalThis as Record<string, unknown>).__btcDataCache as Map<string, CacheEntry<unknown>>
  ?? ((globalThis as Record<string, unknown>).__btcDataCache = new Map());

/** Collected fetch errors for the current request */
let _lastErrors: string[] = [];
export function getLastErrors(): string[] { return _lastErrors; }
export function clearErrors(): void { _lastErrors = []; }

async function apiFetch<T>(url: string, label: string): Promise<T | null> {
  const hit = cache.get(url) as CacheEntry<T> | undefined;
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "SMIA/1.0" },
      cache: "no-store",
    });
    if (!res.ok) {
      const msg = `${label} → HTTP ${res.status}`;
      logger.warn("btc-data fetch failed", { status: res.status, label });
      _lastErrors.push(msg);
      return null;
    }
    const body = (await res.json()) as T;
    if (cache.size > 500) cache.clear();
    cache.set(url, { at: Date.now(), value: body });
    return body;
  } catch (e) {
    const msg = `${label} → ${e instanceof Error ? e.message : String(e)}`;
    logger.warn("btc-data fetch error", { error: msg, label });
    _lastErrors.push(msg);
    return null;
  }
}

// ── Types ──

export interface OhlcCandle {
  t: number; o: number; h: number; l: number; c: number; v?: number;
}

export interface FearGreedItem {
  t: number;
  value: number;
  label: string;
}

export interface VolumeItem {
  t: number;
  volume: number;
}

export interface ExchangeDerivative {
  exchange: string;
  symbol: string;
  price: number;
  fundingRate: number;
  openInterest: number;
  volume24h: number;
  priceChange24hPct: number;
}

export interface BtcAnalysis {
  currentPrice: number | null;
  priceChange24h: number | null;
  priceChange24hPct: number | null;
  totalOi: number | null;
  avgFundingRate: number | null;
  totalVolume24h: number | null;
  fearGreed: number | null;
  fearGreedLabel: string | null;
  signal: "bullish" | "bearish" | "neutral";
  signalScore: number;
  signalReasons: string[];
}

// ── Data fetching ──

/** BTC OHLC candles from CoinGecko (up to 30 days on free tier) */
export async function getBtcPriceHistory(days = 30): Promise<OhlcCandle[]> {
  const url = `${CG}/coins/bitcoin/ohlc?vs_currency=usd&days=${days}`;
  const data = await apiFetch<number[][]>(url, "CoinGecko OHLC");
  if (!data?.length) return [];
  return data.map((c) => ({
    t: c[0]!,
    o: c[1]!,
    h: c[2]!,
    l: c[3]!,
    c: c[4]!,
  }));
}

/** BTC daily volume time series from CoinGecko */
export async function getBtcVolumeHistory(days = 30): Promise<VolumeItem[]> {
  const url = `${CG}/coins/bitcoin/market_chart?vs_currency=usd&days=${days}&interval=daily`;
  const data = await apiFetch<{ total_volumes?: number[][] }>(url, "CoinGecko market_chart");
  if (!data?.total_volumes?.length) return [];
  return data.total_volumes.map((v) => ({
    t: v[0]!,
    volume: v[1]!,
  }));
}

/** All BTC perpetual derivatives tickers across exchanges */
export async function getBtcDerivatives(): Promise<ExchangeDerivative[]> {
  const url = `${CG}/derivatives`;
  const data = await apiFetch<Array<{
    market?: string;
    symbol?: string;
    index_id?: string;
    price?: string;
    price_percentage_change_24h?: number;
    contract_type?: string;
    funding_rate?: number;
    open_interest?: number;
    volume_24h?: number;
  }>>(url, "CoinGecko derivatives");
  if (!data?.length) return [];
  return data
    .filter((d) =>
      d.index_id === "BTC" &&
      d.contract_type === "perpetual" &&
      d.open_interest != null &&
      d.open_interest > 0
    )
    .map((d) => ({
      exchange: (d.market ?? "").replace(" (Futures)", "").replace(" Futures", ""),
      symbol: d.symbol ?? "BTCUSDT",
      price: parseFloat(d.price ?? "0"),
      fundingRate: d.funding_rate ?? 0,
      openInterest: d.open_interest ?? 0,
      volume24h: d.volume_24h ?? 0,
      priceChange24hPct: d.price_percentage_change_24h ?? 0,
    }))
    .sort((a, b) => b.openInterest - a.openInterest)
    .slice(0, 15);
}

/** Fear & Greed Index from Alternative.me (30 days) */
export async function getFearGreedHistory(limit = 30): Promise<FearGreedItem[]> {
  const url = `${ALT}/fng/?limit=${limit}&format=json`;
  const data = await apiFetch<{
    data?: Array<{ value: string; value_classification: string; timestamp: string }>;
  }>(url, "Fear & Greed");
  if (!data?.data?.length) return [];
  // API returns newest first → reverse for chronological
  return data.data.reverse().map((d) => ({
    t: parseInt(d.timestamp) * 1000,
    value: parseInt(d.value),
    label: d.value_classification,
  }));
}

// ── Analysis ──

export function computeBtcAnalysis(opts: {
  price: OhlcCandle[];
  exchanges: ExchangeDerivative[];
  fearGreed: FearGreedItem[];
  volumes: VolumeItem[];
}): BtcAnalysis {
  const { price, exchanges, fearGreed, volumes } = opts;

  const latest = price.length ? price[price.length - 1]! : null;
  const first = price.length ? price[0]! : null;
  const currentPrice = latest?.c ?? null;
  const priceChange24h = currentPrice && first ? currentPrice - first.c : null;
  const priceChange24hPct = priceChange24h && first?.c ? (priceChange24h / first.c) * 100 : null;

  const totalOi = exchanges.length ? exchanges.reduce((s, e) => s + e.openInterest, 0) : null;
  const totalVolume24h = exchanges.length ? exchanges.reduce((s, e) => s + e.volume24h, 0) : null;
  const avgFundingRate = exchanges.length
    ? exchanges.reduce((s, e) => s + e.fundingRate, 0) / exchanges.length
    : null;

  const latestFG = fearGreed.length ? fearGreed[fearGreed.length - 1]! : null;
  const fearGreedVal = latestFG?.value ?? null;
  const fearGreedLabel = latestFG?.label ?? null;

  // ── Composite signal ──
  let score = 0;
  const reasons: string[] = [];

  // 1) Price trend
  if (price.length >= 4) {
    const recent = price.slice(-4);
    const start = recent[0]!.c;
    const end = recent[recent.length - 1]!.c;
    const pct = ((end - start) / start) * 100;
    if (pct > 2) { score += 15; reasons.push(`Price trending up ${pct.toFixed(1)}% (recent candles)`); }
    else if (pct < -2) { score -= 15; reasons.push(`Price trending down ${pct.toFixed(1)}% (recent candles)`); }
  }

  // 2) Funding rate (avg across exchanges)
  if (avgFundingRate !== null) {
    const fr = avgFundingRate;
    if (fr > 0.01) { score -= 10; reasons.push(`High avg funding rate (${(fr * 100).toFixed(4)}%) — over-leveraged longs`); }
    else if (fr < -0.005) { score += 10; reasons.push(`Negative avg funding rate (${(fr * 100).toFixed(4)}%) — potential short squeeze`); }
    else if (fr > 0) { score += 5; reasons.push(`Moderate positive funding (${(fr * 100).toFixed(4)}%) — slight bullish bias`); }
    else { score -= 5; reasons.push(`Slightly negative funding (${(fr * 100).toFixed(4)}%)`); }
  }

  // 3) Fear & Greed (contrarian)
  if (fearGreedVal !== null) {
    if (fearGreedVal <= 20) { score += 15; reasons.push(`Extreme Fear (${fearGreedVal}) — contrarian bullish signal`); }
    else if (fearGreedVal <= 35) { score += 8; reasons.push(`Fear (${fearGreedVal}) — potential accumulation zone`); }
    else if (fearGreedVal >= 80) { score -= 15; reasons.push(`Extreme Greed (${fearGreedVal}) — contrarian bearish signal`); }
    else if (fearGreedVal >= 65) { score -= 8; reasons.push(`Greed (${fearGreedVal}) — caution zone`); }
    else { reasons.push(`Neutral sentiment (${fearGreedVal})`); }
  }

  // 4) Volume trend
  if (volumes.length >= 7) {
    const recent7 = volumes.slice(-7);
    const older7 = volumes.slice(-14, -7);
    if (older7.length >= 7) {
      const recentAvg = recent7.reduce((s, v) => s + v.volume, 0) / 7;
      const olderAvg = older7.reduce((s, v) => s + v.volume, 0) / 7;
      const volChange = ((recentAvg - olderAvg) / olderAvg) * 100;
      if (volChange > 20) { score += 5; reasons.push(`Volume increasing ${volChange.toFixed(0)}% — growing interest`); }
      else if (volChange < -20) { score -= 5; reasons.push(`Volume declining ${volChange.toFixed(0)}% — waning interest`); }
    }
  }

  // 5) OI concentration
  if (exchanges.length >= 3 && totalOi) {
    const topPct = (exchanges[0]!.openInterest / totalOi) * 100;
    if (topPct > 50) {
      reasons.push(`${exchanges[0]!.exchange} dominates ${topPct.toFixed(0)}% of OI — concentration risk`);
    }
  }

  // 6) Fear & Greed trend
  if (fearGreed.length >= 7) {
    const recent7 = fearGreed.slice(-7);
    const older = fearGreed.slice(-14, -7);
    if (older.length >= 3) {
      const recentAvg = recent7.reduce((s, f) => s + f.value, 0) / recent7.length;
      const olderAvg = older.reduce((s, f) => s + f.value, 0) / older.length;
      if (recentAvg - olderAvg > 10) { score += 5; reasons.push("Sentiment improving over past week"); }
      else if (recentAvg - olderAvg < -10) { score -= 5; reasons.push("Sentiment declining over past week"); }
    }
  }

  score = Math.max(-100, Math.min(100, score));
  const signal: "bullish" | "bearish" | "neutral" = score > 15 ? "bullish" : score < -15 ? "bearish" : "neutral";

  return {
    currentPrice, priceChange24h, priceChange24hPct,
    totalOi, avgFundingRate, totalVolume24h,
    fearGreed: fearGreedVal, fearGreedLabel,
    signal, signalScore: score, signalReasons: reasons,
  };
}

// ── Demo data ──

export function getDemoBtcData() {
  const now = Date.now();
  const price: OhlcCandle[] = Array.from({ length: 60 }, (_, i) => {
    const t = now - (60 - i) * 12 * 3600_000;
    const c = 103500 + Math.sin(i * 0.15) * 2000 + (Math.random() - 0.5) * 600;
    return { t, o: c + (Math.random() - 0.5) * 300, h: c + Math.random() * 400, l: c - Math.random() * 400, c };
  });

  const fearGreed: FearGreedItem[] = Array.from({ length: 30 }, (_, i) => {
    const val = Math.round(45 + Math.sin(i * 0.3) * 25 + (Math.random() - 0.5) * 10);
    const labels = ["Extreme Fear", "Fear", "Neutral", "Greed", "Extreme Greed"];
    const idx = val <= 20 ? 0 : val <= 40 ? 1 : val <= 60 ? 2 : val <= 80 ? 3 : 4;
    return { t: now - (30 - i) * 86400_000, value: Math.max(0, Math.min(100, val)), label: labels[idx]! };
  });

  const volumes: VolumeItem[] = Array.from({ length: 30 }, (_, i) => ({
    t: now - (30 - i) * 86400_000,
    volume: 25_000_000_000 + Math.random() * 15_000_000_000,
  }));

  const exchangeNames = ["Binance", "Bybit", "OKX", "Bitget", "dYdX", "CoinEx", "BingX", "Kraken"];
  const exchanges: ExchangeDerivative[] = exchangeNames.map((name, i) => ({
    exchange: name,
    symbol: "BTCUSDT",
    price: 103500 + (Math.random() - 0.5) * 100,
    fundingRate: 0.003 + (Math.random() - 0.5) * 0.008,
    openInterest: (8 - i) * 1_200_000_000 + Math.random() * 500_000_000,
    volume24h: (8 - i) * 800_000_000 + Math.random() * 400_000_000,
    priceChange24hPct: (Math.random() - 0.5) * 4,
  }));

  return { price, fearGreed, volumes, exchanges };
}
