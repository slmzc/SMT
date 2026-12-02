import { describe, expect, it } from "vitest";
import { DEFAULT_SCORE_V2_CONFIG, ScoreV2ConfigError, computeScoreV2, largestWinShareOf, parseScoreV2ConfigJson, resolveScoreV2Config } from "../src/score-v2";
import type { PortfolioMetrics } from "../src/analytics";

const metrics = (results: number, wins = Math.floor(results * 0.7)): PortfolioMetrics => ({
  trades: { total: results * 2, buys: results, sells: results, priced: results * 2, unpriced: 0, tokens: results },
  activity: { firstTradeAt: "2026-01-01T00:00:00Z", lastTradeAt: "2026-02-01T00:00:00Z", activeDays: 20, spanDays: 31 },
  realized: { SOL: { pnl: 20, costMatched: 40, proceedsMatched: 60, roiPct: 50, results, wins }, USD: { pnl: 0, costMatched: 0, proceedsMatched: 0, roiPct: null, results: 0, wins: 0 }, NATIVE: { pnl: 0, costMatched: 0, proceedsMatched: 0, roiPct: null, results: 0, wins: 0 } },
  winRate: { value: wins / Math.max(1, results), wins, results, reason: null },
  avgHoldingHours: 10,
  realizedDrawdownSol: 2,
  topPositionShare: 0.2,
  sample: { sufficient: results >= 10, minSample: 10, results },
  coverage: { unmatchedSells: 0, unmatchedTokens: 0, negativeBalanceTokens: 0, notes: [] },
});
const input = (results: number, largestWinShare?: number | null) => ({ metrics: metrics(results), earlyEntryEvidence: 10, associationEvidence: 10, openPositions: 0, unrealizedPnlUsd: 50, largestWinShare });

describe("SMR-M7 score v2 configuration", () => {
  it("default config is the spec weight set and sums to 100", () => {
    expect(Object.values(DEFAULT_SCORE_V2_CONFIG.weights).reduce((a, b) => a + b, 0)).toBe(100);
    expect(DEFAULT_SCORE_V2_CONFIG.weights).toMatchObject({ earlyEntry: 25, realizedProfit: 20, repeatability: 15, risk: 10, memeSmallCap: 10, exitTiming: 10, associations: 5, dataQuality: 5 });
  });
  it("accepts a valid re-weighting and rejects bad ones", () => {
    const ok = resolveScoreV2Config({ weights: { earlyEntry: 20, realizedProfit: 25 } });
    expect(ok.weights.earlyEntry).toBe(20);
    expect(() => resolveScoreV2Config({ weights: { earlyEntry: 30 } })).toThrow(ScoreV2ConfigError); // sum 105
    expect(() => resolveScoreV2Config({ weights: { earlyEntry: 50, realizedProfit: -5 } })).toThrow(ScoreV2ConfigError);
    expect(() => resolveScoreV2Config({ weights: { bogus: 1 } as never })).toThrow(/Unknown weight key/);
    expect(() => resolveScoreV2Config({ gates: { minResultsEmerging: 12 } })).toThrow(/ascending/);
    expect(() => resolveScoreV2Config({ winShareLimits: { blockElite: 0.9, blockQualified: 0.6 } })).toThrow(ScoreV2ConfigError);
  });
  it("the configured weights actually change the score", () => {
    const a = computeScoreV2(input(25, 0.2));
    const b = computeScoreV2(input(25, 0.2), resolveScoreV2Config({ weights: { earlyEntry: 5, realizedProfit: 40 } }));
    expect(a.score).not.toBe(b.score);
  });
});

describe("SMR-M7 single-win guard", () => {
  it("a deep sample with a diversified record can still reach elite", () => {
    const r = computeScoreV2(input(25, 0.2));
    expect(r.maxTier).toBe("elite");
    expect(r.reasonCodes).toEqual([]);
  });
  it("one position supplying >50% of profit blocks elite", () => {
    const r = computeScoreV2(input(25, 0.6));
    expect(r.maxTier).toBe("qualified");
    expect(r.reasonCodes).toContain("single_win_blocks_elite");
    expect(r.gated).toBe(true);
    expect(r.score).toBeLessThanOrEqual(60);
  });
  it("one position supplying >75% of profit also blocks qualified", () => {
    const r = computeScoreV2(input(25, 0.9));
    expect(r.maxTier).toBe("emerging");
    expect(r.reasonCodes).toContain("single_win_blocks_qualified");
  });
  it("unknown concentration applies no cap but is reported", () => {
    const r = computeScoreV2(input(25, null));
    expect(r.maxTier).toBe("elite");
    expect(r.reasonCodes).toContain("win_concentration_unknown");
  });
  it("small samples report the sample reason and expose sampleResults", () => {
    const r = computeScoreV2(input(1, 1));
    expect(r.maxTier).toBe("insufficient");
    expect(r.reasonCodes).toContain("sample_too_small");
    expect(r.sampleResults).toBe(1);
  });
});

describe("SMR-M7 helpers", () => {
  const pos = (pnl: number) => ({ realized: { SOL: { pnl, cost: 1, proceeds: 1 + pnl }, USD: { pnl: 0, cost: 0, proceeds: 0 }, NATIVE: { pnl: 0, cost: 0, proceeds: 0 } } });
  it("largestWinShareOf measures concentration of positive realized profit only", () => {
    expect(largestWinShareOf([pos(90), pos(5), pos(5), pos(-40)])).toBeCloseTo(0.9, 6);
    expect(largestWinShareOf([pos(10), pos(10)])).toBeCloseTo(0.5, 6);
  });
  it("largestWinShareOf is null when there is no profit", () => {
    expect(largestWinShareOf([])).toBeNull();
    expect(largestWinShareOf([pos(-5), pos(0)])).toBeNull();
  });
  it("parseScoreV2ConfigJson: empty = defaults, valid JSON applies, bad input throws", () => {
    expect(parseScoreV2ConfigJson(undefined)).toBe(DEFAULT_SCORE_V2_CONFIG);
    expect(parseScoreV2ConfigJson("   ")).toBe(DEFAULT_SCORE_V2_CONFIG);
    expect(parseScoreV2ConfigJson('{"gates":{"minResultsElite":30}}').gates.minResultsElite).toBe(30);
    expect(() => parseScoreV2ConfigJson("{nope")).toThrow(/not valid JSON/);
    expect(() => parseScoreV2ConfigJson("[1,2]")).toThrow(/JSON object/);
    expect(() => parseScoreV2ConfigJson('{"weights":{"earlyEntry":99}}')).toThrow(ScoreV2ConfigError);
  });
});
