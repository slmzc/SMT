/**
 * Has a wallet stopped trading? Traders often leave a wallet and carry on from another one, so an old record must not be
 * read as current. "Quiet" is only claimed up to the moment the history was last read: no newer trade in stored data
 * does not mean there was none.
 */
export const QUIET_RULE = {
  /** Never call a wallet quiet before this many days without a trade. */
  minDays: 14,
  /** ... or before this many times its own usual gap between trading days. */
  gapFactor: 3,
} as const;

export type ActivityState = "active" | "quiet" | "unchecked" | "unknown";
export const ACTIVITY_TEXT: Record<ActivityState, { label: string; help: string }> = {
  active: { label: "active", help: "Traded recently, compared with its own usual rhythm." },
  quiet: { label: "gone quiet", help: "No trade for much longer than usual when its history was last read. The owner may have moved to another wallet." },
  unchecked: { label: "not checked lately", help: "No recent trade in the stored history, but it has not been read again since. Check before drawing conclusions." },
  unknown: { label: "no trades loaded", help: "There is no trade history to judge." },
};

export interface ActivityStatus {
  state: ActivityState;
  lastTradeAt: string | null;
  /** Days without a trade, counted up to `asOf`. */
  quietDays: number | null;
  /** When the history was last read (or the last trade, if unknown). */
  asOf: string | null;
  typicalGapDays: number | null;
}

const DAY = 86_400_000;

export function activityStatus(input: { tradeTimes: readonly string[]; readAt?: string | null; now: Date }): ActivityStatus {
  const times = input.tradeTimes.map((t) => Date.parse(t)).filter(Number.isFinite).sort((a, b) => a - b);
  if (!times.length) return { state: "unknown", lastTradeAt: null, quietDays: null, asOf: input.readAt ?? null, typicalGapDays: null };
  const last = times[times.length - 1]!;
  const days = [...new Set(times.map((t) => Math.floor(t / DAY)))];
  const gaps = days.slice(1).map((d, i) => d - days[i]!).sort((a, b) => a - b);
  const typical = gaps.length ? gaps[Math.floor(gaps.length / 2)]! : null;
  const limit = Math.max(QUIET_RULE.minDays, (typical ?? 0) * QUIET_RULE.gapFactor);
  const read = input.readAt ? Math.max(Date.parse(input.readAt), last) : last;
  const asOf = Number.isFinite(read) ? read : last;
  const since = (t: number) => Math.floor((t - last) / DAY);
  const state: ActivityState = since(asOf) >= limit ? "quiet" : since(input.now.getTime()) >= limit ? "unchecked" : "active";
  return {
    state, lastTradeAt: new Date(last).toISOString(), asOf: new Date(asOf).toISOString(), typicalGapDays: typical,
    quietDays: Math.max(0, since(state === "quiet" ? asOf : input.now.getTime())),
  };
}
