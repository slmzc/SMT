import "server-only";
import { automationCap, automationKey, leaseBudget, utcDay, type BudgetLease } from "@smia/shared";
import { getRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";

/** Provider id under which every Helius request is counted. */
export const HELIUS = "helius";
export type CallTrigger = "tick" | "manual";

/** Reserves Helius calls from today's budget; automation ("tick") is limited to the automation share. Release unused calls. */
export async function leaseHelius(calls: number, trigger: CallTrigger): Promise<BudgetLease> {
  const cfg = await getRuntimeConfig();
  return leaseBudget(await getRepository(), {
    provider: HELIUS, day: utcDay(new Date()), calls, dailyCap: cfg.dailyApiCap,
    ...(trigger === "tick" ? { automationShare: cfg.automationShare } : {}),
  });
}

/** How many calls automation could still reserve today. */
export async function automationRemaining(): Promise<number> {
  const [cfg, wallets] = await Promise.all([getRuntimeConfig(), getRepository()]);
  const day = utcDay(new Date());
  const [total, auto] = await Promise.all([wallets.getProviderUsage(HELIUS, day), wallets.getProviderUsage(automationKey(HELIUS), day)]);
  return Math.max(0, Math.min(cfg.dailyApiCap - total, automationCap(cfg.dailyApiCap, cfg.automationShare) - auto));
}
