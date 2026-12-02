import "server-only";
import { SOL_MINT, isValidAddress } from "@smia/shared";
import { DexScreenerMarketProvider } from "./dexscreener-market";
import { logger } from "./logger";
import { getConfig } from "./repository";

export interface Quote { priceUsd: number | null; marketCapUsd: number | null }

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; value: Quote | null }>();
const positive = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null);

/** Invented, stable figures so the demo screens have something to show. */
function demoQuote(mint: string): Quote {
  const n = [...mint].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 100_000, 7);
  return mint === SOL_MINT ? { priceUsd: 150, marketCapUsd: null } : { priceUsd: (n + 1) / 1e7, marketCapUsd: (n + 1) * 100 };
}

/** Current price and market cap from DexScreener (deepest pool). null when unknown: it is never estimated. */
export async function getQuotes(mints: readonly string[], limit = 20): Promise<Map<string, Quote>> {
  const wanted = [...new Set(mints)].filter((m) => isValidAddress("solana", m));
  const demo = getConfig().mode === "demo";
  const out = new Map<string, Quote>();
  const missing: string[] = [];
  for (const m of wanted) {
    const hit = cache.get(m);
    if (demo) out.set(m, demoQuote(m));
    else if (hit && Date.now() - hit.at < TTL_MS) {
      if (hit.value) out.set(m, hit.value);
    } else missing.push(m);
  }
  if (!missing.length || getConfig().marketProvider === "none") return out;
  const provider = new DexScreenerMarketProvider();
  await Promise.all(missing.slice(0, limit).map(async (m) => {
    try {
      const pair = await provider.fetchPair("solana", m);
      // A pair quoted the other way round would give the price of the other token.
      const value = pair && pair.baseToken?.address === m ? { priceUsd: positive(Number(pair.priceUsd)), marketCapUsd: positive(pair.marketCap) } : null;
      if (cache.size > 2000) cache.clear();
      cache.set(m, { at: Date.now(), value });
      if (value) out.set(m, value);
    } catch (e) {
      logger.warn("market quote unavailable", { error: e instanceof Error ? e.message : String(e) });
    }
  }));
  return out;
}
