/**
 * Large traders often do not buy from their main wallet: they send money to other (often new) wallets and buy from
 * those. This module follows that money back, judges the main wallet together with the wallets it paid ("operator"),
 * and says how much proof there is. Everything is INFERENCE from public transfers: money between two addresses never
 * proves one owner, and money that passed through an exchange cannot be followed at all.
 */
import type { Trade } from "./analytics";
import { judgeTrader } from "./network-intel";
import { normalizeHeliusTransfers } from "./helius-transfers";
import type { RelationshipEdge } from "./relationships";
import { tokenResults } from "./token-analysis";

export const FUNDING_RULE = {
  /** Smaller amounts are fees, dust or spam, not buying money. */
  minSol: 0.3,
  /** The money must have arrived at most this long before the first buy. */
  lookbackDays: 7,
  /** An address that paid more wallets than this behaves like an exchange or service and is never a "main wallet". */
  maxChildren: 25,
  /** How far back the money is followed: main → pass-through → pass-through → buyer. */
  maxSteps: 3,
  /** A step further back counts only if that payment covers at least this share of what was passed on. */
  passShare: 0.8,
  /** New wallets taken from one main wallet in one check. */
  newPerCheck: 5,
} as const;

/** Discovery source of a wallet that received buying money from a watched or detected main wallet. */
export const FUNDED_SOURCE = "funded-by";
export const MAIN_TAG = "main-wallet";
export const CHILD_TAG = "funded-wallet";

export interface Funder { from: string; sol: number; at: string; firstMoney: boolean }
export interface Trail { main: string; /** Money path, main wallet first, the buyer last. */ path: string[]; sol: number; at: string; firstMoney: boolean }

export interface TrailOptions {
  /** Only money that arrived before this moment (normally the first buy) counts. */
  before?: string | null;
  isService?: (address: string) => boolean;
  /** A wallet with no trades of its own only passes money on: look one step further back (up to `maxSteps`). */
  isRelay?: (address: string) => boolean;
}

/** Addresses that paid so many wallets that they must be a service. */
export function serviceLikeSenders(edges: readonly RelationshipEdge[]): Set<string> {
  const to = new Map<string, Set<string>>();
  for (const e of edges) if (e.directed) to.set(e.from, (to.get(e.from) ?? new Set()).add(e.to));
  return new Set([...to].filter(([, s]) => s.size > FUNDING_RULE.maxChildren).map(([a]) => a));
}

export function findFunder(address: string, edges: readonly RelationshipEdge[], opts: TrailOptions = {}, hubs: ReadonlySet<string> = new Set()): Funder | null {
  const before = opts.before ? Date.parse(opts.before) : null;
  const found = edges.filter((e) =>
    e.directed && e.to === address && e.from !== address && !e.viaInfrastructure && (e.type === "funding" || e.type === "transfer")
    && (e.totalSol ?? 0) >= FUNDING_RULE.minSol && !hubs.has(e.from) && !opts.isService?.(e.from)
    && (before === null || (Date.parse(e.firstSeen) <= before && Date.parse(e.lastSeen) >= before - FUNDING_RULE.lookbackDays * 86_400_000)));
  // First-ever money beats a later transfer; then the larger amount.
  found.sort((a, b) => Number(b.type === "funding") - Number(a.type === "funding") || (b.totalSol ?? 0) - (a.totalSol ?? 0) || a.from.localeCompare(b.from));
  const best = found[0];
  return best ? { from: best.from, sol: best.totalSol!, at: best.firstSeen, firstMoney: best.type === "funding" } : null;
}

export function traceMain(address: string, edges: readonly RelationshipEdge[], opts: TrailOptions = {}, hubs = serviceLikeSenders(edges)): Trail | null {
  const first = findFunder(address, edges, opts, hubs);
  if (!first) return null;
  const path = [first.from, address];
  let step = first;
  while (path.length - 1 < FUNDING_RULE.maxSteps && opts.isRelay?.(step.from)) {
    const earlier = findFunder(step.from, edges, { ...opts, before: step.at }, hubs);
    // Stop at loops, and when the earlier money is too small to be what was passed on.
    if (!earlier || path.includes(earlier.from) || earlier.sol < step.sol * FUNDING_RULE.passShare) break;
    path.unshift(earlier.from);
    step = earlier;
  }
  return { main: path[0]!, path, sol: first.sol, at: first.at, firstMoney: first.firstMoney };
}

export type Proof = "proven" | "repeated" | "one-off" | "losing" | "none";
export const PROOF_TEXT: Record<Proof, { label: string; help: string }> = {
  proven: { label: "repeated and mostly right", help: "Large wins on 3 or more different tokens and half or more of its closed tokens ended higher." },
  repeated: { label: "won twice or more", help: "Large wins on 2 or more tokens. Better than one, still a small sample." },
  "one-off": { label: "one win: may be luck", help: "A single early buy that paid off. Many wallets do that by chance." },
  losing: { label: "loses overall", help: "Has wins, but all closed trades added together lost money." },
  none: { label: "no proof yet", help: "No large win in the loaded history." },
};
export const PROOF_ORDER: Proof[] = ["proven", "repeated", "one-off", "none", "losing"];

export interface Operator {
  main: string;
  /** Wallets this main paid, with the money seen. Empty when the wallet stands alone. */
  funded: { address: string; sol: number; at: string; via: string[] }[];
  members: string[];
  tokensWon: string[];
  closed: number;
  winRate: number | null;
  netSol: number | null;
  proof: Proof;
}

/** The record of a main wallet and the wallets it paid, counted as ONE trader: a token won by two of them counts once. */
export function judgeOperator(main: string, funded: Operator["funded"], tradesOf: (address: string) => readonly Trade[]): Operator {
  const members = [...new Set([main, ...funded.map((f) => f.address)])];
  const trades = members.flatMap((a) => [...tradesOf(a)]);
  // Judged together, so money split between "buy" and "sell" wallets of one token still pairs up only inside a wallet.
  const results = members.flatMap((a) => tokenResults(tradesOf(a)));
  const byMint = new Map<string, { pnl: number; won: boolean }>();
  for (const r of results) {
    if (r.verdict !== "winner" && r.verdict !== "gain" && r.verdict !== "loss") continue;
    const cur = byMint.get(r.mint) ?? { pnl: 0, won: false };
    byMint.set(r.mint, { pnl: cur.pnl + (r.pnlSol ?? (r.verdict === "loss" ? -1e-9 : 1e-9)), won: cur.won || r.verdict === "winner" });
  }
  const tokensWon = [...byMint].filter(([, v]) => v.won && v.pnl > 0).map(([m]) => m);
  const closed = byMint.size;
  const winRate = closed ? ([...byMint.values()].filter((v) => v.pnl >= 0).length / closed) * 100 : null;
  const netSol = judgeTrader(trades).netSol;
  const proof: Proof = !tokensWon.length ? "none"
    : netSol !== null && netSol < 0 ? "losing"
    : tokensWon.length >= 3 && winRate! >= 50 ? "proven"
    : tokensWon.length >= 2 ? "repeated" : "one-off";
  return { main, funded, members, tokensWon, closed, winRate, netSol, proof };
}

/** Groups wallets by the main wallet behind them. A wallet with no trail is its own operator. */
export function buildOperators(
  wallets: readonly string[],
  trails: ReadonlyMap<string, Trail>,
  tradesOf: (address: string) => readonly Trade[],
): Operator[] {
  const groups = new Map<string, Operator["funded"]>();
  const mains = new Set([...trails.values()].map((t) => t.main));
  for (const address of wallets) {
    const t = trails.get(address);
    // A wallet that itself paid others heads their group even if somebody once paid it.
    const key = t && !mains.has(address) ? t.main : address;
    const list = groups.get(key) ?? [];
    if (key !== address) list.push({ address, sol: t!.sol, at: t!.at, via: t!.path.slice(1, -1) });
    groups.set(key, list);
  }
  return [...groups].map(([main, funded]) => judgeOperator(main, funded, tradesOf))
    .sort((a, b) => PROOF_ORDER.indexOf(a.proof) - PROOF_ORDER.indexOf(b.proof) || b.tokensWon.length - a.tokensWon.length || b.funded.length - a.funded.length || a.main.localeCompare(b.main));
}

export interface NewlyFunded { address: string; sol: number; at: string; signature: string }

/**
 * SOL a main wallet sent out since `since`, one row per receiver (provider transaction shape). Services, itself and
 * already-known receivers are left out. Used both for a periodic check and for pushed (webhook) transactions.
 */
export function newlyFunded(
  transactions: readonly unknown[],
  main: string,
  opts: { since: string; known?: ReadonlySet<string>; isService?: (address: string) => boolean; limit?: number },
): NewlyFunded[] {
  const since = Date.parse(opts.since);
  const out = new Map<string, NewlyFunded>();
  const rows = normalizeHeliusTransfers(transactions, main).transfers
    .filter((t) => t.from === main && t.mint === "So11111111111111111111111111111111111111112" && Date.parse(t.blockTime) >= since)
    .sort((a, b) => a.blockTime.localeCompare(b.blockTime));
  // A payment to very many receivers at once is an airdrop or a payout, not someone moving their own money.
  const perTx = new Map<string, number>();
  for (const t of rows) perTx.set(t.signature, (perTx.get(t.signature) ?? 0) + 1);
  for (const t of rows) {
    if ((perTx.get(t.signature) ?? 0) > FUNDING_RULE.maxChildren || opts.known?.has(t.to) || opts.isService?.(t.to)) continue;
    const cur = out.get(t.to);
    if (cur) cur.sol += t.amount;
    else out.set(t.to, { address: t.to, sol: t.amount, at: t.blockTime, signature: t.signature });
  }
  return [...out.values()].filter((f) => f.sol >= FUNDING_RULE.minSol).sort((a, b) => b.at.localeCompare(a.at)).slice(0, opts.limit ?? FUNDING_RULE.newPerCheck);
}
