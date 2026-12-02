import { z } from "zod";
import { buildEntityIndex, type EntityIndex } from "./known-entities";
import { detectScanInfrastructure, type TokenSwapEvent } from "./token-scan";
import type { Chain } from "./types";

/** SMR-M5: bounded early-buyer observations. Evidence only: no wallet qualification, no score. */

export const EARLY_BUYER_TAGS = ["program", "pool", "router", "exchange", "bridge", "treasury", "faucet", "high_frequency"] as const;
export type EarlyBuyerTag = (typeof EARLY_BUYER_TAGS)[number];

export const earlyBuyerSettingsSchema = z.object({
  /** Keep at most this many ranked buyers per token. */
  topN: z.coerce.number().int().min(1).max(100).default(20),
  /** Only buyers whose first buy is within this many minutes of the first observed activity. 0 = no window. */
  windowMinutes: z.coerce.number().int().min(0).max(10080).default(0),
});
export type EarlyBuyerSettings = z.infer<typeof earlyBuyerSettingsSchema>;

export interface EarlyBuyerObservation {
  tokenId: string;
  chain: Chain;
  mint: string;
  walletAddress: string;
  /** 1-based chronological rank among non-excluded buyers; null when excluded. */
  rank: number | null;
  excluded: boolean;
  tag: EarlyBuyerTag | null;
  tagLabel: string | null;
  firstBuyAt: string;
  signature: string;
  side: "buy" | "sell";
  tokenAmount: number | null;
  quoteAmount: number | null;
  quoteKind: "SOL" | "USD" | "OTHER" | null;
  /**
   * SMR-M5: CALCULATED execution price of this buy = quoteAmount / tokenAmount, in `quoteKind` per token (SOL or USD).
   * It is derived from the swap legs of this transaction, not a market quote; null when the quote is unpriced (OTHER)
   * or either amount is missing/zero. Never mixed across quote kinds.
   */
  pricePerToken: number | null;
  dexSource: string | null;
  provider: string;
  /** false = history was partial; rank means "earliest OBSERVED", not "first ever". */
  launchReached: boolean;
  observedAt: string;
}

export interface StoredEarlyBuyer extends EarlyBuyerObservation {
  id: string;
}

export interface EarlyBuyerRepository {
  /**
   * Idempotent per (token, wallet): the buy evidence (time, signature, amounts) is only replaced by an EARLIER first buy;
   * classification (rank/excluded/tag) and observedAt are refreshed from the latest run. Returns counts.
   */
  upsertMany(rows: readonly EarlyBuyerObservation[]): Promise<{ inserted: number; updated: number; unchanged: number }>;
  listForToken(tokenId: string, opts?: { includeExcluded?: boolean; limit?: number }): Promise<StoredEarlyBuyer[]>;
  countForToken(tokenId: string): Promise<{ ranked: number; excluded: number }>;
  /**
   * SMR-M5 (resume): re-ranks ALL stored buyers of a token chronologically after a run, applies top-N and the time window
   * to the combined set (so an older page found by a later run can displace a newer buyer), removes rows that fall outside
   * the bounds (counted in the result) and marks rows `launchReached` once a run reached launch. See `planEarlyBuyerReconcile`.
   */
  reconcile(tokenId: string, opts: ReconcileOptions): Promise<{ ranked: number; dropped: number }>;
}

const KIND_TO_TAG: Record<string, EarlyBuyerTag> = {
  exchange: "exchange", bridge: "bridge", router: "router", lp: "pool", treasury: "treasury", faucet: "faucet", service: "program",
};

export interface ExtractEarlyBuyersInput {
  tokenId: string;
  chain?: Chain;
  mint: string;
  provider: string;
  launchReached: boolean;
  entities?: EntityIndex;
  settings?: Partial<EarlyBuyerSettings>;
  observedAt?: string;
  /** SMR-M5: earliest activity already known from previous runs of a resumed extraction; the time window is anchored to the earlier of this and the batch. */
  anchorActivityAt?: string | null;
}

export interface ExtractEarlyBuyersResult {
  observations: EarlyBuyerObservation[];
  /** Ranked buyers dropped by topN / window (counted, never silently). */
  cappedByTopN: number;
  outsideWindow: number;
  excludedCount: number;
  /** Earliest activity time known after this batch (min of the batch and `anchorActivityAt`); null for an empty history. */
  firstActivityAt: string | null;
  /** "Early buyers" only when the scan reached launch. */
  label: string;
}

/** CALCULATED price per token from swap legs (see `EarlyBuyerObservation.pricePerToken`). Never guessed: unpriced quotes give null. */
export function derivePricePerToken(tokenAmount: number | null, quoteAmount: number | null, quoteKind: "SOL" | "USD" | "OTHER" | null): number | null {
  if (quoteKind !== "SOL" && quoteKind !== "USD") return null;
  if (tokenAmount === null || quoteAmount === null) return null;
  if (!Number.isFinite(tokenAmount) || !Number.isFinite(quoteAmount) || tokenAmount <= 0 || quoteAmount <= 0) return null;
  const price = quoteAmount / tokenAmount;
  return Number.isFinite(price) && price > 0 ? price : null;
}

/**
 * Pure: first buy per wallet, chronological. Known programs/pools/routers/exchanges (registry) and high-frequency
 * routers are STORED with a tag and excluded from ranking, so the exclusion is visible and auditable.
 * Tagging only happens when the address is in the registry or trips the frequency heuristic (`high_frequency`
 * is a heuristic, labelled as such) — nothing is guessed.
 */
export function extractEarlyBuyerObservations(events: readonly TokenSwapEvent[], input: ExtractEarlyBuyersInput): ExtractEarlyBuyersResult {
  const chain = input.chain ?? "solana";
  const settings = earlyBuyerSettingsSchema.parse(input.settings ?? {});
  const entities = input.entities ?? buildEntityIndex();
  const observedAt = input.observedAt ?? new Date().toISOString();
  const ordered = [...events].sort((a, b) => a.blockTime.localeCompare(b.blockTime) || a.signature.localeCompare(b.signature));
  const { infraAddresses } = detectScanInfrastructure(chain, ordered, entities);

  const firstBuy = new Map<string, TokenSwapEvent>();
  for (const ev of ordered) if (ev.side === "buy" && !firstBuy.has(ev.wallet)) firstBuy.set(ev.wallet, ev);

  const batchFirst = ordered[0]?.blockTime ?? null;
  const anchor = input.anchorActivityAt ?? null;
  const firstActivityAt = batchFirst !== null && anchor !== null ? (anchor < batchFirst ? anchor : batchFirst) : (batchFirst ?? anchor);
  const firstActivity = firstActivityAt !== null ? Date.parse(firstActivityAt) : null;
  const cutoff = settings.windowMinutes > 0 && firstActivity !== null ? firstActivity + settings.windowMinutes * 60_000 : null;

  const base = (ev: TokenSwapEvent) => ({
    tokenId: input.tokenId, chain, mint: input.mint, walletAddress: ev.wallet, firstBuyAt: ev.blockTime, signature: ev.signature, side: ev.side,
    tokenAmount: ev.tokenAmount, quoteAmount: ev.quoteAmount, quoteKind: ev.quoteKind, pricePerToken: derivePricePerToken(ev.tokenAmount, ev.quoteAmount, ev.quoteKind), dexSource: ev.source,
    provider: input.provider, launchReached: input.launchReached, observedAt,
  });

  const observations: EarlyBuyerObservation[] = [];
  let rank = 0, cappedByTopN = 0, outsideWindow = 0, excludedCount = 0;
  for (const ev of firstBuy.values()) {
    if (infraAddresses.has(ev.wallet)) {
      const ent = entities.get(chain, ev.wallet);
      observations.push({ ...base(ev), rank: null, excluded: true, tag: ent ? (KIND_TO_TAG[ent.kind] ?? "program") : "high_frequency", tagLabel: ent ? ent.label : "High-frequency address (heuristic)" });
      excludedCount++;
      continue;
    }
    if (cutoff !== null && Date.parse(ev.blockTime) > cutoff) { outsideWindow++; continue; }
    if (rank >= settings.topN) { cappedByTopN++; continue; }
    rank++;
    observations.push({ ...base(ev), rank, excluded: false, tag: null, tagLabel: null });
  }
  return { observations, cappedByTopN, outsideWindow, excludedCount, firstActivityAt, label: input.launchReached ? "Early buyers" : "Earliest observed (launch not reached)" };
}

/** Merge rule shared by every repository implementation. */
export function mergeEarlyBuyer(cur: EarlyBuyerObservation | null, next: EarlyBuyerObservation): { row: EarlyBuyerObservation; change: "inserted" | "updated" | "unchanged" } {
  if (!cur) return { row: next, change: "inserted" };
  if (next.firstBuyAt < cur.firstBuyAt) return { row: next, change: "updated" };
  // Same evidence (same signature) may fill a price that older rows (stored before prices existed) lack; different evidence never overwrites.
  const pricePerToken = cur.pricePerToken ?? (cur.signature === next.signature ? next.pricePerToken : null);
  const row: EarlyBuyerObservation = { ...cur, pricePerToken, rank: next.rank, excluded: next.excluded, tag: next.tag, tagLabel: next.tagLabel, launchReached: cur.launchReached || next.launchReached, observedAt: next.observedAt };
  const changed = row.rank !== cur.rank || row.excluded !== cur.excluded || row.tag !== cur.tag || row.launchReached !== cur.launchReached || row.pricePerToken !== cur.pricePerToken;
  return { row, change: changed ? "updated" : "unchanged" };
}

export interface ReconcileOptions {
  settings?: Partial<EarlyBuyerSettings>;
  /** Earliest activity known across all runs (anchor of the time window). */
  firstActivityAt: string | null;
  /** True once any run reached launch: every stored row is then marked `launchReached`. */
  launchReached: boolean;
}

export interface ReconcilePlan {
  /** Rows whose rank changes (id -> new 1-based rank). */
  ranks: { id: string; rank: number }[];
  /** Non-excluded rows outside the top-N / window bounds. They are removed and counted, never hidden. */
  dropIds: string[];
  /** Rows to mark launchReached = true. */
  markLaunchReachedIds: string[];
  ranked: number;
  dropped: number;
}

/**
 * Pure: re-rank every stored (non-excluded) buyer of one token chronologically (first buy, then signature), apply the window
 * (relative to the earliest known activity) and top-N to the combined set. Excluded/tagged rows keep rank = null. Used after each
 * run of a resumable extraction, where later runs fetch OLDER history and can displace earlier-ranked buyers.
 */
export function planEarlyBuyerReconcile(rows: readonly StoredEarlyBuyer[], opts: ReconcileOptions): ReconcilePlan {
  const settings = earlyBuyerSettingsSchema.parse(opts.settings ?? {});
  const cutoff = settings.windowMinutes > 0 && opts.firstActivityAt ? Date.parse(opts.firstActivityAt) + settings.windowMinutes * 60_000 : null;
  const candidates = rows
    .filter((r) => !r.excluded)
    .sort((a, b) => a.firstBuyAt.localeCompare(b.firstBuyAt) || a.signature.localeCompare(b.signature) || a.walletAddress.localeCompare(b.walletAddress));
  const ranks: { id: string; rank: number }[] = [];
  const dropIds: string[] = [];
  let rank = 0;
  for (const r of candidates) {
    if (cutoff !== null && Date.parse(r.firstBuyAt) > cutoff) { dropIds.push(r.id); continue; }
    if (rank >= settings.topN) { dropIds.push(r.id); continue; }
    rank++;
    if (r.rank !== rank) ranks.push({ id: r.id, rank });
  }
  const markLaunchReachedIds = opts.launchReached ? rows.filter((r) => !r.launchReached && !dropIds.includes(r.id)).map((r) => r.id) : [];
  return { ranks, dropIds, markLaunchReachedIds, ranked: rank, dropped: dropIds.length };
}
