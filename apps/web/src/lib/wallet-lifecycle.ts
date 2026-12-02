import "server-only";
import { evaluateWalletLifecycle, type EvaluateResult, type ScoreV2Result } from "@smia/shared";
import { getRepository, getWalletLifecycleRepository } from "./repository";
import { computeWalletScoreV2 } from "./wallet-score-v2";
import { getLifecycleSettings } from "./runtime-settings";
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
      }, await getLifecycleSettings());
    } catch (e) {
      logger.error("wallet lifecycle evaluation failed", { walletId, error: e instanceof Error ? e.message : String(e) });
      return null;
    }
  })();
  return { score, lifecycle };
}

/**
 * Re-evaluates up to `limit` active monitored wallets, least recently scored first, so every wallet is reached over successive runs.
 * Reads at most 2,000 wallets.
 */
export async function reevaluateDueWallets(limit: number): Promise<{ evaluated: number; changed: number; failed: number; total: number }> {
  const repo = await getRepository();
  const items: Awaited<ReturnType<typeof repo.listWallets>>["items"] = [];
  for (let page = 1; page <= 20; page += 1) {
    const r = await repo.listWallets({ status: "active", monitored: true, pageSize: 100, page });
    items.push(...r.items);
    if (r.items.length < 100) break;
  }
  const scoredAt = (w: (typeof items)[number]) => w.latestScore?.calculatedAt ?? "";
  const due = [...items].sort((a, b) => scoredAt(a).localeCompare(scoredAt(b))).slice(0, limit);
  let evaluated = 0, changed = 0, failed = 0;
  for (const w of due) {
    const result = await reevaluateWallet(w.id).catch((e) => {
      logger.warn("wallet re-evaluation failed", { walletId: w.id, error: e instanceof Error ? e.message : String(e) });
      return null;
    });
    if (!result) { failed += 1; continue; }
    if (result.lifecycle?.decision.changed) changed += 1;
    evaluated += 1;
  }
  return { evaluated, changed, failed, total: items.length };
}
