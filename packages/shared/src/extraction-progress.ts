import { z } from "zod";
import type { Chain } from "./types";

/**
 * SMR-M5: resumable early-buyer extraction. A token's history is fetched newest-first in pages; when a run stops early
 * (per-run page cap, rate limit, provider/network error) the cursor of the next older page is saved, so the next run
 * continues from there instead of starting again. Everything here is bounded (page limits) and state is explicit:
 *
 *   in_progress : more older history can be fetched (cursor saved)
 *   complete    : the provider confirmed the start of history was reached (launch reached)
 *   capped      : stopped for good WITHOUT reaching launch (total page limit, or the provider page could not be continued)
 *   failed      : repeated runs made no progress (rate limit / errors); needs an operator, never retried silently forever
 *
 * Only `complete` means "early buyers"; every other terminal state is "earliest observed (launch not reached)".
 */
export const EXTRACTION_STATUSES = ["in_progress", "complete", "capped", "failed"] as const;
export type ExtractionStatus = (typeof EXTRACTION_STATUSES)[number];

export const extractionLimitsSchema = z.object({
  /** Provider pages per run. Omitted = the scan's own per-run API cap applies. */
  maxPagesPerRun: z.coerce.number().int().min(1).max(50).optional(),
  /** Hard ceiling of pages for one token across all runs (a page is up to 100 transactions). */
  maxPagesTotal: z.coerce.number().int().min(1).max(200).default(30),
  /** Runs that make no progress in a row before the extraction is parked as `failed`. */
  maxConsecutiveFailures: z.coerce.number().int().min(1).max(10).default(3),
});
export type ExtractionLimits = z.infer<typeof extractionLimitsSchema>;

export interface ExtractionProgress {
  tokenId: string;
  chain: Chain;
  mint: string;
  status: ExtractionStatus;
  /** `before` signature for the next older page; null = start from the newest transaction. */
  cursor: string | null;
  pagesFetchedTotal: number;
  transactionsTotal: number;
  runs: number;
  /** Runs in a row that fetched nothing (rate limit / error). Reset by any run that fetches a page. */
  consecutiveFailures: number;
  /** Earliest swap activity observed across all runs (anchor of the time window). */
  firstActivityAt: string | null;
  launchReached: boolean;
  lastError: string | null;
  /** Why the extraction stopped without reaching launch (capped / failed); null otherwise. */
  stopReason: string | null;
  startedAt: string;
  updatedAt: string;
}

export interface ExtractionProgressRepository {
  get(tokenId: string): Promise<ExtractionProgress | null>;
  /** Insert or replace the single progress row of a token. */
  save(progress: ExtractionProgress): Promise<void>;
  /** `in_progress` extractions, least recently updated first. */
  listResumable(limit?: number): Promise<ExtractionProgress[]>;
}

export interface ExtractionRunOutcome {
  pagesFetched: number;
  transactions: number;
  reachedEnd: boolean;
  rateLimited: boolean;
  /** Cursor from the provider for older history (null/undefined = none). */
  nextCursor: string | null | undefined;
  /** Earliest swap activity known after this run (min of earlier runs and this batch). */
  firstActivityAt: string | null;
}

export interface ExtractionIdentity {
  tokenId: string;
  chain: Chain;
  mint: string;
}

const earlier = (a: string | null, b: string | null): string | null => (a !== null && b !== null ? (a < b ? a : b) : (a ?? b));

/** Pure state transition after one run. `prev` is null when the extraction starts fresh. */
export function advanceExtractionProgress(prev: ExtractionProgress | null, id: ExtractionIdentity, run: ExtractionRunOutcome, limits: ExtractionLimits, nowIso: string): ExtractionProgress {
  const pagesFetchedTotal = (prev?.pagesFetchedTotal ?? 0) + run.pagesFetched;
  const noProgress = run.pagesFetched === 0 && !run.reachedEnd;
  const consecutiveFailures = noProgress ? (prev?.consecutiveFailures ?? 0) + 1 : 0;
  const base = {
    tokenId: id.tokenId, chain: id.chain, mint: id.mint,
    pagesFetchedTotal,
    transactionsTotal: (prev?.transactionsTotal ?? 0) + run.transactions,
    runs: (prev?.runs ?? 0) + 1,
    consecutiveFailures,
    firstActivityAt: earlier(prev?.firstActivityAt ?? null, run.firstActivityAt),
    lastError: null,
    startedAt: prev?.startedAt ?? nowIso,
    updatedAt: nowIso,
  };

  if (run.reachedEnd && !run.rateLimited) {
    return { ...base, status: "complete", cursor: null, launchReached: true, stopReason: null };
  }
  // A run that fetched nothing keeps the old cursor (the provider echoes it, but do not rely on that).
  const cursor = run.nextCursor ?? (run.pagesFetched === 0 ? (prev?.cursor ?? null) : null);
  if (cursor === null && run.pagesFetched > 0) {
    return { ...base, status: "capped", cursor: null, launchReached: false, stopReason: "The provider page could not be continued (no cursor); launch was not reached." };
  }
  if (pagesFetchedTotal >= limits.maxPagesTotal) {
    return { ...base, status: "capped", cursor, launchReached: false, stopReason: `Page limit reached (${pagesFetchedTotal}/${limits.maxPagesTotal} pages); launch was not reached.` };
  }
  if (consecutiveFailures >= limits.maxConsecutiveFailures) {
    return { ...base, status: "failed", cursor, launchReached: false, stopReason: `No progress in ${consecutiveFailures} consecutive runs (rate limit or provider errors).` };
  }
  return { ...base, status: "in_progress", cursor, launchReached: false, stopReason: null };
}

/** Pure state transition after a run that threw before fetching anything usable. The cursor is kept so the next run retries the same page. */
export function recordExtractionFailure(prev: ExtractionProgress | null, id: ExtractionIdentity, error: string, limits: ExtractionLimits, nowIso: string): ExtractionProgress {
  const consecutiveFailures = (prev?.consecutiveFailures ?? 0) + 1;
  const parked = consecutiveFailures >= limits.maxConsecutiveFailures;
  return {
    tokenId: id.tokenId, chain: id.chain, mint: id.mint,
    status: parked ? "failed" : "in_progress",
    cursor: prev?.cursor ?? null,
    pagesFetchedTotal: prev?.pagesFetchedTotal ?? 0,
    transactionsTotal: prev?.transactionsTotal ?? 0,
    runs: (prev?.runs ?? 0) + 1,
    consecutiveFailures,
    firstActivityAt: prev?.firstActivityAt ?? null,
    launchReached: false,
    lastError: error.slice(0, 500),
    stopReason: parked ? `No progress in ${consecutiveFailures} consecutive runs (rate limit or provider errors).` : null,
    startedAt: prev?.startedAt ?? nowIso,
    updatedAt: nowIso,
  };
}
