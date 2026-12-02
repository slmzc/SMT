/**
 * Pure helpers for the entity profile and the early-buyer clues. Everything comes from stored public data; every clue is
 * circumstantial and says what was seen, never who someone is.
 */
import { computePortfolio, type Trade } from "./analytics";
import type { RelationshipEdge } from "./relationships";

export interface MoneyLink { from: string; to: string; sol: number; count: number; firstAt: string; lastAt: string }

/** Direct SOL money between `address` and others, largest first. Weak "shared ..." relations are left out. */
export function moneyLinks(address: string, edges: readonly RelationshipEdge[], limit = 50): MoneyLink[] {
  const by = new Map<string, MoneyLink>();
  for (const e of edges) {
    if (!e.directed || (e.from !== address && e.to !== address) || e.from === e.to) continue;
    const key = `${e.from}|${e.to}`;
    const next: MoneyLink = { from: e.from, to: e.to, sol: e.totalSol ?? 0, count: e.evidenceCount, firstAt: e.firstSeen, lastAt: e.lastSeen };
    const cur = by.get(key);
    // A funding row and a transfer row can describe the same money: take the larger, never the sum.
    by.set(key, cur ? {
      ...cur, sol: Math.max(cur.sol, next.sol), count: Math.max(cur.count, next.count),
      firstAt: cur.firstAt < next.firstAt ? cur.firstAt : next.firstAt, lastAt: cur.lastAt > next.lastAt ? cur.lastAt : next.lastAt,
    } : next);
  }
  return [...by.values()].sort((a, b) => b.sol - a.sol || b.lastAt.localeCompare(a.lastAt) || a.from.localeCompare(b.from)).slice(0, limit);
}

export const CLUE_RULE = { minWallets: 3, sameSecondMs: 1_000, sameSizeSeconds: 60, sameSizePct: 2 } as const;

export interface EarlyBuy { address: string; at: string; sol: number | null }
export type BuyerClueKind = "same-second" | "same-size" | "same-funder" | "dev-money" | "same-hours";
export interface BuyerClue { kind: BuyerClueKind; strength: "moderate" | "weak"; wallets: string[]; at: string; sol: number | null; funder: string | null }

/** Patterns among a token's early buyers that can point to one organiser. */
export function buyerClues(buys: readonly EarlyBuy[], funderOf: ReadonlyMap<string, string> = new Map()): BuyerClue[] {
  const sorted = [...new Map(buys.map((b) => [b.address, b])).values()].sort((a, b) => a.at.localeCompare(b.at) || a.address.localeCompare(b.address));
  const out: BuyerClue[] = [];
  const seen = new Set<string>();
  const add = (c: BuyerClue) => {
    const key = `${c.kind}|${[...c.wallets].sort().join(",")}`;
    if (!seen.has(key)) { seen.add(key); out.push(c); }
  };

  const seconds = new Map<number, EarlyBuy[]>();
  for (const b of sorted) {
    const s = Math.floor(Date.parse(b.at) / CLUE_RULE.sameSecondMs);
    seconds.set(s, [...(seconds.get(s) ?? []), b]);
  }
  for (const group of seconds.values()) {
    if (group.length >= CLUE_RULE.minWallets) add({ kind: "same-second", strength: "moderate", wallets: group.map((b) => b.address), at: group[0]!.at, sol: null, funder: null });
  }

  const priced = sorted.filter((b) => b.sol !== null && b.sol > 0);
  const used = new Set<string>();
  for (const first of priced) {
    if (used.has(first.address)) continue;
    const group = priced.filter((b) => !used.has(b.address)
      && Math.abs(Date.parse(b.at) - Date.parse(first.at)) <= CLUE_RULE.sameSizeSeconds * 1000
      && Math.abs(b.sol! - first.sol!) <= (first.sol! * CLUE_RULE.sameSizePct) / 100);
    if (group.length < CLUE_RULE.minWallets) continue;
    group.forEach((b) => used.add(b.address));
    add({ kind: "same-size", strength: "weak", wallets: group.map((b) => b.address), at: first.at, sol: first.sol, funder: null });
  }

  const funded = new Map<string, EarlyBuy[]>();
  for (const b of sorted) {
    const f = funderOf.get(b.address);
    if (f) funded.set(f, [...(funded.get(f) ?? []), b]);
  }
  for (const [funder, group] of funded) {
    if (group.length >= 2) add({ kind: "same-funder", strength: "moderate", wallets: group.map((b) => b.address), at: group[0]!.at, sol: null, funder });
  }
  return out.sort((a, b) => b.wallets.length - a.wallets.length || a.kind.localeCompare(b.kind));
}

export const HABIT_RULE = { minTrades: 20, minSimilarity: 0.9, minConcentration: 0.6, busiestHours: 6 } as const;

/** Wallets whose trading hours are both concentrated and alike. Many unrelated people share hours, so this is weak. */
export function habitClues(wallets: readonly { address: string; trades: readonly Pick<Trade, "blockTime">[] }[]): BuyerClue[] {
  const usable = wallets.flatMap((w) => {
    if (w.trades.length < HABIT_RULE.minTrades) return [];
    const hours = activeHours(w.trades);
    const total = hours.reduce((n, h) => n + h, 0);
    const busy = [...hours].sort((a, b) => b - a).slice(0, HABIT_RULE.busiestHours).reduce((n, h) => n + h, 0);
    return total && busy / total >= HABIT_RULE.minConcentration ? [{ address: w.address, hours, size: Math.hypot(...hours) }] : [];
  }).sort((a, b) => a.address.localeCompare(b.address));
  const alike = (a: (typeof usable)[number], b: (typeof usable)[number]) => a.hours.reduce((n, h, i) => n + h * b.hours[i]!, 0) / (a.size * b.size) >= HABIT_RULE.minSimilarity;
  const used = new Set<string>();
  const out: BuyerClue[] = [];
  for (const first of usable) {
    if (used.has(first.address)) continue;
    // Everyone in a group is alike with everyone else in it, not only with the first one.
    const group = [first];
    for (const w of usable) if (w !== first && !used.has(w.address) && group.every((g) => alike(g, w))) group.push(w);
    if (group.length < 2) continue;
    group.forEach((g) => used.add(g.address));
    out.push({ kind: "same-hours", strength: "weak", wallets: group.map((g) => g.address), at: "", sol: null, funder: null });
  }
  return out;
}

export type ScoreVerdict = "too-few" | "above" | "no-difference" | "below";
export interface MeasuredScore { verdict: ScoreVerdict; measured: number; up: number; baseSharePct: number | null; chancePct: number | null }
export const SCORE_RULE = { minMeasured: 10, level: 0.05 } as const;

/**
 * Did a wallet's signals rise more often than signals in general? `baseShare` is the share of ALL measured signals that
 * rose. `chancePct` is how often pure chance at that rate would do at least this well (or this badly).
 */
export function measuredScore(up: number, measured: number, baseShare: number | null): MeasuredScore {
  const out: MeasuredScore = { verdict: "too-few", measured, up, baseSharePct: baseShare === null ? null : baseShare * 100, chancePct: null };
  if (measured < SCORE_RULE.minMeasured || baseShare === null || baseShare <= 0 || baseShare >= 1) return out;
  let p = (1 - baseShare) ** measured;
  let atMost = 0, atLeast = 0;
  for (let k = 0; k <= measured; k++) {
    if (k <= up) atMost += p;
    if (k >= up) atLeast += p;
    p *= ((measured - k) / (k + 1)) * (baseShare / (1 - baseShare));
  }
  const high = up / measured > baseShare;
  const chance = high ? atLeast : atMost;
  return { ...out, chancePct: Math.min(100, chance * 100), verdict: chance < SCORE_RULE.level ? (high ? "above" : "below") : "no-difference" };
}

/** Trades per hour of the day in Sri Lanka time (UTC+5:30). */
export function activeHours(trades: readonly Pick<Trade, "blockTime">[]): number[] {
  const out = new Array<number>(24).fill(0);
  for (const t of trades) {
    const ms = Date.parse(t.blockTime);
    if (Number.isFinite(ms)) out[new Date(ms + 330 * 60_000).getUTCHours()]!++;
  }
  return out;
}

export interface PnlPoint { at: string; mint: string; wallet: string; sol: number; total: number }

/**
 * Realized SOL result over time. Each closed token of each wallet counts once, at that wallet's last sale of it, so a
 * token sold in several parts is not spread over the dates of the parts.
 */
export function pnlSeries(wallets: readonly { address: string; trades: readonly Trade[] }[]): PnlPoint[] {
  const points = wallets.flatMap((w) => {
    const lastSale = new Map<string, string>();
    for (const t of w.trades) if (t.side === "sell" && t.blockTime > (lastSale.get(t.tokenMint) ?? "")) lastSale.set(t.tokenMint, t.blockTime);
    return computePortfolio(w.trades).positions.flatMap((p) => {
      const at = lastSale.get(p.tokenMint);
      return at && p.realized.SOL.cost > 0 ? [{ at, mint: p.tokenMint, wallet: w.address, sol: p.realized.SOL.pnl }] : [];
    });
  }).sort((a, b) => a.at.localeCompare(b.at) || a.mint.localeCompare(b.mint));
  let total = 0;
  return points.map((p) => ({ ...p, total: (total += p.sol) }));
}
