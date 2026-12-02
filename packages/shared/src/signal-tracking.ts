/**
 * Records what the radar showed, when it showed it, and what the price did afterwards, so signals and wallets can be
 * judged by what happened instead of by how early a buy looked. Prices are read at the time they are due: a reading
 * taken too late is marked "missed", never filled in afterwards.
 */
import { SOL_MINT, USDC_MINT, USDT_MINT } from "./analytics";
import type { RadarToken } from "./buy-radar";
import type { WalletActivityEvent } from "./wallet-monitor";

export type SignalKind = "buy" | "sell";
export const HORIZONS = {
  "1h": { minutes: 60, graceMinutes: 30 },
  "24h": { minutes: 1440, graceMinutes: 360 },
  "7d": { minutes: 10_080, graceMinutes: 1440 },
} as const;
export type Horizon = keyof typeof HORIZONS;
export interface Outcome { status: "ok" | "missed"; priceUsd: number | null; at: string }

export interface RadarSignal {
  id: string;
  key: string;
  kind: SignalKind;
  mint: string;
  createdAt: string;
  independent: number;
  wallets: string[];
  priceUsd: number | null;
  marketCapUsd: number | null;
  outcomes: Partial<Record<Horizon, Outcome>>;
  notifiedAt: string | null;
  isSynthetic: boolean;
}
export type NewRadarSignal = Omit<RadarSignal, "id">;
export interface Heartbeat { name: string; at: string; note: string | null }

export interface SignalLogRepository {
  /** Newest first. */
  list(limit?: number): Promise<RadarSignal[]>;
  /** null when the key is already stored. */
  add(signal: NewRadarSignal): Promise<RadarSignal | null>;
  saveOutcomes(id: string, outcomes: RadarSignal["outcomes"]): Promise<void>;
  markNotified(id: string, at: string): Promise<void>;
  beat(name: string, at: string, note?: string | null): Promise<void>;
  beats(): Promise<Heartbeat[]>;
}

export class MemorySignalLogRepository implements SignalLogRepository {
  private rows: RadarSignal[] = [];
  private marks = new Map<string, Heartbeat>();
  async list(limit = 1000) {
    return [...this.rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
  }
  async add(signal: NewRadarSignal) {
    if (this.rows.some((r) => r.key === signal.key)) return null;
    const row = { ...signal, id: globalThis.crypto.randomUUID() };
    this.rows.push(row);
    return row;
  }
  async saveOutcomes(id: string, outcomes: RadarSignal["outcomes"]) {
    const r = this.rows.find((x) => x.id === id);
    if (r) r.outcomes = outcomes;
  }
  async markNotified(id: string, at: string) {
    const r = this.rows.find((x) => x.id === id);
    if (r) r.notifiedAt = at;
  }
  async beat(name: string, at: string, note: string | null = null) {
    this.marks.set(name, { name, at, note });
  }
  async beats() {
    return [...this.marks.values()];
  }
}

export interface SellToken { mint: string; independent: number; sellers: string[]; soldSol: number; firstSellAt: string; lastSellAt: string }

/** Tokens that followed wallets sold inside the window. Linked wallets are counted once. */
export function buildSellRadar(
  events: readonly WalletActivityEvent[],
  opts: { now: Date; windowMinutes: number; clusterOf?: ReadonlyMap<string, string>; limit?: number },
): SellToken[] {
  const now = opts.now.getTime();
  const from = now - opts.windowMinutes * 60_000;
  const base = new Set<string>([SOL_MINT, USDC_MINT, USDT_MINT]);
  const byMint = new Map<string, WalletActivityEvent[]>();
  const seen = new Set<string>();
  for (const e of events) {
    const t = Date.parse(e.blockTime);
    const key = `${e.walletId}|${e.signature}|${e.tokenMint}`;
    if (e.side !== "sell" || base.has(e.tokenMint) || !(t >= from && t <= now + 60_000) || seen.has(key)) continue;
    seen.add(key);
    byMint.set(e.tokenMint, [...(byMint.get(e.tokenMint) ?? []), e]);
  }
  return [...byMint].map(([mint, list]): SellToken => {
    const sellers = [...new Set(list.map((e) => e.walletAddress))].sort();
    const times = list.map((e) => e.blockTime).sort();
    return {
      mint, sellers, independent: new Set(sellers.map((a) => opts.clusterOf?.get(a) ?? a)).size,
      soldSol: list.filter((e) => e.quoteKind === "SOL").reduce((n, e) => n + e.quoteAmount, 0),
      firstSellAt: times[0]!, lastSellAt: times.at(-1)!,
    };
  }).sort((a, b) => b.independent - a.independent || b.lastSellAt.localeCompare(a.lastSellAt) || a.mint.localeCompare(b.mint)).slice(0, opts.limit ?? 12);
}

/** A trade older than this is history, not something to announce. */
export const FRESH_SIGNAL_MINUTES = 60;
const REPEAT_HOURS = 6;

export interface SignalDraft { key: string; kind: SignalKind; mint: string; independent: number; wallets: string[] }

/**
 * Signals worth recording now: 2+ independent buyers, or any seller, with a trade in the last hour. The same token is
 * recorded again within 6 hours only when more independent wallets join (up to 3+).
 */
export function newSignals(
  buys: readonly RadarToken[], sells: readonly SellToken[], existing: readonly Pick<RadarSignal, "kind" | "mint" | "createdAt" | "independent">[], now: Date,
): SignalDraft[] {
  const fresh = (at: string) => now.getTime() - Date.parse(at) <= FRESH_SIGNAL_MINUTES * 60_000;
  const bucket = Math.floor(now.getTime() / (REPEAT_HOURS * 3_600_000));
  const candidates = [
    ...buys.filter((t) => t.independent >= 2 && fresh(t.lastBuyAt))
      .map((t) => ({ kind: "buy" as const, mint: t.mint, independent: t.independent, wallets: t.buyers.filter((b) => !b.exited).map((b) => b.address) })),
    ...sells.filter((t) => fresh(t.lastSellAt)).map((t) => ({ kind: "sell" as const, mint: t.mint, independent: t.independent, wallets: t.sellers })),
  ];
  const tier = (n: number) => Math.min(n, 3);
  return candidates
    .filter((c) => !existing.some((e) => e.kind === c.kind && e.mint === c.mint && tier(e.independent) >= tier(c.independent)
      && now.getTime() - Date.parse(e.createdAt) < REPEAT_HOURS * 3_600_000))
    .map((c) => ({ ...c, key: `${c.kind}|${c.mint}|${tier(c.independent)}|${bucket}` }));
}

/** Horizons whose time has come and that have no reading yet. */
export function dueHorizons(signal: Pick<RadarSignal, "createdAt" | "outcomes">, now: Date): { horizon: Horizon; late: boolean }[] {
  const age = (now.getTime() - Date.parse(signal.createdAt)) / 60_000;
  return (Object.keys(HORIZONS) as Horizon[])
    .filter((h) => !signal.outcomes[h] && age >= HORIZONS[h].minutes)
    .map((h) => ({ horizon: h, late: age > HORIZONS[h].minutes + HORIZONS[h].graceMinutes }));
}

export const changePct = (from: number, to: number) => ((to - from) / from) * 100;

export interface OutcomeSummary { signals: number; measured: number; missed: number; medianPct: number | null; upShare: number | null; doubled: number; halved: number }

export function summarizeOutcomes(signals: readonly RadarSignal[], horizon: Horizon): OutcomeSummary {
  const pcts: number[] = [];
  let missed = 0;
  for (const s of signals) {
    const o = s.outcomes[horizon];
    if (!o) continue;
    if (o.status === "ok" && o.priceUsd !== null && s.priceUsd !== null) pcts.push(changePct(s.priceUsd, o.priceUsd));
    else missed++;
  }
  pcts.sort((a, b) => a - b);
  const mid = pcts.length >> 1;
  return {
    signals: signals.length, measured: pcts.length, missed,
    medianPct: pcts.length ? (pcts.length % 2 ? pcts[mid]! : (pcts[mid - 1]! + pcts[mid]!) / 2) : null,
    upShare: pcts.length ? (pcts.filter((p) => p > 0).length / pcts.length) * 100 : null,
    doubled: pcts.filter((p) => p >= 100).length, halved: pcts.filter((p) => p <= -50).length,
  };
}

export interface WalletHitRate { address: string; measured: number; up: number; medianPct: number }

/** How the tokens did after buy signals each wallet was part of. A few signals say very little. */
export function walletHitRates(signals: readonly RadarSignal[], horizon: Horizon): WalletHitRate[] {
  const by = new Map<string, number[]>();
  const counted = new Set<string>();
  for (const s of signals) {
    const o = s.outcomes[horizon];
    if (s.kind !== "buy" || !o || o.status !== "ok" || o.priceUsd === null || s.priceUsd === null) continue;
    for (const w of s.wallets) {
      // The same token signalled twice is one observation of that wallet.
      if (counted.has(`${w}|${s.mint}`)) continue;
      counted.add(`${w}|${s.mint}`);
      by.set(w, [...(by.get(w) ?? []), changePct(s.priceUsd, o.priceUsd)]);
    }
  }
  return [...by].map(([address, p]) => {
    const sorted = [...p].sort((a, b) => a - b);
    return { address, measured: p.length, up: p.filter((x) => x > 0).length, medianPct: sorted[sorted.length >> 1]! };
  }).sort((a, b) => b.up - a.up || b.medianPct - a.medianPct || a.address.localeCompare(b.address));
}

/** Plain-language warnings from observed on-chain fields. No warning does not mean safe. */
export function riskWarnings(r: { mintAuthority: string; freezeAuthority: string; top10HolderPct: number | null } | null | undefined): string[] {
  if (!r) return [];
  const out: string[] = [];
  if (r.mintAuthority === "active") out.push("Supply can still be increased (mint authority active)");
  if (r.freezeAuthority === "active") out.push("Holdings can be frozen (freeze authority active)");
  if (r.top10HolderPct !== null && r.top10HolderPct >= 50) out.push(`Top 10 accounts hold ${Math.round(r.top10HolderPct)}% (may include the pool)`);
  return out;
}

/** Market cap implied by one trade, in the currency it was paid in: price paid per token × total supply. */
export function impliedMarketCap(quoteAmount: number, tokenAmount: number, supply: number): number | null {
  return quoteAmount > 0 && tokenAmount > 0 && supply > 0 ? (quoteAmount / tokenAmount) * supply : null;
}

/** The text sent to a phone. Plain text: token names come from whoever created the token. */
export function alertText(a: {
  kind: SignalKind; symbol: string; mint: string; independent: number; wallets: readonly string[]; marketCapUsd: number | null; warnings: readonly string[]; synthetic?: boolean; lang?: "en" | "ta";
}): string {
  const ta = a.lang === "ta";
  const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 40);
  return [
    `${a.synthetic ? "[DEMO] " : ""}${a.kind === "buy" ? (ta ? "🟢 வாங்குகிறார்கள்" : "🟢 BUYING") : ta ? "🔴 விற்கிறார்கள்" : "🔴 SELLING"}: ${clean(a.symbol)}`,
    `${a.independent} ${ta ? "சுயாதீன followed wallet(s)" : "independent followed wallet(s)"}: ${a.wallets.slice(0, 5).map(clean).join(", ")}${a.wallets.length > 5 ? "…" : ""}`,
    a.marketCapUsd !== null ? `${ta ? "Market cap சுமார்" : "Market cap about"} $${Math.round(a.marketCapUsd).toLocaleString("en-US")}` : null,
    ...a.warnings.map((w) => `⚠ ${w}`),
    a.mint,
    `https://dexscreener.com/solana/${a.mint}`,
    ta ? "சரிபார்க்க ஒரு தடயம் மட்டுமே; அறிவுரை அல்ல." : "A lead to check, not advice.",
  ].filter(Boolean).join("\n");
}

export interface TokenMove { from: string; to: string; mint: string; amount: number; at: string; signature: string }

/**
 * Tokens a followed wallet sent to another address without swapping, read from pushed transactions (untrusted input).
 * Only transactions the wallet paid for itself are read, and swaps are skipped (they are seen as sells).
 */
export function pushedTokenMoves(transactions: readonly unknown[], followed: ReadonlyMap<string, unknown>): TokenMove[] {
  const base = new Set<string>([SOL_MINT, USDC_MINT, USDT_MINT]);
  const out: TokenMove[] = [];
  for (const raw of transactions) {
    const tx = raw as { type?: unknown; feePayer?: unknown; signature?: unknown; timestamp?: unknown; transactionError?: unknown; tokenTransfers?: unknown; events?: { swap?: unknown } } | null;
    if (!tx || tx.transactionError || tx.type === "SWAP" || tx.events?.swap || typeof tx.feePayer !== "string" || !followed.has(tx.feePayer)) continue;
    const ms = typeof tx.timestamp === "number" ? tx.timestamp * 1000 : NaN;
    if (typeof tx.signature !== "string" || !Number.isFinite(ms) || ms <= 0 || ms > 8e15 || !Array.isArray(tx.tokenTransfers)) continue;
    for (const t of tx.tokenTransfers as { fromUserAccount?: unknown; toUserAccount?: unknown; mint?: unknown; tokenAmount?: unknown }[]) {
      const { fromUserAccount: from, toUserAccount: to, mint, tokenAmount: amount } = t ?? {};
      if (from !== tx.feePayer || typeof to !== "string" || !to || to === from || typeof mint !== "string" || base.has(mint)) continue;
      // An amount of 1 or less is usually an NFT or dust.
      if (typeof amount !== "number" || !(amount > 1)) continue;
      out.push({ from, to, mint, amount, at: new Date(ms).toISOString(), signature: tx.signature });
    }
  }
  return out.slice(0, 50);
}
