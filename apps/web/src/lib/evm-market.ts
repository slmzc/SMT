import "server-only";
import { dexSlug, safeLogoUrl, type EvmChain, type MarketSource } from "@smia/shared";
import { alchemyPrices } from "./alchemy-prices";
import { GECKO_BATCH, geckoTokens } from "./geckoterminal";
import { logger } from "./logger";
import { getMarketSwitches } from "./market-switches";
import { getConfig } from "./repository";

export interface EvmMarket { symbol: string | null; name: string | null; priceUsd: number | null; liquidityUsd: number | null; logoUrl: string | null; /** Where the price (or, without one, the listing) came from. */ source: MarketSource }

/** Keyless public endpoints: token constants and names only. Rate limited, with no guarantee. */
/** A price from a thinner market than this is not used: spam tokens are often listed with invented prices. */
export const MIN_LIQUIDITY_USD = 1_000;

export const PUBLIC_RPC: Record<EvmChain, string> = {
  ethereum: "https://ethereum-rpc.publicnode.com", base: "https://mainnet.base.org",
  bnb: "https://bsc-dataseed.bnbchain.org", robinhood: "https://rpc.mainnet.chain.robinhood.com",
};

export async function publicBatch(chain: EvmChain, calls: [string, unknown[]][]): Promise<unknown[]> {
  if (!calls.length) return [];
  const res = await fetch(PUBLIC_RPC[chain], {
    method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", signal: AbortSignal.timeout(6_000),
    body: JSON.stringify(calls.map(([method, params], id) => ({ jsonrpc: "2.0", id, method, params }))),
  });
  const body = res.ok ? ((await res.json()) as { id: number; result?: unknown }[]) : null;
  if (!Array.isArray(body)) throw new Error(`RPC ${res.status}`);
  const byId = new Map(body.map((r) => [r.id, r.result ?? null]));
  return calls.map((_, i) => byId.get(i) ?? null);
}

type Pair = { baseToken?: { address?: string; name?: string; symbol?: string }; priceUsd?: string; liquidity?: { usd?: number }; info?: { imageUrl?: string } };

/** Identity and price from the deepest listing where the token is the base token. */
export function parseEvmMarket(body: unknown, wanted: ReadonlySet<string>, into: Map<string, EvmMarket>): void {
  for (const p of Array.isArray(body) ? (body as Pair[]) : []) {
    const address = p?.baseToken?.address?.toLowerCase();
    if (!address || !wanted.has(address)) continue;
    const liquidity = p.liquidity?.usd ?? 0;
    if (into.has(address) && (into.get(address)!.liquidityUsd ?? 0) >= liquidity) continue;
    const price = Number(p.priceUsd);
    into.set(address, { symbol: p.baseToken?.symbol ?? null, name: p.baseToken?.name ?? null, priceUsd: price > 0 ? price : null, liquidityUsd: liquidity, logoUrl: safeLogoUrl(p.info?.imageUrl), source: "dexscreener" });
  }
}

const cache = new Map<string, { at: number; value: EvmMarket | null }>();
const FOUND_MS = 60_000;
const NOTHING_MS = 5 * 60_000;
const warn = (message: string, e: unknown) => logger.warn(message, { error: e instanceof Error ? e.message : "error" });

/**
 * Asked ten at a time because one answer holds a limited number of pairs, so a very popular token could crowd the others out.
 */
async function fromDexScreener(chain: EvmChain, addresses: readonly string[], out: Map<string, EvmMarket>): Promise<void> {
  const groups = Array.from({ length: Math.ceil(addresses.length / 10) }, (_, i) => addresses.slice(i * 10, i * 10 + 10));
  await Promise.all(groups.map(async (group) => {
    try {
      const res = await fetch(`https://api.dexscreener.com/tokens/v1/${dexSlug(chain)}/${group.join(",")}`, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(5_000) });
      if (res.ok) parseEvmMarket(await res.json(), new Set(group), out);
    } catch (e) {
      warn("evm market listing unavailable", e);
    }
  }));
}

/** Fills only what is still missing: a listing that already has a price keeps it. Returns the addresses actually asked. */
async function fromGeckoTerminal(chain: EvmChain, addresses: readonly string[], out: Map<string, EvmMarket>): Promise<Set<string>> {
  const asked = new Set<string>();
  const wanted = addresses.filter((a) => !out.get(a)?.priceUsd || !out.get(a)?.logoUrl);
  // At most two requests a call: the keyless limit is small.
  for (let i = 0; i < Math.min(wanted.length, GECKO_BATCH * 2); i += GECKO_BATCH) {
    const group = wanted.slice(i, i + GECKO_BATCH);
    try {
      for (const [address, t] of await geckoTokens(chain, group)) {
        const have = out.get(address);
        const takesPrice = !have?.priceUsd && t.priceUsd !== null;
        out.set(address, {
          symbol: have?.symbol ?? t.symbol, name: have?.name ?? t.name, logoUrl: have?.logoUrl ?? t.logoUrl,
          priceUsd: takesPrice ? t.priceUsd : have?.priceUsd ?? null,
          liquidityUsd: takesPrice || !have ? t.liquidityUsd : have.liquidityUsd,
          source: takesPrice || !have ? "geckoterminal" : have.source,
        });
      }
      group.forEach((a) => asked.add(a));
    } catch (e) {
      warn("geckoterminal unavailable", e);
      break;
    }
  }
  return asked;
}

/** Only for tokens no listing knows. A listing with thin liquidity is not overruled: that guard stops invented prices. */
async function fromAlchemy(chain: EvmChain, addresses: readonly string[], out: Map<string, EvmMarket>): Promise<void> {
  const unlisted = addresses.filter((a) => !out.get(a)?.priceUsd && !out.get(a)?.liquidityUsd);
  if (!unlisted.length) return;
  try {
    for (const [address, priceUsd] of await alchemyPrices(chain, unlisted)) {
      if (!unlisted.includes(address)) continue;
      const have = out.get(address);
      out.set(address, { symbol: have?.symbol ?? null, name: have?.name ?? null, logoUrl: have?.logoUrl ?? null, priceUsd, liquidityUsd: null, source: "alchemy" });
    }
  } catch (e) {
    warn("alchemy prices unavailable", e);
  }
}

/**
 * Market listings for up to 120 tokens: DexScreener, then GeckoTerminal and Alchemy for what is still missing.
 * A failure only leaves names and prices out.
 */
export async function getEvmMarket(chain: EvmChain, addresses: readonly string[]): Promise<Map<string, EvmMarket>> {
  const out = new Map<string, EvmMarket>();
  if (getConfig().marketProvider === "none") return out;
  const missing: string[] = [];
  for (const a of [...new Set(addresses)].slice(0, 120)) {
    const hit = cache.get(`${chain}:${a}`);
    if (hit && Date.now() - hit.at < (hit.value ? FOUND_MS : NOTHING_MS)) {
      if (hit.value) out.set(a, hit.value);
    } else missing.push(a);
  }
  if (!missing.length) return out;
  const on = await getMarketSwitches();
  const found = new Map<string, EvmMarket>();
  if (on.dexscreener) await fromDexScreener(chain, missing, found);
  const geckoAsked = on.geckoterminal ? await fromGeckoTerminal(chain, missing, found) : new Set<string>();
  if (on.alchemy) await fromAlchemy(chain, missing, found);
  if (cache.size > 3000) cache.clear();
  for (const a of missing) {
    const v = found.get(a);
    if (v) out.set(a, v);
    // "Nothing" is remembered only when the fallback really was asked (or is switched off).
    if (v || !on.geckoterminal || geckoAsked.has(a)) cache.set(`${chain}:${a}`, { at: Date.now(), value: v ?? null });
  }
  return out;
}
