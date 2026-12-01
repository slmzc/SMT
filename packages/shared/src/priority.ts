/**
 * M4.6 — Candidate priority scoring (processing order only — NEVER a quality score).
 *
 * UI label: "Priority — processing order only"
 * Priority determines which candidates the investigation worker claims first.
 * A high priority does NOT mean the wallet is valuable, smart, or profitable.
 *
 * Components (version "prio-1"):
 *   source_weight    0–30  seed/recurrence > early_buyer > top_trader > large_holder > counterparty/funder
 *   corroboration    0–25  distinct sources × mints corroborating this candidate
 *   recency          0–15  how recent is the newest evidence
 *   activity_size    0–15  amount / rank from hints
 *   data_avail       0–15  stored trades available, no recent rate-limit
 *
 * Penalties:
 *   prev_rejected    −10  if the candidate has been rejected before (attempts > 0 && was rejected)
 *   hub_proximity    −5   if any evidence involves a known-hub wallet (future: not yet implemented)
 *
 * Total is clamped to [0, 100].
 */

import type { DiscoveryReasonCode, RawCandidate } from "./discovery-types";

export const PRIORITY_VERSION = "prio-1";

/** Source weight lookup (higher = processed sooner). */
const SOURCE_WEIGHTS: Partial<Record<string, number>> = {
  seed: 30,
  recurrence: 28,
  "early-buyers": 24,
  "launch-participants": 22,
  "top-traders": 20,
  "large-holders": 14,
  "monitored-counterparties": 12,
  funders: 10,
  "cluster-members": 8,
};

export interface PriorityInput {
  /** Discovery source that produced the candidate. */
  source: string;
  reasonCode: DiscoveryReasonCode | string;
  /** Evidence records (each with an optional time and amount). */
  evidence: ReadonlyArray<{
    time?: string;
    amount?: number;
    mint?: string;
    signature?: string;
  }>;
  /** Corroborating sources (distinct source IDs that also flagged this wallet). */
  corroboratorSources?: readonly string[];
  /** Distinct mints this wallet appeared on (for corroboration). */
  distinctMints?: number;
  /** Number of stored trades already in the wallet DB (data availability). */
  storedTrades?: number;
  /** Was this candidate previously rejected? (applies penalty). */
  previouslyRejected?: boolean;
  /** ISO timestamp to use as "now" (injected for testability). */
  now?: string;
}

export interface PriorityResult {
  priority: number; // 0–100, clamped
  version: "prio-1";
  components: {
    source_weight: number;
    corroboration: number;
    recency: number;
    activity_size: number;
    data_avail: number;
    penalty_prev_rejected: number;
  };
}

/** Pure function. Identical inputs always produce identical outputs (deterministic). */
export function computePriority(input: PriorityInput): PriorityResult {
  const now = input.now ? new Date(input.now).getTime() : Date.now();

  // --- source_weight (0–30) ---
  const source_weight = SOURCE_WEIGHTS[input.source] ?? 5;

  // --- corroboration (0–25) ---
  const distinctSources = new Set([input.source, ...(input.corroboratorSources ?? [])]).size;
  const distinctMints = Math.max(0, input.distinctMints ?? 1);
  // 1 source = 0 bonus; each additional source = +8, capped at 25
  const corroboration = Math.min(25, (distinctSources - 1) * 8 + Math.min(5, (distinctMints - 1) * 2));

  // --- recency (0–15): newest evidence time vs now ---
  const times = input.evidence.map((e) => (e.time ? new Date(e.time).getTime() : NaN)).filter(Number.isFinite);
  let recency = 0;
  if (times.length > 0) {
    const newestMs = Math.max(...times);
    const ageHours = (now - newestMs) / 3_600_000;
    // 0h → 15, 24h → 10, 7d → 3, >30d → 0
    if (ageHours <= 24) recency = 15 - Math.floor(ageHours / 24 * 5);
    else if (ageHours <= 168) recency = 10 - Math.floor((ageHours - 24) / 144 * 7);
    else if (ageHours <= 720) recency = 3 - Math.floor((ageHours - 168) / 552 * 3);
    recency = Math.min(15, Math.max(0, recency)); // evidence dated in the future must not exceed the documented maximum
  }

  // --- activity_size (0–15): amount / rank signal from evidence ---
  const amounts = input.evidence.map((e) => e.amount ?? 0).filter((a) => a > 0);
  let activity_size = 0;
  if (amounts.length > 0) {
    const maxAmt = Math.max(...amounts);
    // SOL amounts: 1 SOL → 3pts, 10 → 8pts, 100+ → 15pts (logarithmic)
    // USD amounts: 100 → 3pts, 1000 → 8pts, 10000+ → 15pts
    // We can't distinguish currency here, so we use log scale
    if (maxAmt >= 1) activity_size = Math.min(15, Math.floor(Math.log10(maxAmt) * 4));
  }

  // --- data_avail (0–15): stored trades signal ---
  const storedTrades = input.storedTrades ?? 0;
  const data_avail = storedTrades > 0 ? Math.min(15, Math.floor(Math.log10(storedTrades + 1) * 7)) : 2;

  // --- penalties ---
  const penalty_prev_rejected = input.previouslyRejected ? -10 : 0;

  const raw =
    source_weight + corroboration + recency + activity_size + data_avail + penalty_prev_rejected;

  const priority = Math.min(100, Math.max(0, Math.round(raw * 10) / 10));

  return {
    priority,
    version: PRIORITY_VERSION,
    components: {
      source_weight,
      corroboration,
      recency,
      activity_size,
      data_avail,
      penalty_prev_rejected,
    },
  };
}

/** Queue mechanics helpers (pure, injected clock). */

export interface RetrySchedule {
  /** Delay in minutes for each attempt (0-indexed). */
  delaysMinutes: readonly number[];
}

export const DEFAULT_RETRY_SCHEDULE: RetrySchedule = {
  delaysMinutes: [5, 30, 120], // 3 attempts: 5m → 30m → 2h
};

/**
 * Returns the ISO timestamp for the next retry attempt, or null if retries are exhausted.
 * `attemptsDone` is the number of attempts already completed (0 = first ever attempt).
 */
export function scheduleRetry(
  attemptsDone: number,
  now: string | Date,
  schedule: RetrySchedule = DEFAULT_RETRY_SCHEDULE,
): string | null {
  if (attemptsDone >= schedule.delaysMinutes.length) return null; // exhausted
  const delayMs = schedule.delaysMinutes[attemptsDone]! * 60_000;
  return new Date(new Date(now).getTime() + delayMs).toISOString();
}

export const MAX_ATTEMPTS = DEFAULT_RETRY_SCHEDULE.delaysMinutes.length;

/** "seed:my-list" -> "seed"; every other source id is already a kind. */
export function sourceKindOf(source: string): string {
  return source.startsWith("seed:") ? "seed" : source;
}

/**
 * Builds the pure `computePriority` input from a discovery observation (M4.6 wiring).
 * `corroboratorSources` / `distinctMints` come from the wallet's other provenance when known.
 */
export function priorityInputFromRaw(
  raw: Pick<RawCandidate, "source" | "reasonCode" | "evidence">,
  extra: { corroboratorSources?: readonly string[]; distinctMints?: number; storedTrades?: number; previouslyRejected?: boolean; now?: string } = {},
): PriorityInput {
  const mints = new Set(raw.evidence.map((e) => e.mint).filter((m): m is string => Boolean(m)));
  return {
    source: sourceKindOf(raw.source),
    reasonCode: raw.reasonCode,
    evidence: raw.evidence.map((e) => ({ time: e.time, amount: e.amount, mint: e.mint, signature: e.signature })),
    corroboratorSources: (extra.corroboratorSources ?? []).map(sourceKindOf),
    distinctMints: extra.distinctMints ?? Math.max(1, mints.size),
    storedTrades: extra.storedTrades,
    previouslyRejected: extra.previouslyRejected,
    now: extra.now,
  };
}
