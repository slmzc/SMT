import "server-only";
import { BACKTRACK_LIMITS, runBacktrackStep, type BacktrackRunResult } from "@smia/shared";
import { HeliusProvider } from "./helius";
import { getBacktrackRepository, getDiscoveryRepository, getEarlyBuyerRepository, getExtractionProgressRepository, getRepository, getWalletLifecycleRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";
import { reevaluateWallet } from "./wallet-lifecycle";

/** One bounded run of a backtracking campaign. The scheduled tick draws from the automation share of the daily budget. */
export async function runBacktrackCampaign(campaignId: string, trigger: "tick" | "manual"): Promise<BacktrackRunResult> {
  const cfg = await getRuntimeConfig();
  if (cfg.mode !== "live" || !cfg.heliusKey) {
    return { ran: false, steps: 0, callsUsed: 0, message: "Backtracking needs a connected database and HELIUS_API_KEY.", campaign: null };
  }
  const [campaigns, wallets, discovery, earlyBuyers, progress] = await Promise.all([
    getBacktrackRepository(), getRepository(), getDiscoveryRepository(), getEarlyBuyerRepository(), getExtractionProgressRepository(),
  ]);
  return runBacktrackStep(
    {
      campaigns, wallets, discovery, earlyBuyers, progress, provider: new HeliusProvider(cfg.heliusKey),
      evaluate: async (walletId) => {
        const r = await reevaluateWallet(walletId);
        if (!r) throw new Error("No score could be computed.");
        if (!r.lifecycle) throw new Error("The lifecycle gates could not be applied (see the server log).");
        const state = await (await getWalletLifecycleRepository()).get(walletId);
        return { score: r.score.score, confidence: r.score.confidence, lifecycleState: state?.state ?? null };
      },
    },
    campaignId,
    { dailyCap: cfg.dailyApiCap, dataMode: "live", maxSteps: Math.min(3, BACKTRACK_LIMITS.maxStepsPerRun), ...(trigger === "tick" ? { automationShare: cfg.automationShare } : {}) },
  );
}

/** Scheduled resume: the least recently updated paused campaign. Drafts are never started automatically. */
export async function resumeNextBacktrackCampaign(): Promise<BacktrackRunResult | null> {
  const paused = (await (await getBacktrackRepository()).list(100)).filter((c) => c.status === "paused").sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  return paused[0] ? runBacktrackCampaign(paused[0].id, "tick") : null;
}
