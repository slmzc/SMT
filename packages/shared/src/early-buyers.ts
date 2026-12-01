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
}

export interface ExtractEarlyBuyersResult {
  observations: EarlyBuyerObservation[];
  /** Ranked buyers dropped by topN / window (counted, never silently). */
  cappedByTopN: number;
  outsideWindow: number;
  excludedCount: number;
  /** "Early buyers" only when the scan reached launch. */
  label: string;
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

  const firstActivity = ordered[0] ? Date.parse(ordered[0].blockTime) : null;
  const cutoff = settings.windowMinutes > 0 && firstActivity !== null ? firstActivity + settings.windowMinutes * 60_000 : null;

  const base = (ev: TokenSwapEvent) => ({
    tokenId: input.tokenId, chain, mint: input.mint, walletAddress: ev.wallet, firstBuyAt: ev.blockTime, signature: ev.signature, side: ev.side,
    tokenAmount: ev.tokenAmount, quoteAmount: ev.quoteAmount, quoteKind: ev.quoteKind, dexSource: ev.source,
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
  return { observations, cappedByTopN, outsideWindow, excludedCount, label: input.launchReached ? "Early buyers" : "Earliest observed (launch not reached)" };
}

/** Merge rule shared by every repository implementation. */
export function mergeEarlyBuyer(cur: EarlyBuyerObservation | null, next: EarlyBuyerObservation): { row: EarlyBuyerObservation; change: "inserted" | "updated" | "unchanged" } {
  if (!cur) return { row: next, change: "inserted" };
  if (next.firstBuyAt < cur.firstBuyAt) return { row: next, change: "updated" };
  const row: EarlyBuyerObservation = { ...cur, rank: next.rank, excluded: next.excluded, tag: next.tag, tagLabel: next.tagLabel, launchReached: cur.launchReached || next.launchReached, observedAt: next.observedAt };
  const changed = row.rank !== cur.rank || row.excluded !== cur.excluded || row.tag !== cur.tag || row.launchReached !== cur.launchReached;
  return { row, change: changed ? "updated" : "unchanged" };
}
