import "server-only";
import { extractEarlyBuyerObservations, scanToken, summarizeScanObservation, type EarlyBuyerSettings, type TokenScanReport } from "@smia/shared";
import { HeliusProvider } from "./helius";
import { getConfig, getDiscoveryRepository, getEarlyBuyerRepository, getRepository, getTokenObservationRepository, getTokenQueueRepository } from "./repository";
import { logger } from "@/lib/logger";

/** Early-buyer bounds from env (SMR_EARLY_BUYER_TOP_N, SMR_EARLY_BUYER_WINDOW_MINUTES); invalid values fall back to defaults via the schema. */
export function earlyBuyerSettingsFromEnv(env: Record<string, string | undefined> = process.env): Partial<EarlyBuyerSettings> {
  const out: Partial<EarlyBuyerSettings> = {};
  const n = Number(env.SMR_EARLY_BUYER_TOP_N);
  if (env.SMR_EARLY_BUYER_TOP_N && Number.isInteger(n) && n >= 1 && n <= 100) out.topN = n;
  const w = Number(env.SMR_EARLY_BUYER_WINDOW_MINUTES);
  if (env.SMR_EARLY_BUYER_WINDOW_MINUTES && Number.isInteger(w) && w >= 0 && w <= 10080) out.windowMinutes = w;
  return out;
}

export interface QueuedTokenExtractionResult {
  processed: boolean;
  tokenId?: string;
  observationId?: string;
  summary?: string;
  created?: number;
  error?: string;
}

/** Claims one queued qualified token, runs the existing token scan and records an auditable observation. */
export async function extractNextQueuedToken(): Promise<QueuedTokenExtractionResult> {
  const cfg = getConfig();
  const [queue, discovery, wallets, observations, earlyBuyers] = await Promise.all([
    getTokenQueueRepository(), getDiscoveryRepository(), getRepository(), getTokenObservationRepository(), getEarlyBuyerRepository(),
  ]);
  const item = await queue.claimNext();
  if (!item) return { processed: false };
  if (cfg.mode !== "live" || !cfg.heliusKey) {
    await queue.fail(item.id, "Live Helius provider is not configured.");
    return { processed: true, tokenId: item.tokenId, error: "Live Helius provider is not configured." };
  }
  const provider = new HeliusProvider(cfg.heliusKey);
  try {
    const report: TokenScanReport = await scanToken(wallets, discovery, provider, {
      chain: item.chain,
      mint: item.address,
      dailyCap: cfg.dailyApiCap,
      force: true,
      ingest: { dataMode: "live", actor: "system:token-queue", runId: null, now: () => new Date() },
      onNormalized: async ({ events, launchReached, entities, providerId }) => {
        const res = extractEarlyBuyerObservations(events, { tokenId: item.tokenId, chain: item.chain, mint: item.address, provider: providerId, launchReached, entities, settings: earlyBuyerSettingsFromEnv() });
        const written = await earlyBuyers.upsertMany(res.observations);
        logger.info("early buyers recorded", { tokenId: item.tokenId, ...written, cappedByTopN: res.cappedByTopN, outsideWindow: res.outsideWindow, excluded: res.excludedCount });
      },
    });
    const created = report.sources.reduce((sum, s) => sum + s.stats.created, 0);
    const observation = await observations.record({
      tokenId: item.tokenId,
      queueItemId: item.id,
      chain: item.chain,
      mint: item.address,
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
    await queue.complete(item.id);
    return {
      processed: true,
      tokenId: item.tokenId,
      observationId: observation.id,
      created,
      summary: summarizeScanObservation(observation),
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    logger.error("extractNextQueuedToken failed", { error: message });
    await queue.fail(item.id, message);
    return { processed: true, tokenId: item.tokenId, error: message };
  }
}
