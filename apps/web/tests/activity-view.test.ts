import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("../src/lib/repository", () => ({}));
vi.mock("../src/lib/helius", () => ({ HeliusProvider: class {} }));
import { DEFAULT_MONITOR_CONFIG, type MonitorState, type WalletActivityEvent } from "@smia/shared";
import { delayLabel, describeEvent, summarizeMonitor } from "../src/lib/activity-view";
import { monitorConfigFromEnv } from "../src/lib/wallet-monitor";

const ev = (over: Partial<WalletActivityEvent> = {}): WalletActivityEvent => ({
  id: "e1", walletId: "w1", chain: "solana", walletAddress: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", signature: "s", tokenMint: "DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK",
  side: "buy", blockTime: "2026-12-02T10:00:00.000Z", tokenAmount: 5, quoteMint: "So11111111111111111111111111111111111111112", quoteAmount: 2, quoteKind: "SOL",
  source: "JUPITER", tier: "priority", detectedAt: "2026-12-02T10:03:00.000Z", ...over,
});
const st = (over: Partial<MonitorState> = {}): MonitorState => ({
  walletId: "w", tier: "standard", enrolledAt: "2026-12-02T00:00:00Z", watermarkAt: "2026-12-02T00:00:00Z", lastPolledAt: null, lastSuccessAt: null, lastEventAt: null,
  consecutiveFailures: 0, lastError: null, nextPollAt: null, suspended: false, muted: false, gapCount: 0, lastGapAt: null, updatedAt: "2026-12-02T00:00:00Z", ...over,
});

describe("activity view helpers", () => {
  it("labels delays", () => {
    expect([30, 120, 5400, 90_000].map(delayLabel)).toEqual(["< 1 min", "2 min", "1.5 h", "1.0 d"]);
  });
  it("describes priced and unpriced events and never shows an unpriced swap as a SOL/USD amount", () => {
    expect(describeEvent(ev(), DEFAULT_MONITOR_CONFIG)).toMatchObject({ side: "buy", quoteText: "2 SOL", priced: true, delay: "3 min", late: false });
    const unpriced = describeEvent(ev({ quoteKind: "OTHER", quoteMint: "X" }), DEFAULT_MONITOR_CONFIG);
    expect(unpriced).toMatchObject({ priced: false, quoteText: "unpriced swap" });
  });
  it("flags an event detected after more than twice the tier interval as late", () => {
    const late = ev({ detectedAt: "2026-12-02T10:11:00.000Z" }); // 11 min > 2 x 5 min (priority)
    expect(describeEvent(late, DEFAULT_MONITOR_CONFIG).late).toBe(true);
    expect(describeEvent({ ...late, tier: "standard" }, DEFAULT_MONITOR_CONFIG).late).toBe(false); // 2 x 15 min
  });
  it("summarizes health and tiers", () => {
    const s = summarizeMonitor([st(), st({ suspended: true }), st({ consecutiveFailures: 2 }), st({ gapCount: 1, tier: "priority" }), st({ muted: true, tier: "low" })]);
    expect(s).toMatchObject({ enrolled: 5, byHealth: { ok: 1, suspended: 1, failing: 1, gap: 1, muted: 1 }, byTier: { priority: 1, standard: 3, low: 1 } });
  });
});

describe("monitorConfigFromEnv", () => {
  it("uses defaults and accepts valid overrides", () => {
    expect(monitorConfigFromEnv({})).toEqual(DEFAULT_MONITOR_CONFIG);
    const c = monitorConfigFromEnv({ SMR_MONITOR_INTERVAL_PRIORITY_MIN: "2", SMR_MONITOR_MAX_WALLETS_PER_RUN: "25", SMR_MONITOR_LOW_TIER: "true" });
    expect(c.intervalMinutes.priority).toBe(2);
    expect(c.maxWalletsPerRun).toBe(25);
    expect(c.lowTierEnabled).toBe(true);
  });
  it("ignores invalid values and falls back to defaults for an invalid combination", () => {
    expect(monitorConfigFromEnv({ SMR_MONITOR_MAX_WALLETS_PER_RUN: "9999", SMR_MONITOR_PAGES_PER_WALLET: "abc" })).toEqual(DEFAULT_MONITOR_CONFIG);
    expect(monitorConfigFromEnv({ SMR_MONITOR_INTERVAL_PRIORITY_MIN: "60", SMR_MONITOR_INTERVAL_STANDARD_MIN: "15" })).toEqual(DEFAULT_MONITOR_CONFIG);
  });
});
