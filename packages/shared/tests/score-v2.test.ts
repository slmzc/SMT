import { describe, expect, it } from "vitest";
import { computeScoreV2, transitionWalletLifecycle, WALLET_LIFECYCLE_STATES } from "../src/score-v2";
import type { PortfolioMetrics } from "../src/analytics";

const metrics: PortfolioMetrics = {
  trades: { total: 20, buys: 12, sells: 8, priced: 20, unpriced: 0, tokens: 3 },
  activity: { firstTradeAt: "2026-01-01T00:00:00Z", lastTradeAt: "2026-01-02T00:00:00Z", activeDays: 2, spanDays: 1 },
  realized: { SOL: { pnl: 5, costMatched: 10, proceedsMatched: 15, roiPct: 50, results: 5, wins: 4 }, USD: { pnl: 0, costMatched: 0, proceedsMatched: 0, roiPct: null, results: 0, wins: 0 }, NATIVE: { pnl: 0, costMatched: 0, proceedsMatched: 0, roiPct: null, results: 0, wins: 0 } },
  winRate: { value: 0.8, wins: 4, results: 5, reason: null },
  avgHoldingHours: 12,
  realizedDrawdownSol: 10,
  topPositionShare: 0.4,
  sample: { sufficient: true, minSample: 10, results: 5 },
  coverage: { unmatchedSells: 0, unmatchedTokens: 0, negativeBalanceTokens: 0, notes: [] },
};

describe("SMR-M7 score v2", () => {
  it("computes a bounded score with all eight components", () => {
    const res = computeScoreV2({ metrics, earlyEntryEvidence: 5, associationEvidence: 3, openPositions: 1, unrealizedPnlUsd: 25 });
    expect(res.version).toBe("score-2");
    expect(res.score).toBeGreaterThanOrEqual(0);
    expect(res.score).toBeLessThanOrEqual(100);
    expect(Object.keys(res.components)).toHaveLength(8);
  });
  it("keeps confidence below one", () => {
    const res = computeScoreV2({ metrics, earlyEntryEvidence: 20, associationEvidence: 20, openPositions: 2, unrealizedPnlUsd: 100 });
    expect(res.confidence).toBeLessThanOrEqual(1);
  });
  it("a thin history (one huge win) is capped and can never be elite", () => {
    const thin: PortfolioMetrics = { ...metrics, realized: { ...metrics.realized, SOL: { pnl: 500, costMatched: 1, proceedsMatched: 501, roiPct: 50000, results: 1, wins: 1 } }, sample: { sufficient: false, minSample: 10, results: 1 } };
    const res = computeScoreV2({ metrics: thin, earlyEntryEvidence: 50, associationEvidence: 50, openPositions: 0, unrealizedPnlUsd: 500 });
    expect(res.maxTier).toBe("insufficient");
    expect(res.score).toBeLessThanOrEqual(60);
  });
  it("a deep sample can reach the elite tier", () => {
    const deep: PortfolioMetrics = { ...metrics, realized: { ...metrics.realized, SOL: { ...metrics.realized.SOL, results: 25, wins: 18 } }, sample: { sufficient: true, minSample: 10, results: 25 } };
    expect(computeScoreV2({ metrics: deep, earlyEntryEvidence: 10, associationEvidence: 5, openPositions: 0, unrealizedPnlUsd: 0 }).maxTier).toBe("elite");
  });
  it("validates lifecycle transitions", () => {
    expect(transitionWalletLifecycle("new", "start_investigation")).toBe("investigating");
    expect(transitionWalletLifecycle("investigating", "qualify")).toBe("qualified");
    expect(() => transitionWalletLifecycle("new", "qualify")).toThrow(/Invalid lifecycle transition/);
    expect(WALLET_LIFECYCLE_STATES).toContain("monitoring");
  });
});
