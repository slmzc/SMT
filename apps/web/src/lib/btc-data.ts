import "server-only";
import { logger } from "./logger";

/**
 * BTC derivatives data — Bybit V5 public API (no API key, no geo-block).
 *
 * Bybit V5 endpoints used (all public, no auth):
 *   - /v5/market/kline           — OHLCV candles
 *   - /v5/market/open-interest   — OI history (5min/15min/30min/1h/4h/1d)
 *   - /v5/market/funding/history — funding rate history
 *   - /v5/market/account-ratio   — long/short account ratio
 *   - /v5/market/orderbook       — order book snapshot
 *   - /v5/market/tickers         — 24h ticker (price, OI, volume)
 *
 * Not available free: aggregated liquidations, taker buy/sell ratio.
 * Liquidations estimated from price+OI. Taker volume from kline data.
 */

const BYBIT = "https://api.bybit.com";
const CACHE_TTL_MS = 5 * 60_000; // 5 minutes

interface CacheEntry<T> { at: number; value: T }
const cache: Map<string, CacheEntry<unknown>> =
  (globalThis as Record<string, unknown>).__btcDataCache as Map<string, CacheEntry<unknown>>
  ?? ((globalThis as Record<string, unknown>).__btcDataCache = new Map());

/** Collected fetch errors for the current request (shown in UI for debugging) */
let _lastErrors: string[] = [];
export function getLastErrors(): string[] { return _lastErrors; }
export function clearErrors(): void { _lastErrors = []; }

/** Bybit V5 standard response wrapper */
interface BybitResponse<T> {
  retCode: number;
  retMsg: string;
  result: T;
}

async function bybitFetch<T>(path: string, params: Record<string, string> = {}): Promise<T | null> {
  const url = new URL(path, BYBIT);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const cacheKey = url.toString();
  const hit = cache.get(cacheKey) as CacheEntry<T> | undefined;
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  try {
    const res = await fetch(url.toString(), {
      headers: {
        Accept: "application/json",
        "User-Agent": "SMIA/1.0",
      },
      cache: "no-store",
    });
    if (!res.ok) {
      const msg = `${path} → HTTP ${res.status}`;
      logger.warn("btc-data fetch failed", { status: res.status, path });
      _lastErrors.push(msg);
      return null;
    }
    const body = (await res.json()) as BybitResponse<T>;
    if (body.retCode !== 0) {
      const msg = `${path} → ${body.retMsg}`;
      logger.warn("btc-data api error", { code: body.retCode, msg: body.retMsg, path });
      _lastErrors.push(msg);
      return null;
    }
    if (cache.size > 500) cache.clear();
    cache.set(cacheKey, { at: Date.now(), value: body.result });
    return body.result;
  } catch (e) {
    const msg = `${path} → ${e instanceof Error ? e.message : String(e)}`;
    logger.warn("btc-data fetch error", { error: msg, path });
    _lastErrors.push(msg);
    return null;
  }
}

// ── Types (kept compatible with existing dashboard) ──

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

// ── Bybit interval mapping ──

/** Convert our interval to Bybit kline interval */
function toBybitInterval(interval: string): string {
  // Bybit uses: 1 3 5 15 30 60 120 240 360 720 D W M
  const map: Record<string, string> = { "1h": "60", "4h": "240", "12h": "720", "1d": "D" };
  return map[interval] ?? "240";
}

/** Convert our interval to Bybit OI interval */
function toBybitOiInterval(interval: string): string {
  // Bybit OI uses: 5min 15min 30min 1h 4h 1d
  const map: Record<string, string> = { "1h": "1h", "4h": "4h", "12h": "4h", "1d": "1d" };
  return map[interval] ?? "4h";
}

// ── Data fetching (Bybit V5 public — no API key) ──

/** BTC OHLCV candles from Bybit linear perpetual */
export async function getBtcPriceHistory(interval = "4h", limit = 100): Promise<OhlcCandle[]> {
  interface KlineResult { category: string; symbol: string; list: [string, string, string, string, string, string, string][] }
  const data = await bybitFetch<KlineResult>("/v5/market/kline", {
    category: "linear",
    symbol: "BTCUSDT",
    interval: toBybitInterval(interval),
    limit: String(Math.min(limit, 1000)),
  });
  if (!data?.list?.length) return [];
  // Bybit returns newest first, so reverse
  return data.list.reverse().map((k) => ({
    t: parseInt(k[0]),
    o: parseFloat(k[1]),
    h: parseFloat(k[2]),
    l: parseFloat(k[3]),
    c: parseFloat(k[4]),
    v: parseFloat(k[5]),
  }));
}

/** Open Interest history from Bybit */
export async function getBtcOiHistory(interval = "4h", limit = 100): Promise<OiHistoryItem[]> {
  interface OiResult { category: string; symbol: string; list: { openInterest: string; timestamp: string }[] }
  const data = await bybitFetch<OiResult>("/v5/market/open-interest", {
    category: "linear",
    symbol: "BTCUSDT",
    intervalTime: toBybitOiInterval(interval),
    limit: String(Math.min(limit, 200)),
  });
  if (!data?.list?.length) return [];
  // Need current price to convert OI (in BTC) to USD value
  const price = await getCurrentPrice();
  // Bybit returns newest first
  return data.list.reverse().map((d) => {
    const oiBtc = parseFloat(d.openInterest);
    const val = price ? oiBtc * price : oiBtc;
    return { t: parseInt(d.timestamp), o: val, h: val, l: val, c: val };
  });
}

/** Helper: get current BTC price from ticker */
async function getCurrentPrice(): Promise<number | null> {
  interface TickerResult { category: string; list: { lastPrice: string; openInterestValue: string }[] }
  const data = await bybitFetch<TickerResult>("/v5/market/tickers", {
    category: "linear",
    symbol: "BTCUSDT",
  });
  if (!data?.list?.[0]) return null;
  return parseFloat(data.list[0].lastPrice);
}

/** Funding rate history from Bybit */
export async function getBtcFundingHistory(_interval = "4h", limit = 100): Promise<FundingRateItem[]> {
  interface FundingResult { category: string; list: { symbol: string; fundingRate: string; fundingRateTimestamp: string }[] }
  // Bybit returns funding every 8h; request more to cover the range
  const data = await bybitFetch<FundingResult>("/v5/market/funding/history", {
    category: "linear",
    symbol: "BTCUSDT",
    limit: String(Math.min(limit, 200)),
  });
  if (!data?.list?.length) return [];
  // Newest first → reverse
  return data.list.reverse().map((d) => {
    const rate = parseFloat(d.fundingRate);
    return { t: parseInt(d.fundingRateTimestamp), o: rate, h: rate, l: rate, c: rate };
  });
}

/** Long/short account ratio from Bybit */
export async function getBtcLongShortRatio(interval = "4h", limit = 50): Promise<LongShortItem[]> {
  interface RatioResult { list: { symbol: string; buyRatio: string; sellRatio: string; timestamp: string }[] }
  const periodMap: Record<string, string> = { "1h": "1h", "4h": "4h", "12h": "4h", "1d": "1d" };
  const data = await bybitFetch<RatioResult>("/v5/market/account-ratio", {
    category: "linear",
    symbol: "BTCUSDT",
    period: periodMap[interval] ?? "4h",
    limit: String(Math.min(limit, 500)),
  });
  if (!data?.list?.length) return [];
  // Newest first → reverse
  return data.list.reverse().map((d) => ({
    longRate: parseFloat(d.buyRatio) * 100,
    shortRate: parseFloat(d.sellRatio) * 100,
    createTime: parseInt(d.timestamp),
  }));
}

/** Top trader ratio — Bybit doesn't have a separate endpoint, use account-ratio */
export async function getBtcTopTraderRatio(interval = "4h", limit = 50): Promise<LongShortItem[]> {
  return getBtcLongShortRatio(interval, limit);
}

/**
 * Estimated liquidations from price volatility + OI changes.
 * No free aggregated liquidation API available on Bybit.
 */
export async function getBtcLiquidationHistory(interval = "4h", limit = 50): Promise<LiquidationItem[]> {
  const [priceData, oiData] = await Promise.all([
    getBtcPriceHistory(interval, limit + 1),
    getBtcOiHistory(interval, limit + 1),
  ]);
  if (priceData.length < 2) return [];

  const result: LiquidationItem[] = [];
  for (let i = 1; i < priceData.length; i++) {
    const prevPrice = priceData[i - 1]!.c;
    const curPrice = priceData[i]!.c;
    const pricePct = ((curPrice - prevPrice) / prevPrice) * 100;

    const prevOi = oiData[i - 1]?.c ?? 0;
    const curOi = oiData[i]?.c ?? prevOi;
    const oiDrop = prevOi > 0 ? Math.max(0, prevOi - curOi) : 0;

    const volatilityFactor = Math.min(Math.abs(pricePct) / 2, 3);
    const baseLiq = oiDrop * volatilityFactor * 0.3;

    let longLiq = 0;
    let shortLiq = 0;
    if (pricePct < -0.5 && oiDrop > 0) {
      longLiq = baseLiq;
      shortLiq = baseLiq * 0.1;
    } else if (pricePct > 0.5 && oiDrop > 0) {
      shortLiq = baseLiq;
      longLiq = baseLiq * 0.1;
    } else {
      longLiq = oiDrop * 0.05;
      shortLiq = oiDrop * 0.05;
    }

    result.push({
      t: priceData[i]!.t,
      longLiquidationUsd: longLiq,
      shortLiquidationUsd: shortLiq,
    });
  }
  return result.slice(-limit);
}

/**
 * Taker buy/sell volume — derived from kline data.
 * Bybit klines include turnover; we approximate buy vs sell from price action.
 */
export async function getBtcTakerVolume(interval = "4h", limit = 50): Promise<TakerBuySellItem[]> {
  const priceData = await getBtcPriceHistory(interval, limit);
  if (!priceData.length) return [];
  return priceData.map((k) => {
    const totalVol = k.v ?? 0;
    // Approximate: green candle → more buy volume, red candle → more sell volume
    const range = k.h - k.l;
    const bodyUp = k.c >= k.o;
    const bodyPct = range > 0 ? Math.abs(k.c - k.o) / range : 0.5;
    const buyPct = bodyUp ? 0.5 + bodyPct * 0.3 : 0.5 - bodyPct * 0.3;
    return {
      t: k.t,
      buyVolume: totalVol * buyPct,
      sellVolume: totalVol * (1 - buyPct),
    };
  });
}

/** Order book depth snapshot from Bybit */
export async function getBtcOrderBookDepth(_interval = "4h", _limit = 50): Promise<OrderBookDepthItem[]> {
  interface OrderBookResult { s: string; b: [string, string][]; a: [string, string][]; ts: number; u: number }
  const data = await bybitFetch<OrderBookResult>("/v5/market/orderbook", {
    category: "linear",
    symbol: "BTCUSDT",
    limit: "100",
  });
  if (!data) return [];
  const bidAmount = data.b.reduce((sum, [, qty]) => sum + parseFloat(qty), 0);
  const askAmount = data.a.reduce((sum, [, qty]) => sum + parseFloat(qty), 0);
  return [{ t: data.ts || Date.now(), askAmount, bidAmount }];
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
  const prev24h = price.length > 6 ? price[price.length - 7]! : null;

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

  const recent6 = liquidations.slice(-6);
  const liq24hLong = recent6.length ? recent6.reduce((s, l) => s + l.longLiquidationUsd, 0) : null;
  const liq24hShort = recent6.length ? recent6.reduce((s, l) => s + l.shortLiquidationUsd, 0) : null;

  const latestTaker = takerVol.length ? takerVol[takerVol.length - 1]! : null;
  const takerBuyRatio = latestTaker ? latestTaker.buyVolume / (latestTaker.buyVolume + latestTaker.sellVolume) : null;

  const latestOb = orderBook.length ? orderBook[orderBook.length - 1]! : null;
  const orderBookBias = latestOb ? (latestOb.bidAmount - latestOb.askAmount) / (latestOb.bidAmount + latestOb.askAmount) : null;

  // ── Composite signal ──
  let score = 0;
  const reasons: string[] = [];

  if (priceChange24hPct !== null) {
    if (priceChange24hPct > 2) { score += 15; reasons.push(`Price up ${priceChange24hPct.toFixed(1)}% in 24h`); }
    else if (priceChange24hPct < -2) { score -= 15; reasons.push(`Price down ${priceChange24hPct.toFixed(1)}% in 24h`); }
  }

  if (oiChange24hPct !== null && priceChange24hPct !== null) {
    if (oiChange24hPct > 2 && priceChange24hPct > 0) { score += 10; reasons.push("Rising OI with rising price — strong trend"); }
    else if (oiChange24hPct > 2 && priceChange24hPct < 0) { score -= 5; reasons.push("Rising OI with falling price — potential squeeze"); }
    else if (oiChange24hPct < -2) { score -= 5; reasons.push("Declining OI — position unwinding"); }
  }

  if (fundingRate !== null) {
    if (fundingRate > 0.01) { score -= 10; reasons.push("High positive funding — longs pay shorts, over-leveraged longs"); }
    else if (fundingRate < -0.01) { score += 10; reasons.push("Negative funding — shorts pay longs, potential short squeeze"); }
    else if (fundingRate > 0) { score += 5; reasons.push("Moderate positive funding — slight bullish bias"); }
    else { score -= 5; reasons.push("Slightly negative funding"); }
  }

  if (longRatio !== null && shortRatio !== null) {
    if (longRatio > 55) { score -= 10; reasons.push(`Crowd is ${longRatio.toFixed(0)}% long — contrarian bearish`); }
    else if (shortRatio > 55) { score += 10; reasons.push(`Crowd is ${shortRatio.toFixed(0)}% short — contrarian bullish`); }
  }

  if (liq24hLong !== null && liq24hShort !== null) {
    const totalLiq = liq24hLong + liq24hShort;
    if (totalLiq > 0) {
      const longPct = liq24hLong / totalLiq;
      if (longPct > 0.7) { score -= 10; reasons.push("Heavy long liquidations — bearish pressure"); }
      else if (longPct < 0.3) { score += 10; reasons.push("Heavy short liquidations — bullish pressure"); }
    }
  }

  if (takerBuyRatio !== null) {
    if (takerBuyRatio > 0.55) { score += 10; reasons.push("Taker buy dominance — aggressive buying"); }
    else if (takerBuyRatio < 0.45) { score -= 10; reasons.push("Taker sell dominance — aggressive selling"); }
  }

  if (orderBookBias !== null) {
    if (orderBookBias > 0.1) { score += 5; reasons.push("Order book bid-heavy — buy support"); }
    else if (orderBookBias < -0.1) { score -= 5; reasons.push("Order book ask-heavy — sell pressure"); }
  }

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
