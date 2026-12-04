import "server-only";
import {
  buildCrossChain, verifiedCoin, verifiedCounterparts, type Chain, type CrossChainData, type MarketPair,
} from "@smia/shared";
import { loadOrRead, storedResult, type Stored } from "./evm-snapshot";
import { logger } from "./logger";
import { getMarketSwitches } from "./market-switches";
import { getRuntimeConfig } from "./runtime-settings";
import type { DexPair } from "./dexscreener-market";

const BASE_URL = "https://api.dexscreener.com";
const CHAIN_MAP: Record<string, Chain> = { solana: "solana", base: "base", ethereum: "ethereum", bnb: "bnb", bsc: "bnb", robinhood: "robinhood" };
/** DexScreener takes up to 30 addresses in one request. */
const BATCH = 30;
const CANDIDATE_MAX = 12;

async function getPairs(path: string): Promise<DexPair[]> {
  const res = await fetch(`${BASE_URL}${path}`, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`DexScreener ${res.status}`);
  const body = (await res.json()) as { pairs?: DexPair[] | null };
  return Array.isArray(body.pairs) ? body.pairs : [];
}

const sameAddr = (chain: string, a?: string, b?: string) => Boolean(a && b) && (chain === "solana" ? a === b : a!.toLowerCase() === b!.toLowerCase());

/** One MarketPair per pool, priced in the pool's BASE token (the quote side's price is not given). */
export function toMarketPairs(pairs: readonly DexPair[]): MarketPair[] {
  return pairs.flatMap((p) => {
    const chain = CHAIN_MAP[String(p.chainId ?? "").toLowerCase()];
    const t = p.baseToken;
    if (!chain || !t?.address) return [];
    const price = p.priceUsd ? Number(p.priceUsd) : null;
    return [{
      chain, address: chain === "solana" ? t.address : t.address.toLowerCase(), symbol: t.symbol ?? "", name: t.name ?? "",
      pairAddress: p.pairAddress, dex: p.dexId, priceUsd: price !== null && Number.isFinite(price) ? price : null,
      liquidityUsd: typeof p.liquidity?.usd === "number" ? p.liquidity.usd : null, volume24hUsd: typeof p.volume?.h24 === "number" ? p.volume.h24 : null,
    }];
  });
}

async function readLive(chain: Chain, token: string, previous: CrossChainData | null): Promise<CrossChainData | null> {
  if (!(await getMarketSwitches()).dexscreener) return null;
  try {
    const mine = await getPairs(`/latest/dex/tokens/${encodeURIComponent(token)}`);
    const own = mine.find((p) => CHAIN_MAP[String(p.chainId ?? "").toLowerCase()] === chain && (sameAddr(chain, p.baseToken?.address, token) || sameAddr(chain, p.quoteToken?.address, token)));
    const t = own && sameAddr(chain, own.baseToken?.address, token) ? own.baseToken : own?.quoteToken;
    const verified = verifiedCoin(chain, token);
    const symbol = verified?.symbol ?? t?.symbol ?? "";
    const name = verified?.name ?? t?.name ?? "";
    let pairs = [...mine];
    if (symbol) {
      // Candidates: the verified contracts of the same coin, plus whatever the symbol search turns up.
      const found = await getPairs(`/latest/dex/search?q=${encodeURIComponent(symbol)}`).catch(() => []);
      const addrs = new Set<string>(verifiedCounterparts(chain, token).map((c) => c.address));
      for (const m of toMarketPairs(found).filter((p) => p.symbol.toLowerCase() === symbol.toLowerCase()).sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))) {
        if (addrs.size >= CANDIDATE_MAX) break;
        addrs.add(m.address);
      }
      addrs.delete(token);
      pairs = [...pairs, ...found];
      const list = [...addrs];
      for (let i = 0; i < list.length; i += BATCH) pairs = [...pairs, ...(await getPairs(`/latest/dex/tokens/${list.slice(i, i + BATCH).map(encodeURIComponent).join(",")}`).catch(() => []))];
    }
    return buildCrossChain({ base: { chain, address: token, symbol, name }, pairs: toMarketPairs(pairs), source: "dexscreener", previous });
  } catch (e) {
    logger.warn("cross-chain: unavailable", { chain, error: e instanceof Error ? e.message : "error" });
    return null;
  }
}

/** Invented markets so the page can be tried without a provider. Every row is synthetic. */
function demo(chain: Chain, token: string, previous: CrossChainData | null): CrossChainData {
  const mk = (c: Chain, address: string, price: number, liq: number, name = "Synthetic Coin"): MarketPair => ({ chain: c, address, symbol: "SYNTH", name, priceUsd: price, liquidityUsd: liq, volume24hUsd: liq / 4, dex: "demo-dex", pairAddress: `${c}-pool` });
  const others: Chain[] = (["ethereum", "base", "bnb", "solana"] as Chain[]).filter((c) => c !== chain).slice(0, 3);
  const pairs = [
    mk(chain, token, 0.0421, 180_000),
    mk(others[0]!, others[0] === "solana" ? "DemoMint111111111111111111111111111111111111" : "0x" + "d".repeat(40), 0.0434, 42_000),
    mk(others[1]!, others[1] === "solana" ? "DemoMint222222222222222222222222222222222222" : "0x" + "e".repeat(40), 0.0419, 3_200),
    mk(others[2]!, others[2] === "solana" ? "DemoMint333333333333333333333333333333333333" : "0x" + "f".repeat(40), 0.9, 90_000, "Different Coin"),
  ];
  return buildCrossChain({ base: { chain, address: token, symbol: "SYNTH", name: "Synthetic Coin" }, pairs, source: "demo", previous });
}

/** Demo mode saves nothing, so a demo read is only remembered by this server process, to behave like a saved one. */
const demoKept = ((globalThis as { __smiaDemoCross?: Map<string, Stored<CrossChainData>> }).__smiaDemoCross ??= new Map());

export interface CrossChoice { read: boolean; again?: boolean }

/** Stored result without being asked; a read only when asked (`read`) or replaced (`again`). */
export async function loadCrossChain(chain: Chain, token: string, o: CrossChoice): Promise<Stored<CrossChainData> | null> {
  const cfg = await getRuntimeConfig();
  const asked = o.read || Boolean(o.again);
  const old = await storedResult<CrossChainData>("cross_chain", chain, token);
  if (cfg.mode === "demo") {
    const k = `${chain}|${token}`;
    if (!asked) return demoKept.get(k) ?? old;
    const fresh: Stored<CrossChainData> = { data: demo(chain, token, demoKept.get(k)?.data ?? old?.data ?? null), observedAt: new Date().toISOString(), saved: false };
    demoKept.set(k, fresh);
    return fresh;
  }
  if (!asked) return old;
  return loadOrRead<CrossChainData>("cross_chain", chain, token, async () => (cfg.mode === "live" ? readLive(chain, token, old?.data ?? null) : null), o.again);
}
