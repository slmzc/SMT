import "server-only";
import { evaluateWalletLifecycle, type EvaluateResult, type ScoreV2Result } from "@smia/shared";
import { getRepository, getWalletLifecycleRepository } from "./repository";
import { computeWalletScoreV2 } from "./wallet-score-v2";
import { logger } from "./logger";

/**
 * Computes score v2 for a wallet, records it in the score history and applies the automatic lifecycle rules.
 * Shared by the manual "Re-evaluate" action and the scheduled re-evaluation route so both behave identically.
 * A lifecycle failure never loses the recorded score: it is logged and `lifecycle` is null.
 */
export async function reevaluateWallet(walletId: string): Promise<{ score: ScoreV2Result; lifecycle: EvaluateResult | null } | null> {
  const score = await computeWalletScoreV2(walletId);
  if (!score) return null;
  const repo = await getRepository();
  await repo.recordScore(walletId, {
    scoreVersion: score.version,
    score: score.score,
    confidence: score.confidence,
    risk: Math.round((1 - score.components.risk) * 100),
    components: score.components,
    explanation: score.explanation,
    calculatedAt: new Date().toISOString(),
  });
  const lifecycle = await (async () => {
    try {
      const lifecycleRepo = await getWalletLifecycleRepository();
      return await evaluateWalletLifecycle(lifecycleRepo, walletId, {
        scoreVersion: score.version,
        score: score.score,
        confidence: score.confidence,
        maxTier: score.maxTier,
        sampleResults: score.sampleResults,
      });
    } catch (e) {
      logger.error("wallet lifecycle evaluation failed", { walletId, error: e instanceof Error ? e.message : String(e) });
      return null;
    }
  })();
  return { score, lifecycle };
}
