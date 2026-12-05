import { validateLifecycleConfig, type LifecycleConfig } from "./wallet-lifecycle";
import { validateMonitorConfig, type MonitorConfig } from "./wallet-monitor";

/**
 * Operator settings stored in the database. Only OVERRIDES are stored: a key that is absent uses the default
 * (environment variable or code default). Every field listed here is read by running code; secrets are never settings.
 * Every change is written to an append-only history.
 */
export const SETTING_GROUPS = [
  { id: "budget", title: "Provider budget" },
  { id: "scheduler", title: "Scheduler" },
  { id: "monitor", title: "Live monitoring" },
  { id: "extraction", title: "Early buyer extraction" },
  { id: "lifecycle", title: "Wallet qualification thresholds" },
  { id: "consensus", title: "Consensus signals" },
  { id: "perps", title: "Smart-money perp positions" },
  { id: "bitcoin", title: "Bitcoin tracking" },
  { id: "alerts", title: "Alert rules" },
  { id: "providers", title: "Data providers" },
] as const;
export type SettingGroupId = (typeof SETTING_GROUPS)[number]["id"];

export interface SettingDef { key: string; group: SettingGroupId; label: string; min: number; max: number; step?: number; hint?: string }

const def = (group: SettingGroupId, key: string, label: string, min: number, max: number, hint?: string, step?: number): SettingDef => ({ group, key, label, min, max, hint, step });

export const SETTING_DEFS: readonly SettingDef[] = [
  def("budget", "dailyApiCap", "Daily provider call cap (UTC day)", 1, 1_000_000),
  def("budget", "automationShare", "Share automation may use (%)", 10, 100),
  def("budget", "candidateMaxPages", "History pages per candidate", 1, 10),
  def("scheduler", "maintenanceStartHour", "Maintenance starts (UTC hour; Sri Lanka time is 5h30m ahead)", 0, 23, "No scheduled jobs inside the window. Set both hours, or neither."),
  def("scheduler", "maintenanceEndHour", "Maintenance ends (UTC hour; Sri Lanka time is 5h30m ahead)", 0, 23),
  def("scheduler", "jobMaxFailures", "Failures in a row before a job is suspended", 1, 20),
  def("monitor", "monitorPriorityMinutes", "Elite poll interval (minutes)", 1, 10_080),
  def("monitor", "monitorStandardMinutes", "Qualified poll interval (minutes)", 1, 10_080),
  def("monitor", "monitorLowMinutes", "Emerging / Watch interval (minutes)", 1, 10_080),
  def("monitor", "monitorLowTier", "Also monitor Emerging / Watch (0 = no, 1 = yes)", 0, 1),
  def("monitor", "monitorMaxWallets", "Wallets per monitoring run", 1, 100),
  def("extraction", "earlyBuyerTopN", "Early buyers kept per token", 1, 100),
  def("extraction", "earlyBuyerWindowMinutes", "Early window (minutes, 0 = none)", 0, 10_080),
  def("extraction", "extractionMaxPagesTotal", "Pages per token across all runs", 1, 200),
  def("lifecycle", "emergingScore", "Emerging from score", 1, 100),
  def("lifecycle", "qualifiedScore", "Qualified from score", 1, 100),
  def("lifecycle", "eliteScore", "Elite from score", 1, 100),
  def("lifecycle", "hysteresis", "Points of slack before a drop", 0, 50),
  def("lifecycle", "qualifiedConfidence", "Minimum confidence: Qualified", 0, 1, undefined, 0.05),
  def("lifecycle", "eliteConfidence", "Minimum confidence: Elite", 0, 1, undefined, 0.05),
  def("consensus", "consensusWindowMinutes", "Buy window (minutes)", 15, 10_080),
  def("consensus", "consensusCooldownMinutes", "Cooldown after a signal closes (minutes)", 0, 10_080),
  def("consensus", "consensusMinGroups", "Independent groups needed", 2, 10),
  def("alerts", "alertMinBuyers", "Alert when this many independent wallets are buying", 2, 10),
  def("alerts", "alertMinSellers", "Alert when this many independent wallets are selling (0 = no sell alerts)", 0, 10),
  def("alerts", "alertSkipBots", "Leave fast bots out of signals and alerts (0 = no, 1 = yes)", 0, 1),
  def("providers", "useDexScreener", "DexScreener: prices, pools, icons (0 = off, 1 = on)", 0, 1),
  def("providers", "useGeckoTerminal", "GeckoTerminal: fills what DexScreener lacks (0 = off, 1 = on)", 0, 1, "No key. A low request limit, so some tokens fill in on a later visit."),
  def("providers", "useAlchemyPrices", "Alchemy prices: EVM tokens with no listing (0 = off, 1 = on)", 0, 1, "Uses your Alchemy keys and daily budget."),
  def("extraction", "holdersShown", "Big holders to list besides exchanges and pools (the biggest holders read are 20 on Solana, 10 on EVM chains)", 1, 50),
  def("extraction", "buyersShown", "Early buyers to list besides exchanges and pools", 1, 100),
  def("perps", "perpTraders", "Smart-money traders to follow, taken from the Hyperliquid leaderboard (biggest profit this month first)", 1, 100),
  def("perps", "perpMinAccount", "Smallest account value (USD) a leaderboard trader needs to be followed", 0, 100000000),
  def("perps", "perpMinPosition", "Smallest position (USD) that is reported when it opens, closes or changes", 1000, 1000000000),
  def("perps", "perpAutoMinutes", "While the page is open, read followed traders from the page itself when their last reading is older than this (minutes; 0 = the page only redraws, the scheduler does the reading)", 0, 120, "Reads the least recently read traders first, a few per round, so the public limit is respected."),
  def("perps", "perpMinChangePct", "A size change below this share of the earlier size is not reported (percent)", 1, 100),
  def("bitcoin", "btcAlertMinBtc", "Smallest Bitcoin movement (BTC) that is messaged when alerts are on", 0.1, 100000, "Smaller movements are still stored and shown.", 0.1),
  def("bitcoin", "btcAutoMinutes", "While the page is open, read followed wallets from the page itself when their last reading is older than this (minutes; 0 = the page only redraws, the scheduler does the reading)", 0, 120),
  def("bitcoin", "btcBigTxBtc", "Movements of at least this many BTC are listed as big transactions", 0.1, 100000, undefined, 0.1),
  def("providers", "autoLoadReads", "Load early buyers, big holders, risk checks and other networks by themselves when a token page opens (0 = only when asked, 1 = automatic)", 0, 1, "Saved results cost nothing. A first read of a token uses a few calls of the daily key budget, once per token."),
  def("providers", "useGoPlus", "GoPlus: EVM token risk report (0 = off, 1 = on)", 0, 1, "No key. Sends the token address to GoPlus."),
];

export type SettingValues = Record<string, number>;
const WHOLE = (d: SettingDef) => d.step === undefined;

export function lifecycleFromSettings(v: SettingValues, base: LifecycleConfig): LifecycleConfig {
  return {
    ...base,
    promote: { emerging: v.emergingScore ?? base.promote.emerging, qualified: v.qualifiedScore ?? base.promote.qualified, elite: v.eliteScore ?? base.promote.elite },
    hysteresis: v.hysteresis ?? base.hysteresis,
    minConfidence: { qualified: v.qualifiedConfidence ?? base.minConfidence.qualified, elite: v.eliteConfidence ?? base.minConfidence.elite },
  };
}

export function monitorFromSettings(v: SettingValues, base: MonitorConfig): MonitorConfig {
  return {
    ...base,
    intervalMinutes: {
      priority: v.monitorPriorityMinutes ?? base.intervalMinutes.priority,
      standard: v.monitorStandardMinutes ?? base.intervalMinutes.standard,
      low: v.monitorLowMinutes ?? base.intervalMinutes.low,
    },
    lowTierEnabled: v.monitorLowTier === undefined ? base.lowTierEnabled : v.monitorLowTier === 1,
    maxWalletsPerRun: v.monitorMaxWallets ?? base.maxWalletsPerRun,
  };
}

/**
 * Validates one group of form values (blank = remove the override) on top of the stored values.
 * The combined result must also pass the owning module's own rules, so a saved setting can never be ignored later.
 */
export function applySettingsForm(
  current: SettingValues, group: SettingGroupId, form: Readonly<Record<string, string>>,
  bases: { lifecycle: LifecycleConfig; monitor: MonitorConfig },
): { ok: true; values: SettingValues } | { ok: false; error: string } {
  const next: SettingValues = { ...current };
  for (const d of SETTING_DEFS.filter((x) => x.group === group)) {
    const raw = (form[d.key] ?? "").trim();
    if (raw === "") {
      delete next[d.key];
      continue;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < d.min || n > d.max || (WHOLE(d) && !Number.isInteger(n))) {
      return { ok: false, error: `${d.label}: enter ${WHOLE(d) ? "a whole number" : "a number"} from ${d.min} to ${d.max}.` };
    }
    next[d.key] = n;
  }
  try {
    if (group === "lifecycle") validateLifecycleConfig(lifecycleFromSettings(next, bases.lifecycle));
    if (group === "monitor") validateMonitorConfig(monitorFromSettings(next, bases.monitor));
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Invalid combination." };
  }
  if (group === "scheduler") {
    const [a, b] = [next.maintenanceStartHour, next.maintenanceEndHour];
    if ((a === undefined) !== (b === undefined)) return { ok: false, error: "Set both maintenance hours, or neither." };
    if (a !== undefined && a === b) return { ok: false, error: "The maintenance window cannot start and end in the same hour." };
  }
  return { ok: true, values: next };
}

export interface SettingChange { key: string; from: number | null; to: number | null }
export function diffSettings(a: SettingValues, b: SettingValues): SettingChange[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().flatMap((key) => (a[key] === b[key] ? [] : [{ key, from: a[key] ?? null, to: b[key] ?? null }]));
}

export interface SettingsHistoryEntry { id: string; actor: string; changes: SettingChange[]; createdAt: string }
export interface AppSettingsRepository {
  get(): Promise<SettingValues>;
  save(values: SettingValues, actor: string): Promise<void>;
  history(limit?: number): Promise<SettingsHistoryEntry[]>;
}

export class MemoryAppSettingsRepository implements AppSettingsRepository {
  private values: SettingValues = {};
  private log: SettingsHistoryEntry[] = [];
  async get() {
    return { ...this.values };
  }
  async save(values: SettingValues, actor: string) {
    const changes = diffSettings(this.values, values);
    if (!changes.length) return;
    this.values = { ...values };
    this.log.unshift({ id: globalThis.crypto.randomUUID(), actor, changes, createdAt: new Date().toISOString() });
  }
  async history(limit = 20) {
    return this.log.slice(0, limit);
  }
}
