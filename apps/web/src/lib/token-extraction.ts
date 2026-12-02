import "server-only";
import { runEarlyBuyerExtraction, summarizeScanObservation, type EarlyBuyerSettings, type ExtractionLimits, type ExtractionStatus, type TokenQueueItem } from "@smia/shared";
import { HeliusProvider } from "./helius";
import { getDiscoveryRepository, getEarlyBuyerRepository, getExtractionProgressRepository, getRepository, getTokenObservationRepository, getTokenQueueRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";
import { logger } from "@/lib/logger";
import { leaseHelius, type CallTrigger } from "./provider-budget";
import { getSettingValues } from "./runtime-settings";

/** Early-buyer bounds from env (SMR_EARLY_BUYER_TOP_N, SMR_EARLY_BUYER_WINDOW_MINUTES); invalid values fall back to defaults via the schema. */
export function earlyBuyerSettingsFromEnv(env: Record<string, string | undefined> = process.env): Partial<EarlyBuyerSettings> {
  const out: Partial<EarlyBuyerSettings> = {};
  const n = Number(env.SMR_EARLY_BUYER_TOP_N);
  if (env.SMR_EARLY_BUYER_TOP_N && Number.isInteger(n) && n >= 1 && n <= 100) out.topN = n;
  const w = Number(env.SMR_EARLY_BUYER_WINDOW_MINUTES);
  if (env.SMR_EARLY_BUYER_WINDOW_MINUTES && Number.isInteger(w) && w >= 0 && w <= 10080) out.windowMinutes = w;
  return out;
}

/**
 * Resumable-extraction limits from env (SMR-M5): SMR_EXTRACTION_MAX_PAGES_PER_RUN (1-50, default: the scan's per-run API cap),
 * SMR_EXTRACTION_MAX_PAGES_TOTAL (1-200, default 30) and SMR_EXTRACTION_MAX_FAILURES (1-10, default 3). Invalid values are ignored.
 */
export function extractionLimitsFromEnv(env: Record<string, string | undefined> = process.env): Partial<ExtractionLimits> {
  const out: Partial<ExtractionLimits> = {};
  const read = (key: string, min: number, max: number): number | null => {
    const raw = env[key];
    if (!raw) return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= min && n <= max ? n : null;
  };
  const perRun = read("SMR_EXTRACTION_MAX_PAGES_PER_RUN", 1, 50);
  if (perRun !== null) out.maxPagesPerRun = perRun;
  const total = read("SMR_EXTRACTION_MAX_PAGES_TOTAL", 1, 200);
  if (total !== null) out.maxPagesTotal = total;
  const failures = read("SMR_EXTRACTION_MAX_FAILURES", 1, 10);
  if (failures !== null) out.maxConsecutiveFailures = failures;
  return out;
}

export interface QueuedTokenExtractionResult {
  processed: boolean;
  tokenId?: string;
  observationId?: string;
  summary?: string;
  created?: number;
  error?: string;
  /** SMR-M5: state of the resumable extraction after this run. */
  progressStatus?: ExtractionStatus;
  /** true = more older history remains; another "Extract next" continues from the saved cursor. */
  resumable?: boolean;
  resumed?: boolean;
  pagesFetchedTotal?: number;
  /** Set when nothing was attempted (and no queue item was claimed). */
  skipped?: string;
}

/** Pages reserved for one automated run when no per-run limit is configured. */
const AUTOMATED_PAGES_PER_RUN = 10;

/**
 * One extraction step. Order: (1) claim the next queued qualified token (priority-first, M4); (2) if the queue is empty, continue
 * the least recently updated `in_progress` extraction from its saved cursor. A queued token whose earlier extraction is still
 * `in_progress` resumes instead of starting over; a finished one is re-extracted from the newest transaction.
 */
export async function extractNextQueuedToken(trigger: CallTrigger = "manual"): Promise<QueuedTokenExtractionResult> {
  const cfg = await getRuntimeConfig();
  const live = cfg.mode === "live" && Boolean(cfg.heliusKey);
  // Automation must not consume queue items it cannot work on.
  if (trigger === "tick" && !live) return { processed: false, skipped: "Live Helius provider is not configured." };
  const stored = await getSettingValues();
  const settings = { ...earlyBuyerSettingsFromEnv(), ...(stored.earlyBuyerTopN !== undefined ? { topN: stored.earlyBuyerTopN } : {}), ...(stored.earlyBuyerWindowMinutes !== undefined ? { windowMinutes: stored.earlyBuyerWindowMinutes } : {}) };
  const limits = { ...extractionLimitsFromEnv(), ...(stored.extractionMaxPagesTotal !== undefined ? { maxPagesTotal: stored.extractionMaxPagesTotal } : {}) };
  const [queue, discovery, wallets, observations, earlyBuyers, progress] = await Promise.all([
    getTokenQueueRepository(), getDiscoveryRepository(), getRepository(), getTokenObservationRepository(), getEarlyBuyerRepository(), getExtractionProgressRepository(),
  ]);

  // Automation reserves its share BEFORE claiming work; manual runs keep the whole daily cap.
  const lease = trigger === "tick" ? await leaseHelius(limits.maxPagesPerRun ?? AUTOMATED_PAGES_PER_RUN, "tick") : null;
  if (lease && lease.granted === 0) return { processed: false, skipped: "The automation share of today's provider budget is used up." };
  try {
  const item: TokenQueueItem | null = await queue.claimNext();
  let target: { tokenId: string; chain: TokenQueueItem["chain"]; mint: string } | null = item ? { tokenId: item.tokenId, chain: item.chain, mint: item.address } : null;
  if (!target) {
    const [resumable] = await progress.listResumable(1);
    if (resumable) target = { tokenId: resumable.tokenId, chain: resumable.chain, mint: resumable.mint };
  }
  if (!target) return { processed: false };

  if (cfg.mode !== "live" || !cfg.heliusKey) {
    if (item) await queue.fail(item.id, "Live Helius provider is not configured.");
    return { processed: true, tokenId: target.tokenId, error: "Live Helius provider is not configured." };
  }

  const provider = new HeliusProvider(cfg.heliusKey);
  try {
    const run = await runEarlyBuyerExtraction(
      { wallets: lease ? lease.wallets(wallets) : wallets, discovery, provider, earlyBuyers, progress },
      {
        tokenId: target.tokenId, chain: target.chain, mint: target.mint, dailyCap: lease ? lease.granted : cfg.dailyApiCap,
        ingest: { dataMode: "live", actor: "system:token-queue", runId: null, now: () => new Date() },
        settings, limits: lease ? { ...limits, maxPagesPerRun: lease.granted } : limits,
      },
    );
    logger.info("early buyers recorded", {
      tokenId: target.tokenId, ...run.written, cappedByTopN: run.cappedByTopN, outsideWindow: run.outsideWindow, excluded: run.excluded,
      reranked: run.reconciled.ranked, droppedByBounds: run.reconciled.dropped, resumed: run.resumed, status: run.progress.status, pagesTotal: run.progress.pagesFetchedTotal,
    });
    const report = run.report;
    const created = report ? report.sources.reduce((sum, s) => sum + s.stats.created, 0) : 0;
    let observationId: string | undefined;
    let summary: string | undefined;
    if (report) {
      const observation = await observations.record({
        tokenId: target.tokenId,
        queueItemId: item?.id ?? null,
        chain: target.chain,
        mint: target.mint,
        pagesFetched: report.pagesFetched,
        transactionsFetched: report.transactionsFetched,
        reachedEnd: report.reachedEnd,
        launchReached: report.launchReached,
        rateLimited: report.rateLimited,
        candidatesCreated: created,
        apiCalls: report.pagesFetched,
        sourceStats: report.sources,
        notes: report.notes,
      });
      observationId = observation.id;
      summary = summarizeScanObservation(observation);
    } else {
      summary = run.progress.stopReason ?? "Extraction stopped at its page limit.";
    }
    // The queue item is done for THIS run; a partial extraction continues from `token_extraction_progress`, not from the queue.
    if (item) await queue.complete(item.id);
    const resumable = run.progress.status === "in_progress";
    return {
      processed: true, tokenId: target.tokenId, observationId, created, summary,
      progressStatus: run.progress.status, resumable, resumed: run.resumed, pagesFetchedTotal: run.progress.pagesFetchedTotal,
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    logger.error("extractNextQueuedToken failed", { error: message });
    if (item) await queue.fail(item.id, message);
    return { processed: true, tokenId: target.tokenId, error: message };
  }
  } finally {
    await lease?.release();
  }
}
