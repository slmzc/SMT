import "server-only";
import { EVM_CHAINS, finishChain, leaseBudget, networkChunks, parsePortfolio, utcDay, type PortfolioChain, type PortfolioToken } from "@smia/shared";
import { countedUsd, getEvmBalances } from "./evm-read";
import { logger } from "./logger";
import { getRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";

const PROVIDER = "alchemy:portfolio";
const CHUNK = 5;
const MAX_PAGES = 2;
const cache = new Map<string, { at: number; value: PortfolioChain[] }>();

/** One Portfolio API request for a few networks, following its pages. Messages never carry the URL, which holds the key. */
async function readChunk(key: string, address: string, networks: string[], spend: () => boolean): Promise<PortfolioChain[] | "rejected" | null> {
  const found: PortfolioChain[] = [];
  let pageKey: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    if (!spend()) return found.length ? found : null;
    let res: Response;
    try {
      res = await fetch(`https://api.g.alchemy.com/data/v1/${key}/assets/tokens/by-address`, {
        method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(20_000),
        body: JSON.stringify({ addresses: [{ address, networks }], withMetadata: true, withPrices: true, includeNativeTokens: true, includeErc20Tokens: true, ...(pageKey ? { pageKey } : {}) }),
      });
    } catch {
      return found.length ? found : null;
    }
    if (res.status === 400) return found.length ? found : "rejected";
    if (!res.ok) {
      logger.warn("portfolio read failed", { status: res.status });
      return found.length ? found : null;
    }
    const body = (await res.json().catch(() => null)) as { data?: { pageKey?: unknown } } | null;
    found.push(...parsePortfolio(body));
    pageKey = typeof body?.data?.pageKey === "string" ? body.data.pageKey : undefined;
    if (!pageKey) break;
  }
  return found;
}

/** Merge pages of the same chain. */
function merge(parts: PortfolioChain[]): PortfolioChain[] {
  const by = new Map<string, PortfolioToken[]>();
  for (const p of parts) by.set(p.chain, [...(by.get(p.chain) ?? []), ...p.tokens]);
  return [...by].map(([chain, tokens]) => finishChain(chain as PortfolioChain["chain"], tokens)).sort((a, b) => b.totalUsd - a.totalUsd);
}

/** The four chains that have their own key: used when the multi-network read is not available. */
async function fallback(address: string): Promise<PortfolioChain[] | null> {
  const rows = await Promise.all(EVM_CHAINS.map(async (chain) => ({ chain, b: await getEvmBalances(chain, address) })));
  const out = rows.flatMap(({ chain, b }) => {
    if (!b) return [];
    const tokens: PortfolioToken[] = [];
    if (b.native > 0) tokens.push({ address: null, symbol: null, name: null, amount: b.native, priceUsd: b.nativeUsd !== null ? b.nativeUsd / b.native : null, valueUsd: b.nativeUsd, logoUrl: null });
    for (const t of b.tokens) tokens.push({ address: t.address, symbol: t.symbol, name: t.name, amount: t.amount, priceUsd: t.priceUsd, valueUsd: t.priceSource === "alchemy" ? null : t.valueUsd, logoUrl: t.logoUrl });
    return tokens.length ? [{ ...finishChain(chain, tokens), totalUsd: countedUsd(b) }] : [];
  });
  return rows.some((r) => r.b) ? out : null;
}

/** Holdings of an address on every supported EVM network. null = nothing could be read (demo mode, no key, or budget used up). */
export async function scanPortfolio(address: string): Promise<PortfolioChain[] | null> {
  try {
    const cfg = await getRuntimeConfig();
    if (cfg.mode !== "live") return null;
    const hit = cache.get(address);
    if (hit && Date.now() - hit.at < 5 * 60_000) return hit.value;
    const key = Object.values(cfg.alchemyKeys).find(Boolean);
    let result: PortfolioChain[] | null = null;
    if (key) {
      const chunks = networkChunks(CHUNK);
      const calls = chunks.length * 2;
      const repo = await getRepository();
      const day = utcDay(new Date());
      const lease = await leaseBudget(repo, { provider: PROVIDER, day, calls, dailyCap: cfg.dailyApiCap });
      let used = 0;
      try {
        if (lease.granted >= chunks.length) {
          const spend = () => (used < lease.granted ? (used++, true) : false);
          const parts = await Promise.all(chunks.map(async (networks) => {
            const first = await readChunk(key, address, networks, spend);
            // One network this key cannot serve rejects the whole request: ask again one by one.
            if (first !== "rejected") return first ?? [];
            const single = await Promise.all(networks.map((n) => readChunk(key, address, [n], spend)));
            return single.flatMap((s) => (Array.isArray(s) ? s : []));
          }));
          const all = merge(parts.flat());
          result = all.length ? all : null;
        }
      } finally {
        await lease.wallets(repo).addProviderUsage(PROVIDER, day, used);
        await lease.release();
      }
    }
    result ??= await fallback(address);
    if (result) {
      if (cache.size > 200) cache.clear();
      cache.set(address, { at: Date.now(), value: result });
    }
    return result;
  } catch (e) {
    logger.warn("portfolio scan failed", { error: e instanceof Error ? e.name : "error" });
    return null;
  }
}
