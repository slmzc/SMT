import "server-only";
import { reserveBudget, runMonitor, utcDay, type MonitorRunResult } from "@smia/shared";
export { monitorConfigFromEnv } from "./monitor-env";
import { getMonitorSettings, getRuntimeConfig } from "./runtime-settings";
import { HeliusProvider } from "./helius";
import { getRepository, getWalletLifecycleRepository, getWalletMonitorRepository } from "./repository";

export type MonitorRunOutcome = MonitorRunResult | { ran: false; status: "unavailable"; reason: string };

/**
 * One bounded monitoring run (scheduled tick or the "Run now" button). Provider calls are reserved from the daily budget BEFORE each
 * request: the scheduled tick draws from the automation share (SMIA_AUTOMATION_SHARE), a manual run from the whole daily cap.
 * A scheduled tick does nothing while monitoring is paused (the default); a manual run is allowed when paused.
 */
export async function runWalletMonitor(trigger: "tick" | "manual"): Promise<MonitorRunOutcome> {
  const cfg = await getRuntimeConfig();
  if (cfg.mode !== "live" || !cfg.heliusKey) return { ran: false, status: "unavailable", reason: "Live monitoring needs a configured database and HELIUS_API_KEY." };
  const [wallets, lifecycle, monitor] = await Promise.all([getRepository(), getWalletLifecycleRepository(), getWalletMonitorRepository()]);
  const provider = new HeliusProvider(cfg.heliusKey);
  const day = utcDay(new Date());
  const req = (calls: number) => ({ provider: provider.id, day, calls, dailyCap: cfg.dailyApiCap, ...(trigger === "tick" ? { automationShare: cfg.automationShare } : {}) });
  return runMonitor(
    {
      monitor, lifecycle, wallets, provider, config: await getMonitorSettings(),
      reserveCalls: (calls) => reserveBudget(wallets, req(calls)),
      releaseCalls: async (calls) => {
        await wallets.releaseProviderUsage(provider.id, day, calls);
        if (trigger === "tick") await wallets.releaseProviderUsage(`${provider.id}:automation`, day, calls);
      },
    },
    { trigger, force: trigger === "manual" },
  );
}
