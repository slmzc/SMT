import { describe, expect, it } from "vitest";
import {
  assertNoLookAhead,
  dataQuality,
  formatBacktestReport,
  qualificationStability,
  runWalletBacktest,
  truncateAsOf,
  type BacktestObservation,
} from "../src/backtest";

const T = 1_000;
const cfg = { asOf: 10 * T, horizonMs: 5 * T, threshold: 50, minSample: 2 };
const obs = (wallet: string, ts: number, pnl: number): BacktestObservation & { pnl: number } => ({ wallet, ts, pnl });
const sum = (o: readonly { pnl: number }[]) => o.reduce((a, b) => a + b.pnl, 0);

describe("backtest (M17)", () => {
  it("truncates to ts <= asOf and the scorer never sees the future", () => {
    const data = [obs("a", 5 * T, 40), obs("a", 9 * T, 40), obs("a", 11 * T, 1000), obs("b", 12 * T, 1000)];
    const seen: number[] = [];
    const r = runWalletBacktest({
      observations: data,
      outcomes: [],
      scorer: (o) => {
        assertNoLookAhead(o, cfg.asOf);
        seen.push(...o.map((x) => x.ts));
        return sum(o as { pnl: number }[]);
      },
      config: cfg,
    });
    expect(Math.max(...seen)).toBeLessThanOrEqual(cfg.asOf);
    expect(r.futureObservationsExcluded).toBe(2);
    expect(r.walletsSeen).toBe(1); // b only has future data
    expect(r.qualified).toEqual(["a"]); // 80 >= 50; the 1000 future win is ignored
  });

  it("changing future data does not change the result", () => {
    const base = [obs("a", 1 * T, 30), obs("a", 2 * T, 30)];
    const scorer = (o: readonly { pnl: number }[]) => sum(o);
    const r1 = runWalletBacktest({ observations: [...base, obs("a", 20 * T, -9999)], outcomes: [], scorer, config: cfg });
    const r2 = runWalletBacktest({ observations: [...base, obs("a", 20 * T, 9999)], outcomes: [], scorer, config: cfg });
    expect(r1.qualified).toEqual(r2.qualified);
    expect(r1.scored).toBe(r2.scored);
  });

  it("computes precision and coverage only from the outcome window", () => {
    const data = [obs("a", T, 60), obs("a", 2 * T, 0), obs("b", T, 60), obs("b", 2 * T, 0), obs("c", T, 60), obs("c", 2 * T, 0)];
    const r = runWalletBacktest({
      observations: data,
      outcomes: [
        { wallet: "a", ts: 11 * T, positive: true },
        { wallet: "b", ts: 12 * T, positive: false },
        { wallet: "c", ts: 9 * T, positive: true }, // before asOf: ignored
        { wallet: "a", ts: 99 * T, positive: false }, // after horizon: ignored
      ],
      scorer: (o) => sum(o as { pnl: number }[]),
      config: cfg,
    });
    expect(r.qualified).toEqual(["a", "b", "c"]);
    expect(r.qualifiedWithOutcome).toBe(2);
    expect(r.precision).toBe(0.5);
    expect(r.coverage).toBeCloseTo(2 / 3);
  });

  it("returns null precision with no ground truth and skips small samples", () => {
    const r = runWalletBacktest({
      observations: [obs("a", T, 100)],
      outcomes: [],
      scorer: (o) => sum(o as { pnl: number }[]),
      config: cfg,
    });
    expect(r.skippedInsufficientSample).toBe(1);
    expect(r.precision).toBeNull();
    expect(r.coverage).toBeNull();
    expect(r.caveats.length).toBeGreaterThan(0);
  });

  it("skips null/NaN scores and rejects invalid config", () => {
    const data = [obs("a", T, 1), obs("a", 2 * T, 1)];
    const r = runWalletBacktest({ observations: data, outcomes: [], scorer: () => null, config: cfg });
    expect(r.scored).toBe(0);
    expect(() => runWalletBacktest({ observations: data, outcomes: [], scorer: () => 1, config: { ...cfg, horizonMs: 0 } })).toThrow();
    expect(() => runWalletBacktest({ observations: data, outcomes: [], scorer: () => 1, config: { ...cfg, minSample: 0 } })).toThrow();
  });

  it("measures qualification stability between two dates", () => {
    const data = [obs("a", T, 60), obs("a", 2 * T, 0), obs("b", T, 60), obs("b", 2 * T, 0), obs("b", 14 * T, -100)];
    const scorer = (o: readonly { pnl: number }[]) => sum(o);
    const early = runWalletBacktest({ observations: data, outcomes: [], scorer, config: cfg });
    const late = runWalletBacktest({ observations: data, outcomes: [], scorer, config: { ...cfg, asOf: 15 * T } });
    expect(qualificationStability(early, late)).toBe(0.5);
  });

  it("truncateAsOf / assertNoLookAhead tripwire", () => {
    expect(truncateAsOf([{ ts: 1 }, { ts: 5 }], 3)).toEqual([{ ts: 1 }]);
    expect(() => assertNoLookAhead([{ ts: 5 }], 3)).toThrow(/look-ahead/);
  });

  it("reports data quality problems and formats a report with caveats", () => {
    const q = dataQuality([{ id: "1", wallet: "a", ts: 5 }, { id: "1", wallet: "a", ts: 5 }, { id: "2", ts: -1 }]);
    expect(q).toMatchObject({ total: 3, duplicates: 1, missingWallet: 1, invalidTimestamp: 1 });
    expect(dataQuality([]).duplicateRate).toBeNull();
    const text = formatBacktestReport(
      runWalletBacktest({ observations: [], outcomes: [], scorer: () => 1, config: cfg }),
    );
    expect(text).toContain("Caveats:");
    expect(text).toContain("not evidence of future profitability");
  });
});
