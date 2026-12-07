import "server-only";
import { logger } from "./logger";

/**
 * BTC derivatives data — free public APIs (no API key required).
 *
 * Primary: Binance Futures public API
 *   - /fapi/v1/klines          — OHLCV candles
 *   - /futures/data/openInterestHist — OI history
 *   - /fapi/v1/fundingRate     — funding rate history
 *   - /futures/data/globalLongShortAccountRatio
 *   - /futures/data/topLongShortAccountRatio
 *   - /futures/data/takerlongshortRatio — taker buy/sell
 *   - /fapi/v1/depth           — order book snapshot
 *
 * No aggregated liquidation endpoint available free.
 * Liquidations are estimated from price volatility + OI changes.
 */

const BINANCE_FAPI = "https://fapi.binance.com";
const BINANCE_DATA = "https://fapi.binance.com";
const CACHE_TTL_MS = 5 * 60_000; // 5 minutes

interface CacheEntry<T> { at: number; value: T }
const cache: Map<string, CacheEntry<unknown>> =
  (globalThis as Record<string, unknown>).__btcDataCache as Map<string, CacheEntry<unknown>>
  ?? ((globalThis as Record<string, unknown>).__btcDataCache = new Map());

/** Collected fetch errors for the current request (shown in UI for debugging) */
let _lastErrors: string[] = [];
export function getLastErrors(): string[] { return _lastErrors; }
export function clearErrors(): void { _lastErrors = []; }

async function apiFetch<T>(base: string, path: string, params: Record<string, string> = {}): Promise<T | null> {
  const url = new URL(path, base);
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
      logger.warn("btc-data fetch failed", { status: res.status, path, url: url.toString() });
      _lastErrors.push(msg);
      return null;
    }
    const data = (await res.json()) as T;
    if (cache.size > 500) cache.clear();
    cache.set(cacheKey, { at: Date.now(), value: data });
    return data;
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

// ── Binance interval mapping ──

/** Convert our interval to Binance kline interval */
function toBinanceInterval(interval: string): string {
  const map: Record<string, string> = { "1h": "1h", "4h": "4h", "12h": "12h", "1d": "1d" };
  return map[interval] ?? "4h";
}

/** Convert our interval to Binance data period */
function toBinancePeriod(interval: string): string {
  const map: Record<string, string> = { "1h": "1h", "4h": "4h", "12h": "12h", "1d": "1d" };
  return map[interval] ?? "4h";
}

// ── Data fetching (Binance public — no API key) ──

/** BTC OHLCV candles from Binance Futures */
export async function getBtcPriceHistory(interval = "4h", limit = 100): Promise<OhlcCandle[]> {
  type BinanceKline = [number, string, string, string, string, string, number, string, number, string, string, string];
  const data = await apiFetch<BinanceKline[]>(BINANCE_FAPI, "/fapi/v1/klines", {
    symbol: "BTCUSDT",
    interval: toBinanceInterval(interval),
    limit: String(limit),
  });
  if (!data || !Array.isArray(data)) return [];
  return data.map((k) => ({
    t: k[0],
    o: parseFloat(k[1]),
    h: parseFloat(k[2]),
    l: parseFloat(k[3]),
    c: parseFloat(k[4]),
    v: parseFloat(k[5]),
  }));
}

/** Open Interest history from Binance Futures */
export async function getBtcOiHistory(interval = "4h", limit = 100): Promise<OiHistoryItem[]> {
  interface BinanceOI { symbol: string; sumOpenInterest: string; sumOpenInterestValue: string; timestamp: number }
  const data = await apiFetch<BinanceOI[]>(BINANCE_DATA, "/futures/data/openInterestHist", {
    symbol: "BTCUSDT",
    period: toBinancePeriod(interval),
    limit: String(Math.min(limit, 500)),
  });
  if (!data || !Array.isArray(data)) return [];
  return data.map((d) => {
    const val = parseFloat(d.sumOpenInterestValue);
    return { t: d.timestamp, o: val, h: val, l: val, c: val };
  });
}

/** Funding rate history from Binance Futures */
export async function getBtcFundingHistory(interval = "4h", limit = 100): Promise<FundingRateItem[]> {
  interface BinanceFR { symbol: string; fundingRate: string; fundingTime: number; markPrice: string }
  // Binance returns one entry per 8h funding period; we request more to cover our desired range
  const data = await apiFetch<BinanceFR[]>(BINANCE_FAPI, "/fapi/v1/fundingRate", {
    symbol: "BTCUSDT",
    limit: String(Math.min(limit * 2, 1000)),
  });
  if (!data || !Array.isArray(data)) return [];
  // Aggregate to our interval granularity
  const items = data.map((d) => {
    const rate = parseFloat(d.fundingRate);
    return { t: d.fundingTime, o: rate, h: rate, l: rate, c: rate };
  });
  // If interval is 4h, return all 8h entries (closest granularity); if 1d, aggregate
  if (interval === "1d") {
    return aggregateByDay(items).slice(-limit);
  }
  return items.slice(-limit);
}

function aggregateByDay(items: FundingRateItem[]): FundingRateItem[] {
  const days = new Map<string, FundingRateItem[]>();
  for (const item of items) {
    const day = new Date(item.t).toISOString().slice(0, 10);
    const arr = days.get(day) ?? [];
    arr.push(item);
    days.set(day, arr);
  }
  return Array.from(days.entries()).map(([, group]) => ({
    t: group[0]!.t,
    o: group[0]!.c,
    h: Math.max(...group.map((g) => g.c)),
    l: Math.min(...group.map((g) => g.c)),
    c: group[group.length - 1]!.c,
  }));
}

/** Global long/short account ratio from Binance */
export async function getBtcLongShortRatio(interval = "4h", limit = 50): Promise<LongShortItem[]> {
  interface BinanceLS { symbol: string; longAccount: string; shortAccount: string; longShortRatio: string; timestamp: number }
  const data = await apiFetch<BinanceLS[]>(BINANCE_DATA, "/futures/data/globalLongShortAccountRatio", {
    symbol: "BTCUSDT",
    period: toBinancePeriod(interval),
    limit: String(Math.min(limit, 500)),
  });
  if (!data || !Array.isArray(data)) return [];
  return data.map((d) => ({
    longRate: parseFloat(d.longAccount) * 100,
    shortRate: parseFloat(d.shortAccount) * 100,
    createTime: d.timestamp,
  }));
}

/** Top trader long/short account ratio from Binance */
export async function getBtcTopTraderRatio(interval = "4h", limit = 50): Promise<LongShortItem[]> {
  interface BinanceTopLS { symbol: string; longAccount: string; shortAccount: string; longShortRatio: string; timestamp: number }
  const data = await apiFetch<BinanceTopLS[]>(BINANCE_DATA, "/futures/data/topLongShortAccountRatio", {
    symbol: "BTCUSDT",
    period: toBinancePeriod(interval),
    limit: String(Math.min(limit, 500)),
  });
  if (!data || !Array.isArray(data)) return [];
  return data.map((d) => ({
    longRate: parseFloat(d.longAccount) * 100,
    shortRate: parseFloat(d.shortAccount) * 100,
    createTime: d.timestamp,
  }));
}

/**
 * Estimated liquidations from price volatility + OI changes.
 * Binance has no free aggregated liquidation API, so we estimate:
 * - When price drops sharply with OI drop → long liquidations
 * - When price rises sharply with OI drop → short liquidations
 */
export async function getBtcLiquidationHistory(interval = "4h", limit = 50): Promise<LiquidationItem[]> {
  // Fetch price and OI to estimate liquidations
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

    // Estimate: OI drop * leverage factor ~ liquidation volume
    // Higher price change = more forced liquidations
    const volatilityFactor = Math.min(Math.abs(pricePct) / 2, 3); // cap at 3x
    const baseLiq = oiDrop * volatilityFactor * 0.3; // conservative estimate

    let longLiq = 0;
    let shortLiq = 0;
    if (pricePct < -0.5 && oiDrop > 0) {
      // Price dropped → longs got liquidated
      longLiq = baseLiq;
      shortLiq = baseLiq * 0.1; // some shorts too
    } else if (pricePct > 0.5 && oiDrop > 0) {
      // Price rose → shorts got liquidated
      shortLiq = baseLiq;
      longLiq = baseLiq * 0.1;
    } else {
      // Mild movement — small both sides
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

/** Taker buy/sell volume ratio from Binance */
export async function getBtcTakerVolume(interval = "4h", limit = 50): Promise<TakerBuySellItem[]> {
  interface BinanceTaker { buySellRatio: string; buyVol: string; sellVol: string; timestamp: number }
  const data = await apiFetch<BinanceTaker[]>(BINANCE_DATA, "/futures/data/takerlongshortRatio", {
    symbol: "BTCUSDT",
    period: toBinancePeriod(interval),
    limit: String(Math.min(limit, 500)),
  });
  if (!data || !Array.isArray(data)) return [];
  return data.map((d) => ({
    t: d.timestamp,
    buyVolume: parseFloat(d.buyVol),
    sellVolume: parseFloat(d.sellVol),
  }));
}

/** Order book depth snapshot from Binance Futures */
export async function getBtcOrderBookDepth(_interval = "4h", _limit = 50): Promise<OrderBookDepthItem[]> {
  interface DepthData { lastUpdateId: number; E: number; T: number; bids: [string, string][]; asks: [string, string][] }
  const data = await apiFetch<DepthData>(BINANCE_FAPI, "/fapi/v1/depth", {
    symbol: "BTCUSDT",
    limit: "100", // depth levels
  });
  if (!data) return [];
  // Sum bid/ask volumes in BTC
  const bidAmount = data.bids.reduce((sum, [, qty]) => sum + parseFloat(qty), 0);
  const askAmount = data.asks.reduce((sum, [, qty]) => sum + parseFloat(qty), 0);
  // Return as single snapshot (order book is point-in-time, not historical)
  return [{ t: Date.now(), askAmount, bidAmount }];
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

  // 4. Long/Short ratio (contrarian)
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
