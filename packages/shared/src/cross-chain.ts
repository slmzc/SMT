import { verifiedCoin, VERIFIED_COINS, type VerifiedCoin } from "./verified-coins";
import { CHAINS, type Chain } from "./types";

/**
 * Where else a coin trades, and at what price / depth. Pure logic: the web layer fetches market pairs and hands them over.
 *
 * Nothing here proves two contracts are "the same coin". Each other-network row says HOW it was matched (`basis`), and only
 * the stronger matches are used for the price comparison. A price difference is an observation of pool prices, not a
 * trading opportunity: bridging, fees, pool depth and time are not counted.
 */

export type MatchBasis =
  /** Both contracts are in the verified list under the same family (USDC, WETH …). */
  | "verified"
  /** Same address on another EVM chain. Often the same deployment, but nothing proves it. */
  | "same-address"
  /** Same symbol and same name. Anyone can copy both. */
  | "name-symbol"
  /** Same symbol only. Many unrelated tokens share a symbol. */
  | "symbol-only"
  /** The coin is a verified one and this contract with the same symbol is NOT in the verified list: probably an imitation. */
  | "lookalike";

export type LiquidityLevel = "none" | "very-thin" | "thin" | "moderate" | "deep" | "unknown";

export interface MarketPair {
  chain: Chain;
  /** The token whose price `priceUsd` is. */
  address: string;
  symbol: string;
  name: string;
  pairAddress?: string;
  dex?: string;
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
}

export interface ChainPresence {
  chain: Chain;
  address: string;
  symbol: string;
  name: string;
  /** "this" is the token the person is looking at. */
  basis: MatchBasis | "this";
  /** Price in the deepest pool of this contract. */
  priceUsd: number | null;
  /** Together over the listed pools where this token is the priced side. */
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  pairs: number;
  bestPair: string | null;
  dex: string | null;
  level: LiquidityLevel;
  /** Estimated price move of a 1,000 USD swap through the deepest pool (constant-product pool assumed). */
  impact1kPct: number | null;
  /** % difference to the reference row (the deepest of the compared rows); null for the reference or when not compared. */
  diffPct: number | null;
  /** Used in the price comparison. */
  compared: boolean;
}

export interface Spread {
  lowChain: Chain;
  highChain: Chain;
  pct: number;
  /** So large that a different token or a stale pool is the likelier reason. */
  suspicious: boolean;
  referenceChain: Chain;
}

export interface CrossChainPoint { at: string; spreadPct: number | null; rows: { chain: Chain; priceUsd: number | null; liquidityUsd: number | null }[] }

export interface CrossChainData {
  chain: Chain;
  address: string;
  symbol: string;
  name: string;
  rows: ChainPresence[];
  /** Chains with no market found for this coin. */
  missing: Chain[];
  spread: Spread | null;
  /** Earlier readings, oldest first, kept with the result. */
  history: CrossChainPoint[];
  source: "dexscreener" | "demo";
  /** The coin is in the verified list, so the other networks come from that list. */
  verified: boolean;
}

export const HISTORY_MAX = 30;
/** Pools below this are not used for the price comparison: their price cannot be reached with any size. */
export const COMPARE_MIN_LIQUIDITY_USD = 5_000;
export const SUSPICIOUS_SPREAD_PCT = 25;
export const IMPACT_TRADE_USD = 1_000;

const same = (chain: string, a: string, b: string) => (chain === "solana" ? a === b : a.toLowerCase() === b.toLowerCase());
const keyOf = (chain: string, address: string) => `${chain}|${chain === "solana" ? address : address.toLowerCase()}`;
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** USDbC is bridged USDC on Base; every other verified symbol is its own family. */
export const coinFamily = (symbol: string): string => {
  const s = symbol.toUpperCase();
  return s === "USDBC" ? "USDC" : s;
};

/** Verified contracts of the same coin on other chains (or other contracts of it on this chain). */
export function verifiedCounterparts(chain: string, address: string): VerifiedCoin[] {
  const me = verifiedCoin(chain, address);
  if (!me) return [];
  const family = coinFamily(me.symbol);
  return VERIFIED_COINS.filter((c) => coinFamily(c.symbol) === family && keyOf(c.chain, c.address) !== keyOf(chain, address));
}

export function liquidityLevel(usd: number | null): LiquidityLevel {
  if (usd === null || !Number.isFinite(usd)) return "unknown";
  if (usd <= 0) return "none";
  if (usd < 1_000) return "very-thin";
  if (usd < 10_000) return "thin";
  if (usd < 100_000) return "moderate";
  return "deep";
}

/** A swap of `tradeUsd` through a constant-product pool holding `poolUsd` in total moves the price by about this share. */
export function swapImpactPct(poolUsd: number | null, tradeUsd = IMPACT_TRADE_USD): number | null {
  if (poolUsd === null || !(poolUsd > 0)) return null;
  const side = poolUsd / 2;
  return round((tradeUsd / (side + tradeUsd)) * 100, 2);
}

function basisFor(base: { chain: Chain; address: string; symbol: string; name: string }, c: MarketPair): MatchBasis | null {
  const baseVerified = verifiedCoin(base.chain, base.address);
  const cand = verifiedCoin(c.chain, c.address);
  if (baseVerified) {
    if (cand && coinFamily(cand.symbol) === coinFamily(baseVerified.symbol)) return "verified";
    return coinFamily(c.symbol) === coinFamily(baseVerified.symbol) ? "lookalike" : null;
  }
  if (c.chain !== base.chain && c.chain !== "solana" && base.chain !== "solana" && same(c.chain, c.address, base.address)) return "same-address";
  const symbolEqual = norm(c.symbol) !== "" && norm(c.symbol) === norm(base.symbol);
  if (!symbolEqual) return null;
  return norm(c.name) !== "" && norm(c.name) === norm(base.name) ? "name-symbol" : "symbol-only";
}

const COMPARED: ReadonlySet<string> = new Set(["this", "verified", "same-address", "name-symbol"]);

/** Groups market pairs by contract, says how each contract relates to the token looked at, and compares prices. */
export function buildCrossChain(input: {
  base: { chain: Chain; address: string; symbol: string; name: string };
  pairs: readonly MarketPair[];
  source: CrossChainData["source"];
  previous?: CrossChainData | null;
  now?: Date;
}): CrossChainData {
  const { base } = input;
  const groups = new Map<string, MarketPair[]>();
  for (const p of input.pairs) {
    if (!CHAINS.includes(p.chain) || !p.address) continue;
    const k = keyOf(p.chain, p.address);
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  const baseKey = keyOf(base.chain, base.address);
  const rows: ChainPresence[] = [];
  for (const [k, list] of groups) {
    const sorted = [...list].sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0));
    const best = sorted[0]!;
    const isBase = k === baseKey;
    const basis = isBase ? "this" : basisFor(base, best);
    if (!basis) continue;
    const liq = sorted.some((p) => p.liquidityUsd !== null) ? sorted.reduce((n, p) => n + (p.liquidityUsd ?? 0), 0) : null;
    const vol = sorted.some((p) => p.volume24hUsd !== null) ? sorted.reduce((n, p) => n + (p.volume24hUsd ?? 0), 0) : null;
    rows.push({
      chain: best.chain, address: best.address, symbol: isBase ? base.symbol || best.symbol : best.symbol, name: isBase ? base.name || best.name : best.name, basis,
      priceUsd: best.priceUsd !== null && best.priceUsd > 0 ? best.priceUsd : null,
      liquidityUsd: liq, volume24hUsd: vol, pairs: sorted.length, bestPair: best.pairAddress ?? null, dex: best.dex ?? null,
      level: liquidityLevel(liq), impact1kPct: swapImpactPct(best.liquidityUsd), diffPct: null, compared: false,
    });
  }
  if (!rows.some((r) => r.basis === "this")) {
    rows.push({ chain: base.chain, address: base.address, symbol: base.symbol, name: base.name, basis: "this", priceUsd: null, liquidityUsd: null, volume24hUsd: null, pairs: 0, bestPair: null, dex: null, level: "unknown", impact1kPct: null, diffPct: null, compared: false });
  }

  // Price comparison: only stronger matches, only pools deep enough that the price can be reached.
  const usable = rows.filter((r) => COMPARED.has(r.basis) && r.priceUsd !== null && (r.liquidityUsd ?? 0) >= COMPARE_MIN_LIQUIDITY_USD);
  let spread: Spread | null = null;
  if (usable.length >= 2) {
    const ref = [...usable].sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))[0]!;
    for (const r of usable) { r.compared = true; r.diffPct = r === ref ? null : round((r.priceUsd! / ref.priceUsd! - 1) * 100, 2); }
    const byPrice = [...usable].sort((a, b) => a.priceUsd! - b.priceUsd!);
    const low = byPrice[0]!;
    const high = byPrice[byPrice.length - 1]!;
    const pct = round((high.priceUsd! / low.priceUsd! - 1) * 100, 2);
    spread = { lowChain: low.chain, highChain: high.chain, pct, suspicious: pct > SUSPICIOUS_SPREAD_PCT, referenceChain: ref.chain };
  }

  const order: Record<string, number> = { this: 0, verified: 1, "same-address": 2, "name-symbol": 3, "symbol-only": 4, lookalike: 5 };
  rows.sort((a, b) => order[a.basis]! - order[b.basis]! || (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0));
  const found = new Set(rows.filter((r) => COMPARED.has(r.basis) && r.pairs > 0).map((r) => r.chain));
  const verified = Boolean(verifiedCoin(base.chain, base.address));
  const now = (input.now ?? new Date()).toISOString();
  const point: CrossChainPoint = { at: now, spreadPct: spread?.pct ?? null, rows: rows.filter((r) => r.compared || r.basis === "this").map((r) => ({ chain: r.chain, priceUsd: r.priceUsd, liquidityUsd: r.liquidityUsd })) };
  return {
    chain: base.chain, address: base.address, symbol: base.symbol, name: base.name, rows,
    missing: CHAINS.filter((c) => !found.has(c)),
    spread, history: [...(input.previous?.history ?? []), point].slice(-HISTORY_MAX), source: input.source, verified,
  };
}
