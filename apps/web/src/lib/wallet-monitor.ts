import "server-only";
import { DEFAULT_MONITOR_CONFIG, reserveBudget, resolveMonitorConfig, runMonitor, utcDay, type MonitorConfig, type MonitorRunResult, type MonitorTier } from "@smia/shared";
import { HeliusProvider } from "./helius";
import { getConfig, getRepository, getWalletLifecycleRepository, getWalletMonitorRepository } from "./repository";
import { logger } from "./logger";


/**
 * Monitoring bounds from env (all optional; an invalid value is ignored and logged, never silently clamped):
 * SMR_MONITOR_INTERVAL_PRIORITY_MIN / _STANDARD_MIN / _LOW_MIN (minutes), SMR_MONITOR_LOW_TIER (true|false),
 * SMR_MONITOR_MAX_WALLETS_PER_RUN (1-100), SMR_MONITOR_PAGES_PER_WALLET (1-3), SMR_MONITOR_MAX_EVENTS_PER_WALLET (1-1000), SMR_MONITOR_MAX_FAILURES (1-20).
 * If the combination is invalid (e.g. Elite slower than Qualified) the defaults are used and the error is logged.
 */
export function monitorConfigFromEnv(env: Record<string, string | undefined> = process.env): MonitorConfig {
  const read = (key: string, lo: number, hi: number): number | undefined => {
    const raw = env[key];
    if (!raw) return undefined;
    const n = Number(raw);
    if (Number.isInteger(n) && n >= lo && n <= hi) return n;
    logger.warn("ignored invalid monitoring setting", { key });
    return undefined;
  };
  const interval: Partial<Record<MonitorTier, number>> = {};
  const p = read("SMR_MONITOR_INTERVAL_PRIORITY_MIN", 1, 10_080);
  const s = read("SMR_MONITOR_INTERVAL_STANDARD_MIN", 1, 10_080);
  const l = read("SMR_MONITOR_INTERVAL_LOW_MIN", 1, 10_080);
  if (p !== undefined) interval.priority = p;
  if (s !== undefined) interval.standard = s;
  if (l !== undefined) interval.low = l;
  const partial: Partial<Omit<MonitorConfig, "intervalMinutes">> = {};
  const w = read("SMR_MONITOR_MAX_WALLETS_PER_RUN", 1, 100);
  const pages = read("SMR_MONITOR_PAGES_PER_WALLET", 1, 3);
  const ev = read("SMR_MONITOR_MAX_EVENTS_PER_WALLET", 1, 1000);
  const fails = read("SMR_MONITOR_MAX_FAILURES", 1, 20);
  if (w !== undefined) partial.maxWalletsPerRun = w;
  if (pages !== undefined) partial.maxPagesPerWallet = pages;
  if (ev !== undefined) partial.maxEventsPerWalletPerRun = ev;
  if (fails !== undefined) partial.maxConsecutiveFailures = fails;
  if (env.SMR_MONITOR_LOW_TIER === "true") partial.lowTierEnabled = true;
  try {
    return resolveMonitorConfig({ ...partial, intervalMinutes: interval });
  } catch (e) {
    logger.error("invalid monitoring configuration; using defaults", { error: e instanceof Error ? e.message : String(e) });
    return { ...DEFAULT_MONITOR_CONFIG, intervalMinutes: { ...DEFAULT_MONITOR_CONFIG.intervalMinutes } };
  }
}

export type MonitorRunOutcome = MonitorRunResult | { ran: false; status: "unavailable"; reason: string };

/**
 * One bounded monitoring run (scheduled tick or the "Run now" button). Provider calls are reserved from the daily budget BEFORE each
 * request: the scheduled tick draws from the automation share (SMIA_AUTOMATION_SHARE), a manual run from the whole daily cap.
 * A scheduled tick does nothing while monitoring is paused (the default); a manual run is allowed when paused.
 */
export async function runWalletMonitor(trigger: "tick" | "manual"): Promise<MonitorRunOutcome> {
  const cfg = getConfig();
  if (cfg.mode !== "live" || !cfg.heliusKey) return { ran: false, status: "unavailable", reason: "Live monitoring needs a configured database and HELIUS_API_KEY." };
  const [wallets, lifecycle, monitor] = await Promise.all([getRepository(), getWalletLifecycleRepository(), getWalletMonitorRepository()]);
  const provider = new HeliusProvider(cfg.heliusKey);
  const day = utcDay(new Date());
  const req = (calls: number) => ({ provider: provider.id, day, calls, dailyCap: cfg.dailyApiCap, ...(trigger === "tick" ? { automationShare: cfg.automationShare } : {}) });
  return runMonitor(
    {
      monitor, lifecycle, wallets, provider, config: monitorConfigFromEnv(),
      reserveCalls: (calls) => reserveBudget(wallets, req(calls)),
      releaseCalls: async (calls) => {
        await wallets.releaseProviderUsage(provider.id, day, calls);
        if (trigger === "tick") await wallets.releaseProviderUsage(`${provider.id}:automation`, day, calls);
      },
    },
    { trigger, force: trigger === "manual" },
  );
}
