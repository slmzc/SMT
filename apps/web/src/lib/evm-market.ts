import "server-only";
import { dexSlug, safeLogoUrl, type EvmChain } from "@smia/shared";
import { logger } from "./logger";

export interface EvmMarket { symbol: string | null; name: string | null; priceUsd: number | null; liquidityUsd: number | null; logoUrl: string | null }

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
    into.set(address, { symbol: p.baseToken?.symbol ?? null, name: p.baseToken?.name ?? null, priceUsd: price > 0 ? price : null, liquidityUsd: liquidity, logoUrl: safeLogoUrl(p.info?.imageUrl) });
  }
}

const cache = new Map<string, { at: number; value: EvmMarket }>();

/**
 * DexScreener listings for up to 120 tokens. Asked ten at a time because one answer holds a limited number of pairs, so a
 * very popular token could crowd the others out. A failure only leaves names and prices out.
 */
export async function getEvmMarket(chain: EvmChain, addresses: readonly string[]): Promise<Map<string, EvmMarket>> {
  const out = new Map<string, EvmMarket>();
  const missing: string[] = [];
  for (const a of [...new Set(addresses)].slice(0, 120)) {
    const hit = cache.get(`${chain}:${a}`);
    if (hit && Date.now() - hit.at < 60_000) out.set(a, hit.value);
    else missing.push(a);
  }
  const groups = Array.from({ length: Math.ceil(missing.length / 10) }, (_, i) => missing.slice(i * 10, i * 10 + 10));
  await Promise.all(groups.map(async (group) => {
    try {
      const res = await fetch(`https://api.dexscreener.com/tokens/v1/${dexSlug(chain)}/${group.join(",")}`, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(5_000) });
      if (!res.ok) return;
      const found = new Map<string, EvmMarket>();
      parseEvmMarket(await res.json(), new Set(group), found);
      if (cache.size > 3000) cache.clear();
      for (const [a, v] of found) {
        cache.set(`${chain}:${a}`, { at: Date.now(), value: v });
        out.set(a, v);
      }
    } catch (e) {
      logger.warn("evm market listing unavailable", { error: e instanceof Error ? e.name : "error" });
    }
  }));
  return out;
}
