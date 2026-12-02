import { SOL_MINT, USDC_MINT, USDT_MINT } from "./analytics";
import type { TokenQualificationStatus } from "./token-qualification";
import type { WalletActivityEvent } from "./wallet-monitor";

/**
 * SMR-M13: consensus of INDEPENDENT qualified wallets buying one token inside a time window.
 *  - Only wallets that are Qualified or Elite NOW can count (the caller passes that set).
 *  - Wallets of one cluster are ONE vote. Clusters are inference, so this discounts; it never asserts common ownership.
 *  - Repeated buys by one wallet are one wallet.
 *  - Token risk and data completeness lower confidence. A signal is research input, never a recommendation.
 * Pure rules plus a small service; no provider calls.
 */
export const CONSENSUS_VERSION = "consensus-1";

export const DEFAULT_CONSENSUS_CONFIG = {
  windowMinutes: 360,
  cooldownMinutes: 720,
  /** Independent groups needed for any signal. */
  minGroups: 2,
  eliteWeight: 1.5,
  qualifiedWeight: 1,
  moderateVotes: 3,
  strongVotes: 4.5,
  strongGroups: 3,
} as const;
export type ConsensusConfig = { [K in keyof typeof DEFAULT_CONSENSUS_CONFIG]: number };

export const SIGNAL_LEVELS = ["watch", "moderate", "strong"] as const;
export type SignalLevel = (typeof SIGNAL_LEVELS)[number];
export type SignalStatus = "active" | "expired" | "withdrawn";
export type SignalRisk = TokenQualificationStatus | "not_screened";

const RISK_FACTOR: Record<SignalRisk, number> = { pass: 1, unknown: 0.6, not_screened: 0.5, fail: 0.2 };
const BASE_MINTS = new Set<string>([SOL_MINT, USDC_MINT, USDT_MINT]);

export interface ConsensusWallet {
  walletId: string;
  address: string;
  tier: "elite" | "qualified";
  /** Key of the (not dismissed) cluster the wallet belongs to, if any. */
  clusterKey: string | null;
  /** Monitoring of this wallet had a gap or failure inside the window. */
  hasGap: boolean;
}

export interface SignalEvidence {
  walletId: string;
  address: string;
  tier: "elite" | "qualified";
  clusterKey: string | null;
  buys: number;
  sells: number;
  firstBuyAt: string;
  lastBuyAt: string;
  signatures: string[];
  /** false = sold at least as many tokens as bought inside the window: shown, but it does not vote. */
  counted: boolean;
}

export interface ConsensusCandidate {
  mint: string;
  level: SignalLevel;
  confidence: number;
  completeness: number;
  risk: SignalRisk;
  walletCount: number;
  groupCount: number;
  weightedVotes: number;
  /** Buys minus sells, per quote currency. Unpriced swaps are not included. */
  netSol: number;
  netUsd: number;
  firstBuyAt: string;
  lastBuyAt: string;
  spreadMinutes: number;
  evidence: SignalEvidence[];
  explanation: string[];
}

export interface ConsensusInput {
  events: readonly WalletActivityEvent[];
  wallets: readonly ConsensusWallet[];
  risk: ReadonlyMap<string, SignalRisk>;
  /** false = no cluster run exists, so independence has not been checked. */
  clustersChecked: boolean;
  /** true = the event query hit its limit inside the window. */
  truncated: boolean;
  now: Date;
  config?: ConsensusConfig;
}

const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

export function computeConsensus(input: ConsensusInput): ConsensusCandidate[] {
  const cfg = input.config ?? DEFAULT_CONSENSUS_CONFIG;
  const from = input.now.getTime() - cfg.windowMinutes * 60_000;
  const wallets = new Map(input.wallets.map((w) => [w.walletId, w]));
  const seen = new Set<string>();
  const byMint = new Map<string, Map<string, WalletActivityEvent[]>>();
  for (const e of input.events) {
    const t = Date.parse(e.blockTime);
    const key = `${e.walletId}|${e.signature}|${e.tokenMint}|${e.side}`;
    if (!wallets.has(e.walletId) || BASE_MINTS.has(e.tokenMint) || !(t >= from && t <= input.now.getTime()) || seen.has(key)) continue;
    seen.add(key);
    const m = byMint.get(e.tokenMint) ?? new Map<string, WalletActivityEvent[]>();
    m.set(e.walletId, [...(m.get(e.walletId) ?? []), e]);
    byMint.set(e.tokenMint, m);
  }

  const out: ConsensusCandidate[] = [];
  for (const [mint, perWallet] of byMint) {
    const evidence: SignalEvidence[] = [];
    let netSol = 0, netUsd = 0, unpriced = 0;
    for (const [walletId, events] of perWallet) {
      const w = wallets.get(walletId)!;
      const buys = events.filter((e) => e.side === "buy").sort((a, b) => a.blockTime.localeCompare(b.blockTime));
      const sells = events.filter((e) => e.side === "sell");
      for (const e of events) {
        const signed = e.side === "buy" ? e.quoteAmount : -e.quoteAmount;
        if (e.quoteKind === "SOL") netSol += signed;
        else if (e.quoteKind === "USD") netUsd += signed;
        else unpriced++;
      }
      if (!buys.length) continue;
      const bought = buys.reduce((s, e) => s + e.tokenAmount, 0);
      const sold = sells.reduce((s, e) => s + e.tokenAmount, 0);
      evidence.push({
        walletId, address: w.address, tier: w.tier, clusterKey: w.clusterKey, buys: buys.length, sells: sells.length,
        firstBuyAt: buys[0]!.blockTime, lastBuyAt: buys[buys.length - 1]!.blockTime, signatures: buys.slice(0, 5).map((e) => e.signature), counted: sold < bought,
      });
    }
    const counted = evidence.filter((e) => e.counted);
    // One vote per cluster, at the highest tier weight among its members.
    const groups = new Map<string, number>();
    for (const e of counted) {
      const g = e.clusterKey ?? `wallet:${e.walletId}`;
      groups.set(g, Math.max(groups.get(g) ?? 0, e.tier === "elite" ? cfg.eliteWeight : cfg.qualifiedWeight));
    }
    if (groups.size < cfg.minGroups) continue;
    const votes = [...groups.values()].reduce((a, b) => a + b, 0);

    const risk = input.risk.get(mint) ?? "not_screened";
    const notes: string[] = [];
    let completeness = 1;
    const lower = (factor: number, note: string) => {
      completeness *= factor;
      notes.push(note);
    };
    if (!input.clustersChecked) lower(0.7, "No cluster run exists: wallet independence has not been checked.");
    if (input.truncated) lower(0.8, "The activity query hit its limit: older buys in the window may be missing.");
    if (counted.some((e) => wallets.get(e.walletId)!.hasGap)) lower(0.8, "Monitoring had a gap or failure for a participating wallet.");
    if (unpriced > 0) lower(0.9, `${unpriced} swap(s) had no SOL or USD price and are not in the net amounts.`);

    const confidence = round(Math.min(1, votes / (cfg.strongVotes + 0.5)) * completeness * RISK_FACTOR[risk]);
    let level: SignalLevel = votes >= cfg.strongVotes && groups.size >= cfg.strongGroups ? "strong" : votes >= cfg.moderateVotes ? "moderate" : "watch";
    if (risk === "fail" || confidence < 0.3) level = "watch";

    const first = counted.map((e) => e.firstBuyAt).sort()[0]!;
    const last = counted.map((e) => e.lastBuyAt).sort().at(-1)!;
    const clustered = counted.length - groups.size;
    out.push({
      mint, level, confidence, completeness: round(completeness), risk, walletCount: counted.length, groupCount: groups.size, weightedVotes: round(votes),
      netSol: round(netSol, 6), netUsd: round(netUsd, 2), firstBuyAt: first, lastBuyAt: last,
      spreadMinutes: Math.round((Date.parse(last) - Date.parse(first)) / 60_000), evidence,
      explanation: [
        `${counted.length} qualified wallet(s) in ${groups.size} independent group(s) bought within ${cfg.windowMinutes} minutes.`,
        ...(clustered > 0 ? [`${clustered} wallet(s) discounted because they share a cluster.`] : []),
        ...(evidence.length > counted.length ? [`${evidence.length - counted.length} buyer(s) already sold what they bought and do not count.`] : []),
        risk === "pass" ? "Token screen: pass (a preliminary screen, not a safety verdict)." : risk === "not_screened" ? "Token has not been screened." : `Token screen: ${risk}.`,
        ...notes,
      ],
    });
  }
  return out.sort((a, b) => b.confidence - a.confidence || a.mint.localeCompare(b.mint));
}

export interface TokenSignal extends ConsensusCandidate {
  id: string;
  status: SignalStatus;
  version: string;
  /** Starts at 1; increases when level, risk or participants change. */
  revision: number;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  closedAt: string | null;
  closedReason: string | null;
  cooldownUntil: string | null;
}

export interface SignalRepository {
  listActive(): Promise<TokenSignal[]>;
  /** Newest first. */
  list(limit?: number): Promise<TokenSignal[]>;
  latestForMint(mint: string): Promise<TokenSignal | null>;
  /** Returns false when another ACTIVE signal for the mint already exists. */
  insert(signal: TokenSignal): Promise<boolean>;
  update(signal: TokenSignal): Promise<void>;
}

export interface SignalSyncResult { created: number; updated: number; expired: number; withdrawn: number; inCooldown: number }

const signature = (c: ConsensusCandidate) => `${c.level}|${c.risk}|${c.evidence.map((e) => `${e.walletId}:${e.counted}:${e.clusterKey}`).sort().join(",")}`;

/** Applies the current candidates to stored signals: create, update, expire, withdraw, cooldown. */
export async function syncSignals(
  repo: SignalRepository, candidates: readonly ConsensusCandidate[], input: Pick<ConsensusInput, "events" | "wallets" | "truncated" | "now" | "config">,
): Promise<SignalSyncResult> {
  const cfg = input.config ?? DEFAULT_CONSENSUS_CONFIG;
  const now = input.now.toISOString();
  const out: SignalSyncResult = { created: 0, updated: 0, expired: 0, withdrawn: 0, inCooldown: 0 };
  const active = new Map((await repo.listActive()).map((s) => [s.mint, s]));
  const expiry = (lastBuyAt: string) => new Date(Date.parse(lastBuyAt) + cfg.windowMinutes * 60_000).toISOString();

  for (const c of candidates) {
    const cur = active.get(c.mint);
    if (cur) {
      active.delete(c.mint);
      const changed = signature(cur) !== signature(c);
      await repo.update({ ...cur, ...c, revision: cur.revision + (changed ? 1 : 0), updatedAt: now, expiresAt: expiry(c.lastBuyAt) });
      out.updated++;
      continue;
    }
    const previous = await repo.latestForMint(c.mint);
    // After a signal closes: wait for the cooldown, and never raise it again from the same buys.
    if (previous && ((previous.cooldownUntil ?? "") > now || Date.parse(c.lastBuyAt) <= Date.parse(previous.lastBuyAt))) {
      out.inCooldown++;
      continue;
    }
    const created = await repo.insert({
      ...c, id: globalThis.crypto.randomUUID(), status: "active", version: CONSENSUS_VERSION, revision: 1, createdAt: now, updatedAt: now,
      expiresAt: expiry(c.lastBuyAt), closedAt: null, closedReason: null, cooldownUntil: null,
    });
    if (created) out.created++;
  }

  // Active signals that no longer qualify.
  const eligible = new Set(input.wallets.map((w) => w.walletId));
  for (const s of active.values()) {
    const timedOut = s.expiresAt <= now;
    // With a truncated query the evidence may simply be missing: only the clock may close a signal then.
    if (!timedOut && input.truncated) continue;
    const lostWallet = s.evidence.some((e) => e.counted && !eligible.has(e.walletId));
    const sold = input.events.some((e) => e.side === "sell" && e.tokenMint === s.mint && e.blockTime > s.lastBuyAt && s.evidence.some((x) => x.walletId === e.walletId));
    const withdrawn = !timedOut && (lostWallet || sold);
    await repo.update({
      ...s, status: withdrawn ? "withdrawn" : "expired", updatedAt: now, closedAt: now,
      closedReason: withdrawn
        ? (lostWallet ? "A participating wallet is no longer qualified." : "Participating wallets sold; the consensus no longer holds.")
        : "Too few independent buys remain inside the window.",
      cooldownUntil: new Date(input.now.getTime() + cfg.cooldownMinutes * 60_000).toISOString(),
    });
    out[withdrawn ? "withdrawn" : "expired"]++;
  }
  return out;
}

export class MemorySignalRepository implements SignalRepository {
  private rows = new Map<string, TokenSignal>();
  async listActive() {
    return [...this.rows.values()].filter((s) => s.status === "active").map((s) => structuredClone(s));
  }
  async list(limit = 50) {
    return [...this.rows.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit).map((s) => structuredClone(s));
  }
  async latestForMint(mint: string) {
    const found = [...this.rows.values()].filter((s) => s.mint === mint).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    return found ? structuredClone(found) : null;
  }
  async insert(signal: TokenSignal) {
    if ([...this.rows.values()].some((s) => s.mint === signal.mint && s.status === "active")) return false;
    this.rows.set(signal.id, structuredClone(signal));
    return true;
  }
  async update(signal: TokenSignal) {
    this.rows.set(signal.id, structuredClone(signal));
  }
}
