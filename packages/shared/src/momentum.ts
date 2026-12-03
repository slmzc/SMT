import { isMoneyAsset } from "./cluster-coins";
import { safeLogoUrl } from "./token-identity";
import { isValidAddress, normalizeAddress } from "./address";
import type { Chain } from "./types";

/**
 * Notices pools whose trading is speeding up right now, from GeckoTerminal's public pool lists.
 * It describes observed activity. It is not a forecast: many fast rises reverse within minutes, and trades can be staged.
 */
export type Windowed = "m5" | "h1" | "h24";
export interface Flow { buys: number; sells: number; buyers: number; sellers: number }
export interface PoolSnapshot {
  chain: Chain;
  pool: string;
  token: string;
  symbol: string | null;
  name: string | null;
  logoUrl: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  liquidityUsd: number | null;
  createdAt: string | null;
  change: Record<Windowed, number | null>;
  volume: Record<Windowed, number | null>;
  flow: Record<"m5" | "h1", Flow>;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};
const positive = (v: unknown) => { const n = num(v); return n !== null && n > 0 ? n : null; };
const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, max) : null);
const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

function flow(v: unknown): Flow {
  const o = obj(v);
  const n = (x: unknown) => Math.max(0, num(x) ?? 0);
  return { buys: n(o.buys), sells: n(o.sells), buyers: n(o.buyers), sellers: n(o.sellers) };
}

/**
 * `GET /networks/{network}/trending_pools|new_pools?include=base_token`. Coins used as money are dropped, and a token
 * with several pools is shown once, with its most liquid pool.
 */
export function parseGeckoPools(chain: Chain, body: unknown): PoolSnapshot[] {
  const root = obj(body);
  const tokens = new Map<string, Record<string, unknown>>();
  for (const row of Array.isArray(root.included) ? root.included : []) {
    const r = obj(row);
    if (r.type === "token" && typeof r.id === "string") tokens.set(r.id, obj(r.attributes));
  }
  const out = new Map<string, PoolSnapshot>();
  for (const row of Array.isArray(root.data) ? root.data : []) {
    const r = obj(row);
    const a = obj(r.attributes);
    const id = String(obj(obj(obj(r.relationships).base_token).data).id ?? "");
    const t = tokens.get(id);
    // Without the included token, the id is "<network>_<address>".
    const raw = typeof t?.address === "string" ? t.address : id.slice(id.indexOf("_") + 1);
    if (!id || !isValidAddress(chain, raw) || typeof a.address !== "string") continue;
    const token = normalizeAddress(chain, raw);
    if (isMoneyAsset(chain, token)) continue;
    const change = obj(a.price_change_percentage), volume = obj(a.volume_usd), tx = obj(a.transactions);
    const at = typeof a.pool_created_at === "string" && Number.isFinite(Date.parse(a.pool_created_at)) ? a.pool_created_at : null;
    const next: PoolSnapshot = {
      chain, token, pool: a.address.slice(0, 80),
      symbol: text(t?.symbol, 16) ?? text(typeof a.name === "string" ? a.name.split(" / ")[0] : null, 16),
      name: text(t?.name, 48), logoUrl: safeLogoUrl(t?.image_url),
      priceUsd: positive(a.base_token_price_usd), marketCapUsd: positive(a.market_cap_usd), fdvUsd: positive(a.fdv_usd),
      liquidityUsd: positive(a.reserve_in_usd), createdAt: at,
      change: { m5: num(change.m5), h1: num(change.h1), h24: num(change.h24) },
      volume: { m5: num(volume.m5), h1: num(volume.h1), h24: num(volume.h24) },
      flow: { m5: flow(tx.m5), h1: flow(tx.h1) },
    };
    const old = out.get(token);
    if (!old || (next.liquidityUsd ?? 0) > (old.liquidityUsd ?? 0)) out.set(token, next);
  }
  return [...out.values()];
}

/** Every threshold of the detector, in one place. They are judgement calls, not measured optima. */
export const MOMENTUM = {
  minLiquidityUsd: 10_000,
  minVolume5mUsd: 2_000,
  minBuys5m: 10,
  /** Last 5 minutes against the average 5 minutes of the last hour. */
  speedUp: 2,
  startingChange5m: 3,
  /** Above this 1h rise the move is no longer "starting". */
  runningChange1h: 100,
  fadingChange5m: -5,
  thinLiquidityUsd: 30_000,
  newPoolMinutes: 60,
} as const;

export const MOMENTUM_WARNINGS = {
  thin: "Thin market: small trades move the price a lot",
  new: "Pool is less than an hour old",
  run: "Already up a lot",
  noSells: "Almost no sells: the token may not be sellable",
  repeat: "Few wallets making many buys: possibly staged",
  shallow: "Liquidity is very small beside the valuation",
} as const;
export type MomentumWarning = keyof typeof MOMENTUM_WARNINGS;
export type MomentumStage = "starting" | "running" | "fading" | "quiet";

export interface Momentum {
  stage: MomentumStage;
  /** 0-100: how strong the activity is now, less a deduction per warning. Not a probability of anything. */
  strength: number;
  /** 5-minute volume as a multiple of the usual 5 minutes before it, when known. */
  speed: number | null;
  warnings: MomentumWarning[];
}

const share = (v: number, full: number) => Math.max(0, Math.min(1, v / full));

export function judgeMomentum(p: PoolSnapshot, now: Date): Momentum {
  const m5 = p.volume.m5 ?? 0, h1 = p.volume.h1 ?? 0;
  const age = p.createdAt ? Math.max(0, (now.getTime() - Date.parse(p.createdAt)) / 60_000) : null;
  // Compare with the part of the hour BEFORE the last 5 minutes; a young pool has fewer earlier minutes.
  const earlier = Math.min(60, age ?? 60) - 5;
  const speed = earlier >= 5 && h1 > m5 ? m5 / (((h1 - m5) / earlier) * 5) : null;
  const f = p.flow.m5;
  const c5 = p.change.m5 ?? 0, c1 = p.change.h1 ?? 0;

  const warnings: MomentumWarning[] = [];
  const liq = p.liquidityUsd ?? 0;
  if (liq < MOMENTUM.thinLiquidityUsd) warnings.push("thin");
  if (age !== null && age < MOMENTUM.newPoolMinutes) warnings.push("new");
  if (c1 >= 300 || (p.change.h24 ?? 0) >= 1000) warnings.push("run");
  if (p.flow.h1.buys >= 30 && p.flow.h1.sells <= p.flow.h1.buys * 0.05) warnings.push("noSells");
  if (f.buyers > 0 && f.buys >= 20 && f.buys / f.buyers >= 3) warnings.push("repeat");
  if (p.fdvUsd && liq / p.fdvUsd < 0.02) warnings.push("shallow");

  const strength = Math.max(0, Math.min(100, Math.round(
    35 * share((speed ?? 1) - 1, 4) + 25 * share(c5, 20) + 25 * share(f.buyers, 60) * (f.buyers > f.sellers ? 1 : 0.4) + 15 * share(liq, 100_000) - 8 * warnings.length,
  )));

  const active = liq >= MOMENTUM.minLiquidityUsd && m5 >= MOMENTUM.minVolume5mUsd && f.buys >= MOMENTUM.minBuys5m;
  let stage: MomentumStage = "quiet";
  if (active && c5 <= MOMENTUM.fadingChange5m && c1 > 0) stage = "fading";
  else if (active && c5 > 0 && (c1 >= MOMENTUM.runningChange1h || (p.change.h24 ?? 0) >= 300)) stage = "running";
  else if (active && c5 >= MOMENTUM.startingChange5m && f.buyers > f.sellers && (speed === null ? age !== null && age < 15 : speed >= MOMENTUM.speedUp)) stage = "starting";
  return { stage, strength, speed: speed === null ? null : Math.round(speed * 10) / 10, warnings };
}

export interface Detection {
  token: string;
  symbol: string | null;
  firstSeenAt: string;
  firstPriceUsd: number | null;
  firstStrength: number;
  lastSeenAt: string;
  lastPriceUsd: number | null;
  peakPriceUsd: number | null;
  notifiedAt: string | null;
}

export const FEED_HOURS = 48;
export const FEED_MAX = 100;

/**
 * Remembers when a token was first noticed starting to move, and the prices seen afterwards. Prices are only those of the
 * scans that listed the token again, so the real peak and fall in between can be larger.
 */
export function updateFeed(feed: readonly Detection[], pools: readonly PoolSnapshot[], now: Date): Detection[] {
  const at = now.toISOString();
  const keep = now.getTime() - FEED_HOURS * 3_600_000;
  const by = new Map(feed.filter((d) => Date.parse(d.firstSeenAt) >= keep).map((d) => [d.token, { ...d }]));
  for (const p of pools) {
    const old = by.get(p.token);
    if (old) {
      if (p.priceUsd === null) continue;
      old.lastSeenAt = at;
      old.lastPriceUsd = p.priceUsd;
      old.peakPriceUsd = Math.max(old.peakPriceUsd ?? 0, p.priceUsd);
      continue;
    }
    const m = judgeMomentum(p, now);
    if (m.stage !== "starting") continue;
    by.set(p.token, { token: p.token, symbol: p.symbol, firstSeenAt: at, firstPriceUsd: p.priceUsd, firstStrength: m.strength, lastSeenAt: at, lastPriceUsd: p.priceUsd, peakPriceUsd: p.priceUsd, notifiedAt: null });
  }
  return [...by.values()].sort((a, b) => b.firstSeenAt.localeCompare(a.firstSeenAt)).slice(0, FEED_MAX);
}

/** Percent change between two observed prices. */
export const priceChange = (from: number | null, to: number | null) => (from && to !== null ? Math.round(((to - from) / from) * 1000) / 10 : null);
