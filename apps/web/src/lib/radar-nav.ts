/** Pure helpers for the Radar hub (M4.9j): sub-navigation structure and the "stale" rule. */
export const RADAR_NAV = [
  { key: "hub", href: "/radar", label: "Overview" },
  { key: "candidates", href: "/radar/candidates", label: "Candidates" },
  { key: "tokens", href: "/tokens", label: "Tokens" },
  { key: "clusters", href: "/clusters", label: "Clusters" },
  { key: "campaigns", href: "/campaigns", label: "Campaigns" },
  { key: "history", href: "/radar/history", label: "History" },
  { key: "settings", href: "/radar/settings", label: "Settings" },
] as const;
export type RadarNavKey = (typeof RADAR_NAV)[number]["key"];

export const STALE_AFTER_HOURS = 24;

/** true when there is no run yet or the newest run started more than 24 h ago. `runStartedAt` = ISO of the newest run. */
export function isDiscoveryStale(runStartedAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!runStartedAt) return true;
  const t = Date.parse(runStartedAt);
  if (Number.isNaN(t)) return true;
  return now.getTime() - t > STALE_AFTER_HOURS * 3_600_000;
}

/** One-line description of the saved qual-1 thresholds shown on the hub (values come from settings, never hard-coded). */
export function qualificationSummary(saved: Record<string, number>, defaults: { minSwaps: number; minDistinctTokens: number; minActiveDays: number }): string {
  const v = { ...defaults, ...saved };
  return `at least ${v.minSwaps} swaps, ${v.minDistinctTokens} distinct tokens and ${v.minActiveDays} active days`;
}
