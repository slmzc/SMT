import "server-only";
import {
  computePortfolio,
  computeScoreV2,
  DEFAULT_SCORE_V2_CONFIG,
  largestWinShareOf,
  parseScoreV2ConfigJson,
  type ScoreV2Config,
  type ScoreV2Result,
} from "@smia/shared";
import { getRepository } from "./repository";
import { computeWalletUnrealizedPnl } from "./wallet-unrealized";
import { logger } from "./logger";

/**
 * Optional server-side override of weights / sample gates, as JSON in SMR_SCORE_V2_CONFIG, e.g.
 * {"weights":{"earlyEntry":20,"realizedProfit":25},"gates":{"minResultsElite":25}}.
 * Invalid JSON or an invalid combination is logged and the DEFAULT (spec) configuration is used — never a half-applied one.
 * Note: a re-weighted model still reports version "score-2"; compare history only within one configuration.
 */
export function loadScoreV2Config(raw: string | undefined = process.env.SMR_SCORE_V2_CONFIG): ScoreV2Config {
  try {
    return parseScoreV2ConfigJson(raw);
  } catch (e) {
    logger.error("SMR_SCORE_V2_CONFIG ignored; using default score-2 configuration", { error: e instanceof Error ? e.message : String(e) });
    return DEFAULT_SCORE_V2_CONFIG;
  }
}

/** Computes a transparent score-v2 result from stored trades, provenance and relationships. */
export async function computeWalletScoreV2(walletId: string): Promise<ScoreV2Result | null> {
  const repo = await getRepository();
  const wallet = await repo.getWallet(walletId);
  if (!wallet) return null;
  const trades = await repo.listTrades(walletId, 5000);
  const { metrics, positions } = computePortfolio(trades);
  const unrealized = await computeWalletUnrealizedPnl(walletId).catch(() => null);
  const earlyEntryEvidence = wallet.provenance.filter((p) => p.source.includes("early") || p.source.includes("launch")).length;
  const associationEvidence = (await repo.listRelationships({ chain: wallet.chain, address: wallet.address, limit: 100 })).length;
  return computeScoreV2(
    {
      metrics,
      earlyEntryEvidence,
      associationEvidence,
      openPositions: unrealized?.positions.length ?? 0,
      unrealizedPnlUsd: unrealized?.totalUnrealizedPnlUsd ?? null,
      largestWinShare: largestWinShareOf(positions),
    },
    loadScoreV2Config(),
  );
}
