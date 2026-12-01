import { describe, expect, it } from "vitest";
import {
  COMPONENT_RULES_1,
  COMPONENT_RULES_VERSION,
  SOL_MINT,
  USDC_MINT,
  computeComponents1,
  computePortfolio,
  resolveScoringConfig,
  scoreConsistency,
  scoreRealizedExits,
  scoreRiskAdjustedPerformance,
  wilsonLowerBound,
  type ScoreInput,
  type Trade,
} from "../src";

const T0 = Date.parse("2026-11-01T00:00:00Z");
const at = (h: number) => new Date(T0 + h * 3_600_000).toISOString();
let n = 0;
const trade = (o: Partial<Trade> & Pick<Trade, "side" | "tokenAmount" | "quoteAmount" | "tokenMint">): Trade => ({
  signature: `s${n++}`, blockTime: at(0), source: "JUPITER", quoteMint: SOL_MINT, quoteKind: "SOL", ...o,
});

/** One token per result: buy 100 for `cost`, sell all for `proceeds` one hour later. Results run in the order given. */
function wallet(results: Array<{ cost: number; proceeds: number; usd?: boolean }>, extraBuysOnly = 0): ScoreInput {
  const trades: Trade[] = [];
  results.forEach((r, i) => {
    const q = r.usd ? { quoteMint: USDC_MINT, quoteKind: "USD" as const } : {};
    trades.push(trade({ tokenMint: `T${i}`, side: "buy", tokenAmount: 100, quoteAmount: r.cost, blockTime: at(i * 2), ...q }));
    trades.push(trade({ tokenMint: `T${i}`, side: "sell", tokenAmount: 100, quoteAmount: r.proceeds, blockTime: at(i * 2 + 1), ...q }));
  });
  for (let i = 0; i < extraBuysOnly; i++) {
    trades.push(trade({ tokenMint: `H${i}`, side: "buy", tokenAmount: 100, quoteAmount: 1, blockTime: at(1000 + i) }));
  }
  const { metrics, positions } = computePortfolio(trades);
  return { metrics, positions };
}
const wins = (k: number, losses = 0) => [
  ...Array.from({ length: k }, () => ({ cost: 1, proceeds: 1.5 })),
  ...Array.from({ length: losses }, () => ({ cost: 1, proceeds: 0.5 })),
];

describe("M5b wilsonLowerBound", () => {
  it("is 0 for no sample, never exceeds the raw rate, and grows with sample size at the same rate", () => {
    expect(wilsonLowerBound(0, 0)).toBe(0);
    expect(wilsonLowerBound(5, 4)).toBe(0); // invalid input never scores
    expect(wilsonLowerBound(7, 10)).toBeLessThan(0.7);
    expect(wilsonLowerBound(70, 100)).toBeGreaterThan(wilsonLowerBound(7, 10));
    expect(wilsonLowerBound(10, 10)).toBeLessThan(1);
  });
});

describe("M5b consistency", () => {
  it("is withheld (insufficient, 0 points, reason) below the minimum sample", () => {
    const c = scoreConsistency(wallet(wins(9)));
    expect(c.status).toBe("insufficient");
    expect(c.points).toBe(0);
    expect(c.ratio).toBeNull();
    expect(c.reason).toMatch(/9 realized result/);
  });

  it("scores points that never exceed the weight, and a larger sample at the same win rate scores higher", () => {
    const small = scoreConsistency(wallet(wins(8, 2))); // 80 % of 10
    const large = scoreConsistency(wallet(wins(80, 20))); // 80 % of 100
    expect(small.status).toBe("scored");
    expect(large.points).toBeGreaterThan(small.points);
    for (const c of [small, large]) {
      expect(c.points).toBeGreaterThanOrEqual(0);
      expect(c.points).toBeLessThanOrEqual(c.maxPoints);
      expect(c.maxPoints).toBe(20);
    }
  });

  it("a losing wallet scores 0 points but is still 'scored' (a real result, not missing data)", () => {
    const c = scoreConsistency(wallet(wins(1, 11)));
    expect(c.status).toBe("scored");
    expect(c.points).toBe(0);
  });

  it("lists the evidence it used, each with a basis label", () => {
    const c = scoreConsistency(wallet(wins(8, 2)));
    const labels = c.evidence.map((e) => e.label);
    expect(labels).toEqual(expect.arrayContaining(["Realized results (token x quote)", "Winning results", "Win rate", "Win rate, 95% lower bound"]));
    expect(c.evidence.every((e) => ["observed", "calculated", "estimated"].includes(e.basis))).toBe(true);
    expect(c.evidence.find((e) => e.label === "Win rate")!.basis).toBe("estimated");
  });
});

describe("M5b risk-adjusted performance", () => {
  it("is 'unavailable' for a wallet with no SOL-quoted results (USD-only is never mixed in)", () => {
    const c = scoreRiskAdjustedPerformance(wallet(Array.from({ length: 12 }, () => ({ cost: 100, proceeds: 150, usd: true }))));
    expect(c.status).toBe("unavailable");
    expect(c.points).toBe(0);
    expect(c.reason).toMatch(/SOL/);
  });

  it("is insufficient below the minimum number of SOL results", () => {
    const c = scoreRiskAdjustedPerformance(wallet(wins(5)));
    expect(c.status).toBe("insufficient");
    expect(c.points).toBe(0);
  });

  it("scores 0 (but 'scored') when realized SOL PnL is not positive", () => {
    const c = scoreRiskAdjustedPerformance(wallet(wins(2, 10)));
    expect(c.status).toBe("scored");
    expect(c.points).toBe(0);
    expect(c.evidence.find((e) => e.label === "PnL / drawdown ratio")!.value).toBe(0);
  });

  it("floors the drawdown so a smooth winning streak gets a bounded ratio, not infinity", () => {
    const c = scoreRiskAdjustedPerformance(wallet(wins(12)));
    // pnl 6, cost 12, drawdown 0 -> floored to 1.2 -> ratio 5 -> capped at the ceiling (full weight)
    expect(c.status).toBe("scored");
    expect(c.ratio).toBe(1);
    expect(c.points).toBe(c.maxPoints);
    expect(c.evidence.find((e) => e.label === "Drawdown used (floored)")!.value).toBeCloseTo(1.2, 4);
  });

  it("the same profit with a deeper drawdown scores lower", () => {
    // Both: 12 wins (+0.5 each) and 4 losses (-0.5 each) => pnl +4. Losses first (deep drawdown) vs spread out.
    const lossesFirst = [...wins(0, 4), ...wins(12)];
    const spread: Array<{ cost: number; proceeds: number }> = [];
    for (let i = 0; i < 4; i++) spread.push(...wins(3), ...wins(0, 1));
    const deep = scoreRiskAdjustedPerformance(wallet(lossesFirst));
    // wins-first then losses at the end gives a different drawdown path again
    const smooth = scoreRiskAdjustedPerformance(wallet(spread));
    expect(deep.status).toBe("scored");
    expect(smooth.status).toBe("scored");
    expect(smooth.points).toBeGreaterThan(deep.points);
  });
});

describe("M5b realized exits", () => {
  it("is insufficient below the minimum number of tokens bought", () => {
    const c = scoreRealizedExits(wallet(wins(9)));
    expect(c.status).toBe("insufficient");
    expect(c.points).toBe(0);
  });

  it("scores by the share of bought tokens that have a realized exit", () => {
    const allExited = scoreRealizedExits(wallet(wins(12)));
    const halfExited = scoreRealizedExits(wallet(wins(12), 12)); // +12 tokens bought and never sold
    expect(allExited.ratio).toBe(1);
    expect(halfExited.status).toBe("scored");
    expect(halfExited.points).toBeLessThan(allExited.points);
    expect(halfExited.evidence.find((e) => e.label === "Exit rate")!.value).toBeCloseTo(0.5, 4);
  });

  it("halves the credit when realized PnL is not positive in any priced currency", () => {
    const profitable = scoreRealizedExits(wallet(wins(12)));
    const losing = scoreRealizedExits(wallet(wins(0, 12)));
    expect(losing.ratio).toBeCloseTo(profitable.ratio! * COMPONENT_RULES_1.realizedExits.nonPositivePnlMultiplier, 4);
  });

  it("counts tokens, so a USD exit counts the same as a SOL exit", () => {
    const usd = scoreRealizedExits(wallet(Array.from({ length: 12 }, () => ({ cost: 100, proceeds: 150, usd: true }))));
    expect(usd.ratio).toBe(1);
  });
});

describe("M5b determinism, weights and wording", () => {
  it("same input + same config => identical output; input is not mutated", () => {
    const input = wallet(wins(14, 6));
    const snapshot = JSON.stringify(input);
    expect(JSON.stringify(computeComponents1(input))).toBe(JSON.stringify(computeComponents1(input)));
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it("uses the configured weights as the maximum, and points scale with them", () => {
    const input = wallet(wins(12));
    const custom = resolveScoringConfig({ weights: { consistency: 30, earlyEntry: 10, riskAdjustedPerformance: 10 } });
    const a = computeComponents1(input);
    const b = computeComponents1(input, custom);
    expect(b.consistency.maxPoints).toBe(30);
    expect(b.consistency.ratio).toBe(a.consistency.ratio);
    expect(b.consistency.points).toBeCloseTo(a.consistency.ratio! * 30, 2);
    expect(b.riskAdjustedPerformance.maxPoints).toBe(10);
  });

  it("an empty wallet scores nothing and never throws", () => {
    const { metrics, positions } = computePortfolio([]);
    const out = computeComponents1({ metrics, positions });
    for (const c of Object.values(out)) {
      expect(c.points).toBe(0);
      expect(c.status).not.toBe("scored");
      expect(c.reason).toBeTruthy();
    }
  });

  it("the shaping numbers are pinned: changing them requires a new COMPONENT_RULES_VERSION", () => {
    expect(COMPONENT_RULES_VERSION).toBe("components-1");
    expect(COMPONENT_RULES_1).toEqual({
      consistency: { z: 1.96, floor: 0.3, ceiling: 0.6 },
      riskAdjusted: { drawdownFloorShare: 0.1, floor: 0, ceiling: 3 },
      realizedExits: { floor: 0.2, ceiling: 0.8, nonPositivePnlMultiplier: 0.5 },
    });
    expect(Object.isFrozen(COMPONENT_RULES_1)).toBe(true);
  });

  it("no reason / label / evidence text promises results (AGENTS.md wording rule)", () => {
    const outs = [computeComponents1(wallet(wins(14, 6))), computeComponents1(wallet(wins(2))), computeComponents1(computePortfolio([]))];
    const text = outs.flatMap((o) => Object.values(o)).flatMap((c) => [c.label, c.reason ?? "", ...c.evidence.map((e) => `${e.label} ${e.value}`)]).join(" ").toLowerCase();
    expect(text).not.toMatch(/\b(guarantee[ds]?|profitable|safe|sure|will win)\b/);
  });
});
