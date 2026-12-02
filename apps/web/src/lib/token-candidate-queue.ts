import "server-only";
import { enqueueQualifiedToken } from "@smia/shared";
import { deriveTokenTier, effectiveQualification, queuePriorityForTier } from "@smia/shared";
import { getDiscoveryRepository, getTokenQualificationRepository, getTokenQualificationSettingsRepository, getTokenQueueRepository, getTokenRepository, getTokenResearchRepository } from "./repository";
import { logger } from "@/lib/logger";

/** Enqueues every token whose effective qualification is `pass` (computed pass, or an active audit-noted manual override). A FAIL override blocks queueing. */
export async function queueQualifiedTokens(): Promise<{ considered: number; queued: number }> {
  const [tokens, qualifications, queue, research, settings] = await Promise.all([
    getTokenRepository(), getTokenQualificationRepository(), getTokenQueueRepository(), getTokenResearchRepository(),
    getTokenQualificationSettingsRepository().then((r) => r.get()),
  ]);
  const page = await tokens.listTokens({ pageSize: 100, status: "active" });
  let queued = 0;
  for (const token of page.items) {
    const [computed, override] = await Promise.all([qualifications.latest(token.id), qualifications.latestOverride(token.id)]);
    const qualification = effectiveQualification(computed, override);
    if (!computed && !override) continue;
    if (qualification.status !== "pass") continue;
    // Tier only orders the queue (priority-first); it never decides who qualifies.
    const [market] = await research.listMarketSnapshots(token.id, 1);
    const tier = deriveTokenTier(qualification.status, { liquidityUsd: market?.liquidityUsd, volume24hUsd: market?.volume24hUsd }, settings);
    const res = await enqueueQualifiedToken(queue, {
      tokenId: token.id, chain: token.chain, address: token.address, qualificationStatus: qualification.status, priority: queuePriorityForTier(tier),
    });
    if (res.queued) queued += 1;
  }
  return { considered: page.items.length, queued };
}

/** Claims one queued qualified token and registers it as a discovery target for the existing token scan. */
export async function processNextQueuedToken(): Promise<{ processed: boolean; tokenId?: string; error?: string }> {
  const [queue, discovery] = await Promise.all([getTokenQueueRepository(), getDiscoveryRepository()]);
  const item = await queue.claimNext();
  if (!item) return { processed: false };
  try {
    await discovery.upsertTarget({ chain: item.chain, mint: item.address, label: null, enabled: true });
    await queue.complete(item.id);
    return { processed: true, tokenId: item.tokenId };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    logger.error("processNextQueuedToken failed", { error: message });
    await queue.fail(item.id, message);
    return { processed: true, tokenId: item.tokenId, error: message };
  }
}
