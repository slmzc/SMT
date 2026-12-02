import "server-only";
import { runEvmMonitor } from "./evm-monitor";
import { checkMainWallets, reserveBudget, runMonitor, type MainWatchResult, utcDay, type MonitorRunResult, type WalletRecord } from "@smia/shared";
export { monitorConfigFromEnv } from "./monitor-env";
import { getMonitorSettings, getRuntimeConfig } from "./runtime-settings";
import { beat, processSignals } from "./alerts";
import { HeliusProvider } from "./helius";
import { logger } from "./logger";
import { getRepository, getWalletLifecycleRepository, getWalletMonitorRepository } from "./repository";

/** Wallets a person chose to follow (first 300; more than that cannot be polled in useful time anyway). */
export async function followedWallets(): Promise<WalletRecord[]> {
  const repo = await getRepository();
  const out: WalletRecord[] = [];
  for (let page = 1; page <= 3; page++) {
    const r = await repo.listWallets({ chain: "solana", monitored: true, status: "active", pageSize: 100, page });
    out.push(...r.items);
    if (page >= r.pageCount) break;
  }
  return out;
}
const followedWalletIds = async () => (await followedWallets()).map((w) => w.id);

export type MonitorRunOutcome = (MonitorRunResult & { mains?: MainWatchResult }) | { ran: false; status: "unavailable"; reason: string };

/**
 * One bounded monitoring run (scheduled tick or the "Run now" button). Provider calls are reserved from the daily budget BEFORE each
 * request: the scheduled tick draws from the automation share (SMIA_AUTOMATION_SHARE), a manual run from the whole daily cap.
 * A scheduled tick does nothing while monitoring is paused (the default); a manual run is allowed when paused.
 */
export async function runWalletMonitor(trigger: "tick" | "manual", opts: { unattended?: boolean } = {}): Promise<MonitorRunOutcome> {
  // Repeated checks from an open page nobody may be watching stay inside the automation share, like the scheduled tick.
  const limited = trigger === "tick" || opts.unattended === true;
  const cfg = await getRuntimeConfig();
  // EVM wallets are checked apart from Solana, so a missing or used-up Helius budget does not stop them.
  if (cfg.mode === "live" && (trigger === "manual" || !(await (await getWalletMonitorRepository()).getControl()).paused)) await runEvmMonitor(limited);
  if (cfg.mode !== "live" || !cfg.heliusKey) return { ran: false, status: "unavailable", reason: "Live monitoring needs a configured database and HELIUS_API_KEY." };
  const [wallets, lifecycle, monitor] = await Promise.all([getRepository(), getWalletLifecycleRepository(), getWalletMonitorRepository()]);
  const provider = new HeliusProvider(cfg.heliusKey);
  const day = utcDay(new Date());
  const req = (calls: number) => ({ provider: provider.id, day, calls, dailyCap: cfg.dailyApiCap, ...(limited ? { automationShare: cfg.automationShare } : {}) });
  const result = await runMonitor(
    {
      monitor, lifecycle, wallets, provider, config: await getMonitorSettings(),
      followed: () => followedWalletIds(),
      reserveCalls: (calls) => reserveBudget(wallets, req(calls)),
      releaseCalls: async (calls) => {
        await wallets.releaseProviderUsage(provider.id, day, calls);
        if (limited) await wallets.releaseProviderUsage(`${provider.id}:automation`, day, calls);
      },
    },
    { trigger, force: trigger === "manual" },
  );
  // Older signals are measured even while monitoring is paused.
  if (result.status === "paused") {
    await processSignals();
    return result;
  }
  await beat("monitor", result.status);
  // Then see whether a watched main wallet has paid a new wallet. A failure here must not hide the run's result.
  try {
    const mains = await checkMainWallets({
      wallets, provider, dailyCap: cfg.dailyApiCap, ...(limited ? { automationShare: cfg.automationShare } : {}),
      insertEvents: (events) => monitor.insertEvents(events),
    }, Math.floor(Date.now() / 300_000));
    await processSignals();
    return { ...result, mains };
  } catch (e) {
    logger.warn("main wallet check failed", { error: e instanceof Error ? e.message : String(e) });
    await processSignals();
    return result;
  }
}
