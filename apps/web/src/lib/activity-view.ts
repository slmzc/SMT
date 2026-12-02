import { eventDelaySeconds, monitorHealth, shortAddress, type MonitorConfig, type MonitorHealth, type MonitorState, type WalletActivityEvent } from "@smia/shared";

/** Pure view helpers for the Live Activity page (SMR-M12). */
export function delayLabel(seconds: number): string {
  if (seconds < 60) return "< 1 min";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  if (seconds < 86_400) return `${(seconds / 3600).toFixed(1)} h`;
  return `${(seconds / 86_400).toFixed(1)} d`;
}

export interface EventRow {
  id: string;
  walletId: string;
  walletShort: string;
  tokenShort: string;
  tokenMint: string;
  side: "buy" | "sell";
  /** e.g. "2 SOL" / "120 USD" / "unpriced swap" (token-for-token swaps have no SOL/USD leg). */
  quoteText: string;
  priced: boolean;
  blockTime: string;
  delay: string;
  /** Detected much later than it happened (longer than twice the tier's interval): shown so a stale event is never read as fresh. */
  late: boolean;
  source: string;
}

export function describeEvent(e: WalletActivityEvent, cfg: Pick<MonitorConfig, "intervalMinutes">): EventRow {
  const delay = eventDelaySeconds(e);
  const priced = e.quoteKind !== "OTHER";
  const amount = new Intl.NumberFormat("en-US", { maximumFractionDigits: e.quoteAmount >= 100 ? 1 : 3 }).format(e.quoteAmount);
  return {
    id: e.id, walletId: e.walletId, walletShort: shortAddress(e.walletAddress, 4, 4), tokenShort: shortAddress(e.tokenMint, 4, 4), tokenMint: e.tokenMint, side: e.side,
    quoteText: priced ? `${amount} ${e.quoteKind}` : "unpriced swap", priced, blockTime: e.blockTime, delay: delayLabel(delay),
    late: delay > cfg.intervalMinutes[e.tier] * 2 * 60, source: e.source,
  };
}

export interface MonitorSummary {
  enrolled: number;
  byHealth: Record<MonitorHealth, number>;
  byTier: { priority: number; standard: number; low: number };
}

export function summarizeMonitor(states: readonly MonitorState[]): MonitorSummary {
  const out: MonitorSummary = { enrolled: states.length, byHealth: { ok: 0, gap: 0, failing: 0, suspended: 0, muted: 0 }, byTier: { priority: 0, standard: 0, low: 0 } };
  for (const s of states) {
    out.byHealth[monitorHealth(s)] += 1;
    out.byTier[s.tier] += 1;
  }
  return out;
}
