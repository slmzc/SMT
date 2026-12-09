/**
 * Pool analysis: pure logic only (no network). Everything here works on values that were read elsewhere, so it can be tested
 * without a provider. Nothing in this file is a safety verdict: the results are observed figures plus plain labels.
 */

/** Event and call identifiers (keccak-256 of the signatures; checked in tests). */
export const POOL_TOPICS = {
  pairCreated: "0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9",
  poolCreated: "0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118",
} as const;

export const POOL_SELECTORS = {
  token0: "0x0dfe1681",
  token1: "0xd21220a7",
  getReserves: "0x0902f1ac",
  slot0: "0x3850c7bd",
  liquidity: "0x1a686502",
  fee: "0xddca3f43",
  totalSupply: "0x18160ddd",
  balanceOf: "0x70a08231",
  decimals: "0x313ce567",
  factory: "0xc45a0155",
} as const;

/** Addresses whose LP tokens can never move again. */
export const BURN_ADDRESSES = ["0x0000000000000000000000000000000000000000", "0x000000000000000000000000000000000000dead"] as const;

export type PoolKind = "v2" | "v3";
export interface FactoryRef { chain: string; kind: PoolKind; dex: string; address: string }

/** Well-known factories. Only these are scanned; a pool from any other factory is not found by event search. */
export const FACTORIES: readonly FactoryRef[] = [
  { chain: "ethereum", kind: "v2", dex: "Uniswap v2", address: "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f" },
  { chain: "ethereum", kind: "v3", dex: "Uniswap v3", address: "0x1F98431c8aD98523631AE4a59f267346ea31F984" },
  { chain: "base", kind: "v2", dex: "Uniswap v2", address: "0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6" },
  { chain: "base", kind: "v3", dex: "Uniswap v3", address: "0x33128a8fC17869897dcE68Ed026d694621f6FDfD" },
  { chain: "bnb", kind: "v2", dex: "PancakeSwap v2", address: "0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73" },
  { chain: "bnb", kind: "v3", dex: "PancakeSwap v3", address: "0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865" },
];

export const factoriesFor = (chain: string): FactoryRef[] => FACTORIES.filter((f) => f.chain === chain);

const ADDR = /^0x[0-9a-fA-F]{40}$/;
const HEX32 = /^0x[0-9a-fA-F]{64}$/;

/** 32-byte topic for an address (for eth_getLogs filters). */
export function addressTopic(address: string): string {
  if (!ADDR.test(address)) throw new Error("not an address");
  return `0x${"0".repeat(24)}${address.slice(2).toLowerCase()}`;
}

const topicAddress = (t: string): string | null => (HEX32.test(t) ? `0x${t.slice(26).toLowerCase()}` : null);

export interface CreatedPool { kind: PoolKind; token0: string; token1: string; pool: string; fee: number | null; block: number | null; tx: string | null }
export interface RawLog { address?: string; topics?: string[]; data?: string; blockNumber?: string; transactionHash?: string }

/** Reads one PairCreated (v2) or PoolCreated (v3) log. null when the log does not look like one. */
export function decodeCreatedLog(kind: PoolKind, log: RawLog): CreatedPool | null {
  const topics = log.topics ?? [];
  const data = log.data ?? "";
  if (topics[0]?.toLowerCase() !== (kind === "v2" ? POOL_TOPICS.pairCreated : POOL_TOPICS.poolCreated)) return null;
  const token0 = topicAddress(topics[1] ?? "");
  const token1 = topicAddress(topics[2] ?? "");
  if (!token0 || !token1) return null;
  const words = data.startsWith("0x") ? data.slice(2) : "";
  let pool: string | null = null;
  let fee: number | null = null;
  if (kind === "v2") {
    if (words.length < 64) return null;
    pool = `0x${words.slice(24, 64).toLowerCase()}`;
  } else {
    if (words.length < 128) return null;
    pool = `0x${words.slice(64 + 24, 128).toLowerCase()}`;
    const f = topics[3] && HEX32.test(topics[3]) ? parseInt(topics[3].slice(2), 16) : NaN;
    fee = Number.isFinite(f) ? f : null;
  }
  if (!ADDR.test(pool)) return null;
  const block = log.blockNumber ? parseInt(log.blockNumber, 16) : NaN;
  return { kind, token0, token1, pool, fee, block: Number.isFinite(block) ? block : null, tx: log.transactionHash ?? null };
}

/** Same pool seen twice (the token can be token0 and token1 in different searches) is kept once. */
export function uniquePools(list: readonly CreatedPool[]): CreatedPool[] {
  const seen = new Set<string>();
  return list.filter((p) => (seen.has(p.pool) ? false : (seen.add(p.pool), true)));
}

const big = (hex: string): bigint | null => (/^0x[0-9a-fA-F]+$/.test(hex) ? BigInt(hex) : null);

/** Splits an eth_call result into 32-byte words. */
export function words(result: string): string[] {
  const h = result.startsWith("0x") ? result.slice(2) : result;
  const out: string[] = [];
  for (let i = 0; i + 64 <= h.length; i += 64) out.push(`0x${h.slice(i, i + 64)}`);
  return out;
}

/** getReserves() → reserve0, reserve1 (uint112 each, first two words). */
export function parseReserves(result: string): { reserve0: bigint; reserve1: bigint } | null {
  const w = words(result);
  if (w.length < 2) return null;
  const a = big(w[0]!);
  const b = big(w[1]!);
  return a === null || b === null ? null : { reserve0: a, reserve1: b };
}

/** slot0() → sqrtPriceX96 (first word). The word is unsigned for any real pool. */
export function parseSqrtPrice(result: string): bigint | null {
  const w = words(result);
  return w.length ? big(w[0]!) : null;
}

const SCALE = (d: number) => 10 ** Math.max(0, Math.min(36, d));
const num = (v: bigint, dec: number) => Number(v) / SCALE(dec);

/** Price of the token in units of the other token, from v2 reserves. */
export function v2Price(r: { reserve0: bigint; reserve1: bigint }, dec0: number, dec1: number, tokenIs0: boolean): number | null {
  const a = num(r.reserve0, dec0);
  const b = num(r.reserve1, dec1);
  if (!(a > 0) || !(b > 0)) return null;
  return tokenIs0 ? b / a : a / b;
}

/** Price of the token in units of the other token, from a v3 sqrt price. */
export function v3Price(sqrtPriceX96: bigint, dec0: number, dec1: number, tokenIs0: boolean): number | null {
  const s = Number(sqrtPriceX96) / 2 ** 96;
  if (!(s > 0) || !Number.isFinite(s)) return null;
  const token1PerToken0 = s * s * 10 ** (dec0 - dec1);
  if (!(token1PerToken0 > 0) || !Number.isFinite(token1PerToken0)) return null;
  return tokenIs0 ? token1PerToken0 : 1 / token1PerToken0;
}

export type Agreement = "match" | "differs" | "unknown";

/** Compares the price the chain gives with the one the market source gave. `tolerancePct` is the allowed gap. */
export function compareReadings(sourceUsd: number | null | undefined, chainUsd: number | null | undefined, tolerancePct = 5): { status: Agreement; gapPct: number | null } {
  if (typeof sourceUsd !== "number" || typeof chainUsd !== "number" || !(sourceUsd > 0) || !(chainUsd > 0)) return { status: "unknown", gapPct: null };
  const gapPct = ((chainUsd - sourceUsd) / sourceUsd) * 100;
  return { status: Math.abs(gapPct) <= tolerancePct ? "match" : "differs", gapPct };
}

/** Value of one side of a v2 pool in USD, doubled for the whole pool (equal-value assumption). */
export function v2PoolUsd(r: { reserve0: bigint; reserve1: bigint }, dec0: number, dec1: number, token0Usd: number | null, token1Usd: number | null): number | null {
  const a = token0Usd !== null && token0Usd > 0 ? num(r.reserve0, dec0) * token0Usd : null;
  const b = token1Usd !== null && token1Usd > 0 ? num(r.reserve1, dec1) * token1Usd : null;
  if (a !== null && b !== null) return a + b;
  const one = a ?? b;
  return one === null ? null : one * 2;
}

// ── LP safety ────────────────────────────────────────────────────────────────────────────────────

export interface LpHolder { address: string; balance: bigint }
export type LpVerdict = "burned" | "locked" | "burned_or_locked" | "one_holder" | "spread" | "not_assessable";

export interface LpReport {
  verdict: LpVerdict;
  burnedPct: number;
  lockedPct: number;
  /** Largest holder that is neither a burn address nor a known locker. */
  topHolder: { address: string; pct: number } | null;
  /** Share of the supply that the listed holders cover; the rest was not read. */
  coveredPct: number;
}

const pct = (n: bigint, total: bigint) => Number((n * 10000n) / total) / 100;

/**
 * Where a v2 pool's liquidity tokens sit. `lockers` is a set of lower-case addresses of known lock contracts (the registry).
 * Only holders that were passed in are counted, so `coveredPct` says how much was seen; a low figure means "not enough read".
 */
export function classifyLp(holders: readonly LpHolder[], totalSupply: bigint, lockers: ReadonlySet<string>): LpReport {
  if (totalSupply <= 0n) return { verdict: "not_assessable", burnedPct: 0, lockedPct: 0, topHolder: null, coveredPct: 0 };
  let burned = 0n;
  let locked = 0n;
  let top: LpHolder | null = null;
  let covered = 0n;
  const seen = new Set<string>();
  for (const h of holders) {
    const a = h.address.toLowerCase();
    if (seen.has(a) || h.balance <= 0n) continue;
    seen.add(a);
    covered += h.balance;
    if ((BURN_ADDRESSES as readonly string[]).includes(a)) burned += h.balance;
    else if (lockers.has(a)) locked += h.balance;
    else if (!top || h.balance > top.balance) top = h;
  }
  const burnedPct = pct(burned, totalSupply);
  const lockedPct = pct(locked, totalSupply);
  const topHolder = top ? { address: top.address.toLowerCase(), pct: pct(top.balance, totalSupply) } : null;
  const coveredPct = Math.min(100, pct(covered, totalSupply));
  let verdict: LpVerdict;
  if (burnedPct + lockedPct >= 90) verdict = burnedPct >= 90 ? "burned" : lockedPct >= 90 ? "locked" : "burned_or_locked";
  else if (topHolder && topHolder.pct >= 50) verdict = "one_holder";
  else if (coveredPct < 50) verdict = "not_assessable";
  else verdict = "spread";
  return { verdict, burnedPct, lockedPct, topHolder, coveredPct };
}

// ── Liquidity change ─────────────────────────────────────────────────────────────────────────────

export interface LiquidityPoint { at: string; liquidityUsd: number | null }
export type LiquidityFlag = "pull" | "drop" | "surge" | "stable" | "unknown";
export interface LiquidityChange { flag: LiquidityFlag; changePct: number | null; fromUsd: number | null; toUsd: number | null; hours: number | null }

/**
 * Compares the newest reading with the highest reading in the last `windowHours`. A fall of at least `pullPct` is a "pull",
 * at least `dropPct` a "drop", a rise of at least `surgePct` a "surge". Readings come from different times and sources,
 * so this is a hint to look, not proof that liquidity was removed.
 */
export function liquidityChange(points: readonly LiquidityPoint[], opts: { windowHours?: number; pullPct?: number; dropPct?: number; surgePct?: number; now?: number } = {}): LiquidityChange {
  const { windowHours = 24, pullPct = 50, dropPct = 20, surgePct = 100 } = opts;
  const valid = points
    .filter((p): p is { at: string; liquidityUsd: number } => typeof p.liquidityUsd === "number" && p.liquidityUsd > 0 && Number.isFinite(Date.parse(p.at)))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const none: LiquidityChange = { flag: "unknown", changePct: null, fromUsd: null, toUsd: null, hours: null };
  if (valid.length < 2) return none;
  const last = valid[valid.length - 1]!;
  const since = Date.parse(last.at) - windowHours * 3_600_000;
  const window = valid.slice(0, -1).filter((p) => Date.parse(p.at) >= since);
  if (!window.length) return none;
  const peak = window.reduce((m, p) => (p.liquidityUsd > m.liquidityUsd ? p : m));
  const low = window.reduce((m, p) => (p.liquidityUsd < m.liquidityUsd ? p : m));
  const falling = (last.liquidityUsd - peak.liquidityUsd) / peak.liquidityUsd * 100;
  const rising = (last.liquidityUsd - low.liquidityUsd) / low.liquidityUsd * 100;
  const hours = (Date.parse(last.at) - Date.parse(peak.at)) / 3_600_000;
  if (falling <= -pullPct) return { flag: "pull", changePct: falling, fromUsd: peak.liquidityUsd, toUsd: last.liquidityUsd, hours };
  if (falling <= -dropPct) return { flag: "drop", changePct: falling, fromUsd: peak.liquidityUsd, toUsd: last.liquidityUsd, hours };
  if (rising >= surgePct) return { flag: "surge", changePct: rising, fromUsd: low.liquidityUsd, toUsd: last.liquidityUsd, hours: (Date.parse(last.at) - Date.parse(low.at)) / 3_600_000 };
  return { flag: "stable", changePct: Math.abs(falling) > Math.abs(rising) ? falling : rising, fromUsd: peak.liquidityUsd, toUsd: last.liquidityUsd, hours };
}

// ── Pool health ──────────────────────────────────────────────────────────────────────────────────

export type HealthFlag = "no_sells" | "heavy_selling" | "heavy_buying" | "very_high_turnover" | "almost_no_trading" | "thin_pool";
export interface PoolHealth { buys: number | null; sells: number | null; sellShare: number | null; turnover: number | null; flags: HealthFlag[] }

/**
 * Trade counts are TRANSACTIONS in the best pool (not wallets), so one wallet can make many of them. Turnover is 24h volume
 * divided by liquidity. Flags are prompts to look closer, never a verdict.
 */
export function poolHealth(i: { buys24h?: number | null; sells24h?: number | null; volume24hUsd?: number | null; liquidityUsd?: number | null }): PoolHealth {
  const buys = typeof i.buys24h === "number" ? i.buys24h : null;
  const sells = typeof i.sells24h === "number" ? i.sells24h : null;
  const liq = typeof i.liquidityUsd === "number" && i.liquidityUsd > 0 ? i.liquidityUsd : null;
  const vol = typeof i.volume24hUsd === "number" && i.volume24hUsd >= 0 ? i.volume24hUsd : null;
  const total = buys !== null && sells !== null ? buys + sells : null;
  const sellShare = total ? sells! / total : null;
  const turnover = liq !== null && vol !== null ? vol / liq : null;
  const flags: HealthFlag[] = [];
  if (buys !== null && sells !== null) {
    if (sells === 0 && buys >= 20) flags.push("no_sells");
    else if (total! >= 20 && sellShare! >= 0.75) flags.push("heavy_selling");
    else if (total! >= 20 && sellShare! <= 0.25) flags.push("heavy_buying");
  }
  if (turnover !== null) {
    if (turnover >= 20) flags.push("very_high_turnover");
    else if (turnover < 0.01) flags.push("almost_no_trading");
  }
  if (liq !== null && liq < 5000) flags.push("thin_pool");
  return { buys, sells, sellShare, turnover, flags };
}
