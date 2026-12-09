import "server-only";
import {
  BURN_ADDRESSES, POOL_SELECTORS, POOL_TOPICS, addressTopic, classifyLp, compareReadings, decodeCreatedLog, factoriesFor, parseReserves, parseSqrtPrice,
  uniquePools, v2Price, v3Price, type EvmChain, type LpReport, type PoolKind,
} from "@smia/shared";
import type { AlchemyProvider } from "./alchemy";
import { DexScreenerMarketProvider } from "./dexscreener-market";
import { budgeted } from "./evm-read";
import { transfers } from "./evm-intel";

type Rpc = AlchemyProvider["rpc"];

const MAX_POOLS = 8;
const LP_POOLS = 3;
const MINT_HOLDERS = 6;
const CALLS = 95;

export interface PoolRead {
  pool: string;
  dex: string;
  kind: PoolKind;
  fee: number | null;
  block: number | null;
  /** The other token of the pair. */
  quote: string;
  /** Price of the token in units of the quote token, from the pool's own state. */
  priceInQuote: number | null;
  /** Whole-pool value in USD from the chain (v2: twice the pair-token reserve; v3: the pool's token balances); only when the pair token is the one the market source prices. */
  tvlUsd: number | null;
  isMain: boolean;
  /** Price gap to the main pool (same quote token only). */
  gapVsMainPct: number | null;
  /** The factory contract the pool says it belongs to (v3 pools only). */
  factory: string | null;
  /** Value the market source reports for this pool (only set for its own pool). */
  sourceLiquidityUsd: number | null;
  /** Where the liquidity tokens sit. Only v2 pools have them; v3 positions are NFTs. */
  lp: LpReport | null;
  topHolderIsContract: boolean | null;
}

export interface PoolAnalysisData {
  token: string;
  pools: PoolRead[];
  /** Pools found from the factories' creation events, before the cap. */
  found: number;
  /** The market source's best pool, read straight from the chain. */
  verify: { pool: string; status: "match" | "differs" | "unknown"; gapPct: number | null; chainPrice: number | null; sourcePrice: number | null } | null;
  /** The market source's best pool is not one of the scanned factories' pools. */
  mainOutsideScan: string | null;
  /** Factory event searches made, and how many the provider refused. */
  search: { queries: number; failed: number };
}

const lower = (a: string) => a.toLowerCase();
const word = (a: string) => a.slice(2).toLowerCase().padStart(64, "0");
const asBig = (v: unknown): bigint | null => (typeof v === "string" && /^0x[0-9a-fA-F]+$/.test(v) ? BigInt(v) : null);
const asAddr = (v: unknown): string | null => (typeof v === "string" && /^0x[0-9a-fA-F]{64}$/.test(v) ? `0x${v.slice(26).toLowerCase()}` : null);

async function call(rpc: Rpc, to: string, data: string): Promise<string | null> {
  try {
    const r = await rpc("eth_call", [{ to, data }, "latest"]);
    return typeof r === "string" && r.length > 2 ? r : null;
  } catch {
    return null;
  }
}

/** null when the provider refused the query (for example a block-range or result-size limit), [] when there is simply nothing. */
async function logs(rpc: Rpc, address: string, topics: (string | null)[]): Promise<Record<string, string>[] | null> {
  try {
    const r = await rpc("eth_getLogs", [{ fromBlock: "0x0", toBlock: "latest", address, topics }]);
    return Array.isArray(r) ? (r as Record<string, string>[]) : [];
  } catch {
    return null;
  }
}

/** Pools of one token created by the known factories (both sides of the pair). */
async function findPools(rpc: Rpc, chain: EvmChain, token: string) {
  const t = addressTopic(token);
  const out: (ReturnType<typeof decodeCreatedLog> & { dex: string })[] = [];
  let failed = 0;
  let queries = 0;
  await Promise.all(factoriesFor(chain).flatMap((f) => {
    const sig = f.kind === "v2" ? POOL_TOPICS.pairCreated : POOL_TOPICS.poolCreated;
    return [[sig, t], [sig, null, t]].map(async (topics) => {
      queries++;
      const got = await logs(rpc, f.address, topics as (string | null)[]);
      if (got === null) { failed++; return; }
      for (const l of got) {
        const d = decodeCreatedLog(f.kind, l);
        if (d) out.push({ ...d, dex: f.dex });
      }
    });
  }));
  const dexOf = new Map(out.map((p) => [p!.pool, p!.dex]));
  const pools = uniquePools(out.filter((p): p is NonNullable<typeof p> => p !== null)).map((p) => ({ ...p, dex: dexOf.get(p.pool) ?? "" }))
    .sort((a, b) => (b.block ?? 0) - (a.block ?? 0));
  return { pools, failed, queries };
}

/** Who holds a v2 pool's liquidity tokens: burn addresses plus the first minters (the pool provider). */
async function readLp(rpc: Rpc, pool: string): Promise<{ lp: LpReport; topIsContract: boolean | null } | null> {
  const supply = asBig(await call(rpc, pool, POOL_SELECTORS.totalSupply));
  if (supply === null || supply === 0n) return null;
  const minted = await transfers(rpc, { fromAddress: BURN_ADDRESSES[0], contractAddresses: [pool], category: ["erc20"], order: "asc", maxCount: "0x14" }).catch(() => ({ list: [] }));
  const who = [...new Set([...BURN_ADDRESSES, ...minted.list.map((t) => lower(t.to))])].slice(0, BURN_ADDRESSES.length + MINT_HOLDERS);
  const bal = await Promise.all(who.map(async (a) => ({ address: a, balance: asBig(await call(rpc, pool, POOL_SELECTORS.balanceOf + word(a))) ?? 0n })));
  const lp = classifyLp(bal, supply, new Set());
  let topIsContract: boolean | null = null;
  if (lp.topHolder) {
    const code = await rpc("eth_getCode", [lp.topHolder.address, "latest"]).catch(() => null);
    topIsContract = typeof code === "string" ? code.length > 2 : null;
  }
  return { lp, topIsContract };
}

export async function readPoolAnalysis(rpc: Rpc, chain: EvmChain, token: string): Promise<PoolAnalysisData> {
  const tok = lower(token);
  const [dex, search] = await Promise.all([
    new DexScreenerMarketProvider().fetchPair(chain, token).catch(() => null),
    findPools(rpc, chain, token),
  ]);
  const found = search.pools;
  const mainAddr = dex?.pairAddress && /^0x[0-9a-fA-F]{40}$/.test(dex.pairAddress) ? lower(dex.pairAddress) : null;
  const dexBase = lower(dex?.baseToken?.address ?? "") === tok;
  const dexQuote = lower(dex?.quoteToken?.address ?? "");
  const native = dexBase && dex?.priceNative ? Number(dex.priceNative) : null;
  const usd = dexBase && dex?.priceUsd ? Number(dex.priceUsd) : null;
  const quoteUsd = native && usd && native > 0 && usd > 0 ? usd / native : null;

  // The market source's own pool is always read; it may come from a factory that is not scanned.
  type Candidate = { pool: string; dex: string; kind: PoolKind | null; fee: number | null; block: number | null; token0: string | null; token1: string | null };
  const list: Candidate[] = found.map((p) => ({ pool: p.pool, dex: p.dex, kind: p.kind, fee: p.fee, block: p.block, token0: p.token0, token1: p.token1 }));
  const mainOutsideScan = mainAddr && !list.some((p) => p.pool === mainAddr) ? mainAddr : null;
  if (mainOutsideScan) list.unshift({ pool: mainOutsideScan, dex: dex?.dexId ?? "?", kind: null, fee: null, block: null, token0: null, token1: null });
  list.sort((a, b) => Number(b.pool === mainAddr) - Number(a.pool === mainAddr));
  const picked = list.slice(0, MAX_POOLS);

  const decimals = new Map<string, number>();
  const decOf = async (a: string) => {
    if (!decimals.has(a)) {
      const v = asBig(await call(rpc, a, POOL_SELECTORS.decimals));
      decimals.set(a, v !== null && v <= 36n ? Number(v) : 18);
    }
    return decimals.get(a)!;
  };

  const settled = await Promise.allSettled(picked.map(async (c, i): Promise<PoolRead | null> => {
    let { token0, token1, kind } = c;
    if (!token0 || !token1) {
      token0 = asAddr(await call(rpc, c.pool, POOL_SELECTORS.token0));
      token1 = asAddr(await call(rpc, c.pool, POOL_SELECTORS.token1));
    }
    if (!token0 || !token1) return null;
    const tokenIs0 = token0 === tok;
    if (!tokenIs0 && token1 !== tok) return null;
    const quote = tokenIs0 ? token1 : token0;
    const [d0, d1] = await Promise.all([decOf(token0), decOf(token1)]);
    let priceInQuote: number | null = null;
    let tvlUsd: number | null = null;
    let reserves: ReturnType<typeof parseReserves> = null;
    if (kind !== "v3") {
      reserves = parseReserves((await call(rpc, c.pool, POOL_SELECTORS.getReserves)) ?? "");
      if (reserves) kind = "v2";
    }
    if (!kind || kind === "v3") {
      const sqrt = parseSqrtPrice((await call(rpc, c.pool, POOL_SELECTORS.slot0)) ?? "");
      if (sqrt !== null) { kind = "v3"; priceInQuote = v3Price(sqrt, d0, d1, tokenIs0); }
    }
    if (kind === "v2" && reserves) {
      priceInQuote = v2Price(reserves, d0, d1, tokenIs0);
      if (quoteUsd !== null && quote === dexQuote) {
        const q = Number(tokenIs0 ? reserves.reserve1 : reserves.reserve0) / 10 ** (tokenIs0 ? d1 : d0);
        tvlUsd = q * quoteUsd * 2;
      }
    }
    if (!kind) return null;
    let factory: string | null = null;
    if (kind === "v3") {
      factory = asAddr(await call(rpc, c.pool, POOL_SELECTORS.factory));
      if (quoteUsd !== null && quote === dexQuote && priceInQuote !== null) {
        const [bt, bq] = await Promise.all([asBig(await call(rpc, token, POOL_SELECTORS.balanceOf + word(c.pool))), asBig(await call(rpc, quote, POOL_SELECTORS.balanceOf + word(c.pool)))]);
        const dTok = tokenIs0 ? d0 : d1;
        const dQuo = tokenIs0 ? d1 : d0;
        if (bt !== null && bq !== null) tvlUsd = (Number(bq) / 10 ** dQuo + (Number(bt) / 10 ** dTok) * priceInQuote) * quoteUsd;
      }
    }
    let lp: LpReport | null = null;
    let topHolderIsContract: boolean | null = null;
    if (kind === "v2" && i < LP_POOLS) {
      const r = await readLp(rpc, c.pool);
      if (r) { lp = r.lp; topHolderIsContract = r.topIsContract; }
    }
    return { pool: c.pool, dex: c.dex, kind, fee: c.fee, block: c.block, quote, priceInQuote, tvlUsd, isMain: c.pool === mainAddr, gapVsMainPct: null, factory, sourceLiquidityUsd: c.pool === mainAddr && typeof dex?.liquidity?.usd === "number" ? dex.liquidity.usd : null, lp, topHolderIsContract };
  }));
  const pools = settled.flatMap((s) => (s.status === "fulfilled" && s.value ? [s.value] : []));

  const main = pools.find((p) => p.isMain) ?? null;
  for (const p of pools) {
    if (main && !p.isMain && p.quote === main.quote && p.priceInQuote && main.priceInQuote) p.gapVsMainPct = ((p.priceInQuote - main.priceInQuote) / main.priceInQuote) * 100;
  }
  const cmp = main ? compareReadings(native, main.priceInQuote) : null;
  return {
    token: tok,
    pools,
    found: found.length,
    verify: main && cmp ? { pool: main.pool, status: cmp.status, gapPct: cmp.gapPct, chainPrice: main.priceInQuote, sourcePrice: native } : null,
    mainOutsideScan,
    search: { queries: search.queries, failed: search.failed },
  };
}

/** Pool reads for one token within the chain's daily cap (cached 5 minutes). null without live mode, key or budget. */
export const getPoolAnalysis = (chain: EvmChain, token: string) => budgeted(chain, `pools:${token.toLowerCase()}`, CALLS, (rpc) => readPoolAnalysis(rpc, chain, token));
