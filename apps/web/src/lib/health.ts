import "server-only";
import { utcDay } from "@smia/shared";
import { alertSettings, type HealthView } from "./alerts";
import { getRepository, getSignalLogRepository, getWalletMonitorRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";

/** What is actually running, from marks left by the runs themselves. */
export async function loadHealth(): Promise<HealthView> {
  const cfg = await getRuntimeConfig();
  const monitor = await getWalletMonitorRepository();
  const [control, runs, used, alerts, beats] = await Promise.all([
    monitor.getControl(), monitor.listRuns(1), (await getRepository()).getProviderUsage("helius", utcDay(new Date())), alertSettings(),
    // A missing table means migration 0030 has not been applied.
    getSignalLogRepository().then((r) => r.beats()).catch(() => null),
  ]);
  const at = (name: string) => beats?.find((b) => b.name === name)?.at ?? null;
  return {
    paused: control.paused, lastCheck: runs[0]?.startedAt ?? null, lastCron: at("cron"), lastWebhook: at("webhook"),
    cronReady: Boolean(cfg.cronSecret), webhookReady: Boolean(cfg.webhookSecret), used, cap: cfg.dailyApiCap, alerts, storage: beats !== null,
    live: cfg.mode === "live" && Boolean(cfg.heliusKey),
  };
}
