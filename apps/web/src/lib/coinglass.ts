import "server-only";
import { logger } from "./logger";
import { getConfig } from "./repository";

/**
 * Coinglass API v4 client.
 * Base URL: https://open-api-v4.coinglass.com
 * Auth header: CG-API-KEY
 *
 * Free (Hobbyist) endpoints used:
 * - /api/futures/price/history (OHLC)
 * - /api/futures/open-interest/aggregated-history
 * - /api/futures/funding-rate/oi-weight-history
 * - /api/futures/global-long-short-account-ratio/history
 * - /api/futures/top-long-short-account-ratio/history
 * - /api/futures/liquidation/aggregated-history
 * - /api/futures/aggregated-taker-buy-sell-volume/history
 * - /api/futures/orderbook/aggregated-ask-bids-history
 * - /api/futures/open-interest/exchange-list
 * - /api/futures/funding-rate/exchange-list
 */

const BASE = "https://open-api-v4.coinglass.com";
const CACHE_TTL_MS = 5 * 60_000; // 5 minutes

interface CacheEntry<T> { at: number; value: T }
const cache = new Map<string, CacheEntry<unknown>>();

function getApiKey(): string | null {
  try {
    return process.env.COINGLASS_API_KEY ?? null;
  } catch {
    return null;
  }
}

async function cgFetch<T>(path: string, params: Record<string, string> = {}): Promise<T | null> {
  const key = getApiKey();
  if (!key) return null;
  const url = new URL(path, BASE);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const cacheKey = url.toString();
  const hit = cache.get(cacheKey) as CacheEntry<T> | undefined;
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  try {
    const res = await fetch(url.toString(), {
      headers: { "CG-API-KEY": key, Accept: "application/json" },
      next: { revalidate: 300 },
    });
    if (!res.ok) {
      logger.warn("coinglass fetch failed", { status: res.status, path });
      return null;
    }
    const body = (await res.json()) as { code: number; msg: string; data: T };
    if (body.code !== 0) {
      logger.warn("coinglass api error", { code: body.code, msg: body.msg, path });
      return null;
    }
    if (cache.size > 500) cache.clear();
    cache.set(cacheKey, { at: Date.now(), value: body.data });
    return body.data;
  } catch (e) {
    logger.warn("coinglass fetch error", { error: e instanceof Error ? e.message : String(e), path });
    return null;
  }
}

// ── Types ──

export interface OhlcCandle {
  t: number; // timestamp ms
  o: number; // open
  h: number; // high
  l: number; // low
  c: number; // close
  v?: number; // volume
}

export interface OiHistoryItem {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

export interface FundingRateItem {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

export interface LongShortItem {
  longRate: number;
  shortRate: number;
  longVolUsd?: number;
  shortVolUsd?: number;
  createTime: number;
}

export interface LiquidationItem {
  t: number;
  longLiquidationUsd: number;
  shortLiquidationUsd: number;
}

export interface TakerBuySellItem {
  t: number;
  buyVolume: number;
  sellVolume: number;
}

export interface OrderBookDepthItem {
  t: number;
  askAmount: number;
  bidAmount: number;
}

export interface ExchangeOiItem {
  exchangeName: string;
  openInterest: number;
  openInterestAmount: number;
  h24Change?: number;
  rate?: number;
}

export interface ExchangeFundingItem {
  exchangeName: string;
  fundingRate: number;
  nextFundingTime?: number;
}

// ── Data fetching ──

/** BTC OHLC price candles (futures). interval: "1h"|"4h"|"12h"|"1d" */
export async function getBtcPriceHistory(interval = "4h", limit = 100): Promise<OhlcCandle[]> {
  const data = await cgFetch<Array<[number, number, number, number, number, number]>>(
    "/api/futures/price/history",
    { symbol: "BTC", interval, limit: String(limit) },
  );
  if (!data || !Array.isArray(data)) return [];
  return data.map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }));
}

/** Aggregated open interest history */
export async function getBtcOiHistory(interval = "4h", limit = 100): Promise<OiHistoryItem[]> {
  const data = await cgFetch<Array<[number, number, number, number, number]>>(
    "/api/futures/open-interest/aggregated-history",
    { symbol: "BTC", interval, limit: String(limit) },
  );
  if (!data || !Array.isArray(data)) return [];
  return data.map(([t, o, h, l, c]) => ({ t, o, h, l, c }));
}

/** OI-weighted funding rate history */
export async function getBtcFundingHistory(interval = "4h", limit = 100): Promise<FundingRateItem[]> {
  const data = await cgFetch<Array<[number, number, number, number, number]>>(
    "/api/futures/funding-rate/oi-weight-history",
    { symbol: "BTC", interval, limit: String(limit) },
  );
  if (!data || !Array.isArray(data)) return [];
  return data.map(([t, o, h, l, c]) => ({ t, o, h, l, c }));
}

/** Global long/short account ratio */
export async function getBtcLongShortRatio(interval = "4h", limit = 50): Promise<LongShortItem[]> {
  const data = await cgFetch<LongShortItem[]>(
    "/api/futures/global-long-short-account-ratio/history",
    { symbol: "BTC", interval, limit: String(limit) },
  );
  return data ?? [];
}

/** Top trader long/short account ratio */
export async function getBtcTopTraderRatio(interval = "4h", limit = 50): Promise<LongShortItem[]> {
  const data = await cgFetch<LongShortItem[]>(
    "/api/futures/top-long-short-account-ratio/history",
    { symbol: "BTC", interval, limit: String(limit) },
  );
  return data ?? [];
}

/** Aggregated liquidation history */
export async function getBtcLiquidationHistory(interval = "4h", limit = 50): Promise<LiquidationItem[]> {
  const data = await cgFetch<Array<[number, number, number]>>(
    "/api/futures/liquidation/aggregated-history",
    { symbol: "BTC", interval, limit: String(limit) },
  );
  if (!data || !Array.isArray(data)) return [];
  return data.map(([t, longLiquidationUsd, shortLiquidationUsd]) => ({ t, longLiquidationUsd, shortLiquidationUsd }));
}

/** Aggregated taker buy/sell volume */
export async function getBtcTakerVolume(interval = "4h", limit = 50): Promise<TakerBuySellItem[]> {
  const data = await cgFetch<Array<[number, number, number]>>(
    "/api/futures/aggregated-taker-buy-sell-volume/history",
    { symbol: "BTC", interval, limit: String(limit) },
  );
  if (!data || !Array.isArray(data)) return [];
  return data.map(([t, buyVolume, sellVolume]) => ({ t, buyVolume, sellVolume }));
}

/** Aggregated order book depth history */
export async function getBtcOrderBookDepth(interval = "4h", limit = 50): Promise<OrderBookDepthItem[]> {
  const data = await cgFetch<Array<[number, number, number]>>(
    "/api/futures/orderbook/aggregated-ask-bids-history",
    { symbol: "BTC", interval, limit: String(limit) },
  );
  if (!data || !Array.isArray(data)) return [];
  return data.map(([t, askAmount, bidAmount]) => ({ t, askAmount, bidAmount }));
}

/** Open interest by exchange */
export async function getBtcOiByExchange(): Promise<ExchangeOiItem[]> {
  const data = await cgFetch<ExchangeOiItem[]>(
    "/api/futures/open-interest/exchange-list",
    { symbol: "BTC" },
  );
  return data ?? [];
}

/** Funding rate by exchange */
export async function getBtcFundingByExchange(): Promise<ExchangeFundingItem[]> {
  const data = await cgFetch<ExchangeFundingItem[]>(
    "/api/futures/funding-rate/exchange-list",
    { symbol: "BTC" },
  );
  return data ?? [];
}

// ── Analysis helpers ──

export interface BtcAnalysis {
  currentPrice: number | null;
  priceChange24h: number | null;
  priceChange24hPct: number | null;
  totalOi: number | null;
  oiChange24hPct: number | null;
  fundingRate: number | null;
  longRatio: number | null;
  shortRatio: number | null;
  liq24hLong: number | null;
  liq24hShort: number | null;
  takerBuyRatio: number | null;
  orderBookBias: number | null;
  /** Composite signal: "bullish" | "bearish" | "neutral" */
  signal: "bullish" | "bearish" | "neutral";
  signalScore: number; // -100 to +100
  signalReasons: string[];
}

/** Compute a composite BTC analysis from all available data. */
export function computeBtcAnalysis(opts: {
  price: OhlcCandle[];
  oi: OiHistoryItem[];
  funding: FundingRateItem[];
  longShort: LongShortItem[];
  liquidations: LiquidationItem[];
  takerVol: TakerBuySellItem[];
  orderBook: OrderBookDepthItem[];
}): BtcAnalysis {
  const { price, oi, funding, longShort, liquidations, takerVol, orderBook } = opts;
  const latest = price.length ? price[price.length - 1]! : null;
  const prev24h = price.length > 6 ? price[price.length - 7]! : null; // ~24h ago at 4h interval

  const currentPrice = latest?.c ?? null;
  const priceChange24h = currentPrice && prev24h ? currentPrice - prev24h.c : null;
  const priceChange24hPct = priceChange24h && prev24h?.c ? (priceChange24h / prev24h.c) * 100 : null;

  const latestOi = oi.length ? oi[oi.length - 1]! : null;
  const prevOi = oi.length > 6 ? oi[oi.length - 7]! : null;
  const totalOi = latestOi?.c ?? null;
  const oiChange24hPct = totalOi && prevOi?.c ? ((totalOi - prevOi.c) / prevOi.c) * 100 : null;

  const latestFunding = funding.length ? funding[funding.length - 1]! : null;
  const fundingRate = latestFunding?.c ?? null;

  const latestLS = longShort.length ? longShort[longShort.length - 1]! : null;
  const longRatio = latestLS?.longRate ?? null;
  const shortRatio = latestLS?.shortRate ?? null;

  // 24h liquidation totals
  const recent6 = liquidations.slice(-6); // last ~24h at 4h intervals
  const liq24hLong = recent6.length ? recent6.reduce((s, l) => s + l.longLiquidationUsd, 0) : null;
  const liq24hShort = recent6.length ? recent6.reduce((s, l) => s + l.shortLiquidationUsd, 0) : null;

  // Taker buy ratio
  const latestTaker = takerVol.length ? takerVol[takerVol.length - 1]! : null;
  const takerBuyRatio = latestTaker ? latestTaker.buyVolume / (latestTaker.buyVolume + latestTaker.sellVolume) : null;

  // Order book bias (bid > ask = bullish)
  const latestOb = orderBook.length ? orderBook[orderBook.length - 1]! : null;
  const orderBookBias = latestOb ? (latestOb.bidAmount - latestOb.askAmount) / (latestOb.bidAmount + latestOb.askAmount) : null;

  // ── Composite signal ──
  let score = 0;
  const reasons: string[] = [];

  // 1. Price trend
  if (priceChange24hPct !== null) {
    if (priceChange24hPct > 2) { score += 15; reasons.push(`Price up ${priceChange24hPct.toFixed(1)}% in 24h`); }
    else if (priceChange24hPct < -2) { score -= 15; reasons.push(`Price down ${priceChange24hPct.toFixed(1)}% in 24h`); }
  }

  // 2. OI trend (rising OI + rising price = strong trend)
  if (oiChange24hPct !== null && priceChange24hPct !== null) {
    if (oiChange24hPct > 2 && priceChange24hPct > 0) { score += 10; reasons.push("Rising OI with rising price — strong trend"); }
    else if (oiChange24hPct > 2 && priceChange24hPct < 0) { score -= 5; reasons.push("Rising OI with falling price — potential squeeze"); }
    else if (oiChange24hPct < -2) { score -= 5; reasons.push("Declining OI — position unwinding"); }
  }

  // 3. Funding rate
  if (fundingRate !== null) {
    if (fundingRate > 0.01) { score -= 10; reasons.push("High positive funding — longs pay shorts, over-leveraged longs"); }
    else if (fundingRate < -0.01) { score += 10; reasons.push("Negative funding — shorts pay longs, potential short squeeze"); }
    else if (fundingRate > 0) { score += 5; reasons.push("Moderate positive funding — slight bullish bias"); }
    else { score -= 5; reasons.push("Slightly negative funding"); }
  }

  // 4. Long/Short ratio
  if (longRatio !== null && shortRatio !== null) {
    if (longRatio > 55) { score -= 10; reasons.push(`Crowd is ${longRatio.toFixed(0)}% long — contrarian bearish`); }
    else if (shortRatio > 55) { score += 10; reasons.push(`Crowd is ${shortRatio.toFixed(0)}% short — contrarian bullish`); }
  }

  // 5. Liquidations (heavy long liquidations = bearish momentum, heavy short = bullish)
  if (liq24hLong !== null && liq24hShort !== null) {
    const totalLiq = liq24hLong + liq24hShort;
    if (totalLiq > 0) {
      const longPct = liq24hLong / totalLiq;
      if (longPct > 0.7) { score -= 10; reasons.push("Heavy long liquidations — bearish pressure"); }
      else if (longPct < 0.3) { score += 10; reasons.push("Heavy short liquidations — bullish pressure"); }
    }
  }

  // 6. Taker buy/sell
  if (takerBuyRatio !== null) {
    if (takerBuyRatio > 0.55) { score += 10; reasons.push("Taker buy dominance — aggressive buying"); }
    else if (takerBuyRatio < 0.45) { score -= 10; reasons.push("Taker sell dominance — aggressive selling"); }
  }

  // 7. Order book
  if (orderBookBias !== null) {
    if (orderBookBias > 0.1) { score += 5; reasons.push("Order book bid-heavy — buy support"); }
    else if (orderBookBias < -0.1) { score -= 5; reasons.push("Order book ask-heavy — sell pressure"); }
  }

  // Clamp
  score = Math.max(-100, Math.min(100, score));
  const signal: "bullish" | "bearish" | "neutral" = score > 15 ? "bullish" : score < -15 ? "bearish" : "neutral";

  return {
    currentPrice, priceChange24h, priceChange24hPct,
    totalOi, oiChange24hPct, fundingRate,
    longRatio, shortRatio,
    liq24hLong, liq24hShort,
    takerBuyRatio, orderBookBias,
    signal, signalScore: score, signalReasons: reasons,
  };
}

// ── Demo data ──

function demoCandles(count: number, base: number, spread: number): OhlcCandle[] {
  const now = Date.now();
  return Array.from({ length: count }, (_, i) => {
    const t = now - (count - i) * 4 * 3600_000;
    const c = base + Math.sin(i * 0.15) * spread + (Math.random() - 0.5) * spread * 0.3;
    const h = c + Math.random() * spread * 0.2;
    const l = c - Math.random() * spread * 0.2;
    const o = c + (Math.random() - 0.5) * spread * 0.15;
    return { t, o, h, l, c, v: 1000 + Math.random() * 5000 };
  });
}

export function getDemoBtcData() {
  const price = demoCandles(100, 103500, 2000);
  const oi = demoCandles(100, 38_000_000_000, 2_000_000_000).map(({ t, o, h, l, c }) => ({ t, o, h, l, c }));
  const funding = demoCandles(100, 0.005, 0.01).map(({ t, o, h, l, c }) => ({ t, o, h, l, c }));
  const longShort: LongShortItem[] = Array.from({ length: 50 }, (_, i) => ({
    longRate: 48 + Math.random() * 8,
    shortRate: 44 + Math.random() * 8,
    createTime: Date.now() - (50 - i) * 4 * 3600_000,
  }));
  longShort.forEach((l) => { l.shortRate = 100 - l.longRate; });
  const liquidations: LiquidationItem[] = Array.from({ length: 50 }, (_, i) => ({
    t: Date.now() - (50 - i) * 4 * 3600_000,
    longLiquidationUsd: Math.random() * 50_000_000,
    shortLiquidationUsd: Math.random() * 40_000_000,
  }));
  const takerVol: TakerBuySellItem[] = Array.from({ length: 50 }, (_, i) => ({
    t: Date.now() - (50 - i) * 4 * 3600_000,
    buyVolume: 500_000_000 + Math.random() * 300_000_000,
    sellVolume: 400_000_000 + Math.random() * 300_000_000,
  }));
  const orderBook: OrderBookDepthItem[] = Array.from({ length: 50 }, (_, i) => ({
    t: Date.now() - (50 - i) * 4 * 3600_000,
    askAmount: 2000 + Math.random() * 1000,
    bidAmount: 2200 + Math.random() * 1000,
  }));
  return { price, oi, funding, longShort, liquidations, takerVol, orderBook };
}
