import { runTick } from "@smia/shared";
import { HeliusProvider } from "@/lib/helius";
import { logger } from "@/lib/logger";
import { getConfig, getDiscoveryRepository, getRepository } from "@/lib/repository";
import { getRuntimeConfig } from "@/lib/runtime-settings";
import { handleTick } from "@/lib/tick";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Scheduled discovery tick (M4.8). Auth = SMIA_CRON_SECRET header (middleware does not apply HTTP Basic here).
 * Does nothing unless automation is enabled AND not paused (Radar page). No scheduler ships in the repo: see docs/discovery.md.
 */
export async function POST(req: Request) {
  let cfg;
  try {
    cfg = getConfig();
  } catch {
    return new Response(null, { status: 503 });
  }
  return handleTick(req, {
    cronSecret: cfg.cronSecret,
    onError: (e) => logger.error("discovery tick failed", { error: e instanceof Error ? e.message : String(e) }),
    run: async () => {
      const effective = await getRuntimeConfig();
      return runTick(
        { wallets: await getRepository(), discovery: await getDiscoveryRepository(), provider: cfg.mode === "live" && cfg.heliusKey ? new HeliusProvider(cfg.heliusKey) : null },
        { dailyCap: effective.dailyApiCap, automationShare: effective.automationShare, candidateMaxPages: effective.candidateMaxPages, dataMode: cfg.mode === "live" ? "live" : "demo" },
      );
    },
  });
}
