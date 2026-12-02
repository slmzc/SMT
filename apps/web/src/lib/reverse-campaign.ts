import "server-only";
import { createReverseCampaign, type ReverseCampaign } from "@smia/shared";
import { getDiscoveryRepository, getRepository, getReverseCampaignRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";
import { runDiscovery } from "@smia/shared";
import { HeliusProvider } from "./helius";
import { logger } from "@/lib/logger";

/** Creates a campaign from the highest-score active wallets (historical winners). */
export async function createCampaignFromTopWallets(name: string, limit = 10): Promise<ReverseCampaign> {
  const [repo, campaigns] = await Promise.all([getRepository(), getReverseCampaignRepository()]);
  const page = await repo.listWallets({ status: "active", sort: "score", dir: "desc", pageSize: limit, page: 1 });
  const seeds = page.items.filter((w) => w.latestScore).map((w) => w.id);
  return createReverseCampaign(campaigns, { name, seedWalletIds: seeds });
}

/** Runs stored internal discovery sources for a campaign; provider-based sources remain available through the normal tick. */
export async function runReverseCampaign(campaignId: string): Promise<{ ok: boolean; message: string }> {
  const [campaigns, discovery, wallets] = await Promise.all([getReverseCampaignRepository(), getDiscoveryRepository(), getRepository()]);
  const campaign = await campaigns.getCampaign(campaignId);
  if (!campaign) return { ok: false, message: "Campaign not found." };
  await campaigns.startCampaign(campaignId);
  try {
    const cfg = await getRuntimeConfig();
    const provider = cfg.mode === "live" && cfg.heliusKey ? new HeliusProvider(cfg.heliusKey) : null;
    const res = await runDiscovery(
      { wallets, discovery, provider },
      {
        trigger: "manual",
        actor: `campaign:${campaign.id}`,
        sources: ["monitored-counterparties", "funders"],
        dailyCap: cfg.dailyApiCap,
        automationShare: cfg.automationShare,
        dataMode: cfg.mode === "live" ? "live" : "demo",
        force: true,
      },
    );
    if (res.refused) {
      await campaigns.failCampaign(campaignId, res.refused);
      return { ok: false, message: `Campaign could not run: ${res.refused}.` };
    }
    await campaigns.completeCampaign(campaignId, { runId: res.run.id, sources: res.run.sourceStats });
    return { ok: true, message: `Campaign completed; run ${res.run.id.slice(0, 8)} recorded.` };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    logger.error("runReverseCampaign failed", { error: message });
    await campaigns.failCampaign(campaignId, message);
    return { ok: false, message: `Campaign failed: ${message}` };
  }
}
