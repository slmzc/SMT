import type { DiscoveryRepository } from "./discovery-repository";
import {
  earlyBuyerSettingsSchema, extractEarlyBuyerObservations,
  type EarlyBuyerRepository, type EarlyBuyerSettings,
} from "./early-buyers";
import {
  advanceExtractionProgress, extractionLimitsSchema, recordExtractionFailure,
  type ExtractionLimits, type ExtractionProgress, type ExtractionProgressRepository,
} from "./extraction-progress";
import type { TokenActivityProvider } from "./providers";
import type { WalletRepository } from "./repository";
import { scanToken, TokenScanRefusedError, type ScanTokenOptions, type TokenScanReport } from "./token-scan";
import type { Chain } from "./types";

/**
 * SMR-M5: one RESUMABLE extraction step for a qualified token. The provider abstraction, daily budget, per-run page cap and
 * cooldown rules all stay in `scanToken`; this adds the persisted cursor/progress state and cross-run reconciliation.
 *
 *  - progress `in_progress`  -> continue with the OLDER history after the saved cursor
 *  - anything else / none    -> start again from the newest transaction (a re-queued token is re-extracted from scratch)
 *
 * Observations are evidence only: no wallet is qualified or scored here.
 */
export interface EarlyBuyerExtractionDeps {
  wallets: WalletRepository;
  discovery: DiscoveryRepository;
  provider: TokenActivityProvider;
  earlyBuyers: EarlyBuyerRepository;
  progress: ExtractionProgressRepository;
}

export interface EarlyBuyerExtractionInput {
  tokenId: string;
  chain: Chain;
  mint: string;
  dailyCap: number;
  ingest: ScanTokenOptions["ingest"];
  settings?: Partial<EarlyBuyerSettings>;
  limits?: Partial<ExtractionLimits>;
  now?: () => Date;
}

export interface EarlyBuyerExtractionResult {
  /** null only when the page limit was already used up before this run (nothing was fetched). */
  report: TokenScanReport | null;
  progress: ExtractionProgress;
  /** true = this run continued from a saved cursor. */
  resumed: boolean;
  written: { inserted: number; updated: number; unchanged: number };
  /** Counted, never silent: buyers dropped by top-N / window inside this run's batch. */
  cappedByTopN: number;
  outsideWindow: number;
  excluded: number;
  /** Result of the cross-run re-ranking. */
  reconciled: { ranked: number; dropped: number };
}

export async function runEarlyBuyerExtraction(deps: EarlyBuyerExtractionDeps, input: EarlyBuyerExtractionInput): Promise<EarlyBuyerExtractionResult> {
  const now = input.now ?? (() => new Date());
  const limits = extractionLimitsSchema.parse(input.limits ?? {});
  const settings = earlyBuyerSettingsSchema.parse(input.settings ?? {});
  const ident = { tokenId: input.tokenId, chain: input.chain, mint: input.mint };

  const stored = await deps.progress.get(input.tokenId);
  const prev = stored?.status === "in_progress" ? stored : null;
  const remaining = limits.maxPagesTotal - (prev?.pagesFetchedTotal ?? 0);
  const none = { inserted: 0, updated: 0, unchanged: 0 };

  if (prev && remaining <= 0) {
    // The total page limit was lowered below what was already fetched: park it explicitly instead of fetching more.
    const parked: ExtractionProgress = { ...prev, status: "capped", launchReached: false, stopReason: `Page limit reached (${prev.pagesFetchedTotal}/${limits.maxPagesTotal} pages); launch was not reached.`, updatedAt: now().toISOString() };
    await deps.progress.save(parked);
    return { report: null, progress: parked, resumed: true, written: none, cappedByTopN: 0, outsideWindow: 0, excluded: 0, reconciled: { ranked: 0, dropped: 0 } };
  }

  const maxPages = Math.min(limits.maxPagesPerRun ?? limits.maxPagesTotal, Math.min(limits.maxPagesTotal, remaining));
  let written = none;
  let cappedByTopN = 0, outsideWindow = 0, excluded = 0;
  let batchFirstActivityAt: string | null = prev?.firstActivityAt ?? null;
  let report: TokenScanReport;

  try {
    report = await scanToken(deps.wallets, deps.discovery, deps.provider, {
      chain: input.chain,
      mint: input.mint,
      dailyCap: input.dailyCap,
      force: true,
      maxPages,
      resumeCursor: prev?.cursor ?? null,
      ingest: input.ingest,
      onNormalized: async (ctx) => {
        const res = extractEarlyBuyerObservations(ctx.events, {
          tokenId: input.tokenId, chain: input.chain, mint: input.mint, provider: ctx.providerId,
          launchReached: ctx.launchReached, entities: ctx.entities, settings,
          observedAt: now().toISOString(), anchorActivityAt: prev?.firstActivityAt ?? null,
        });
        written = await deps.earlyBuyers.upsertMany(res.observations);
        cappedByTopN = res.cappedByTopN; outsideWindow = res.outsideWindow; excluded = res.excludedCount;
        batchFirstActivityAt = res.firstActivityAt;
      },
    });
  } catch (e) {
    // A refusal (budget / cooldown / disabled target) made no provider attempt: it is not a failed run and must not park the extraction.
    if (!(e instanceof TokenScanRefusedError)) {
      const message = e instanceof Error ? e.message : String(e);
      await deps.progress.save(recordExtractionFailure(prev, ident, message, limits, now().toISOString()));
    }
    throw e;
  }

  const progress = advanceExtractionProgress(prev, ident, {
    pagesFetched: report.pagesFetched,
    transactions: report.transactionsFetched,
    reachedEnd: report.reachedEnd,
    rateLimited: report.rateLimited,
    nextCursor: report.nextCursor,
    firstActivityAt: batchFirstActivityAt,
  }, limits, now().toISOString());

  // Re-rank across ALL runs before the progress row advances: if this throws, the next run repeats the same page (writes are idempotent).
  const reconciled = await deps.earlyBuyers.reconcile(input.tokenId, { settings, firstActivityAt: progress.firstActivityAt, launchReached: progress.launchReached });
  await deps.progress.save(progress);
  return { report, progress, resumed: prev !== null, written, cappedByTopN, outsideWindow, excluded, reconciled };
}
