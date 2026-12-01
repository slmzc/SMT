import { describe, expect, it } from "vitest";
import { SOL_MINT, USDC_MINT, computePortfolio, type Trade } from "../src";

const T0 = Date.parse("2026-11-01T00:00:00Z");
const at = (h: number) => new Date(T0 + h * 3_600_000).toISOString();
let n = 0;
const trade = (o: Partial<Trade> & Pick<Trade, "side" | "tokenAmount" | "quoteAmount">): Trade => ({
  signature: `sig${n++}`, blockTime: at(0), source: "JUPITER", tokenMint: "TOK_A",
  quoteMint: SOL_MINT, quoteKind: "SOL", ...o,
});

describe("FIFO realized PnL", () => {
  it("computes a simple winning round trip", () => {
    const { metrics, positions } = computePortfolio([
      trade({ side: "buy", tokenAmount: 100, quoteAmount: 1, blockTime: at(0) }),
      trade({ side: "sell", tokenAmount: 100, quoteAmount: 3, blockTime: at(10) }),
    ]);
    expect(metrics.realized.SOL.pnl).toBeCloseTo(2);
    expect(metrics.realized.SOL.roiPct).toBeCloseTo(200);
    expect(metrics.avgHoldingHours).toBeCloseTo(10);
    expect(positions[0]).toMatchObject({ status: "closed" });
  });

  it("matches sells against the oldest lots first (FIFO) across partial sells", () => {
    const { metrics, positions } = computePortfolio([
      trade({ side: "buy", tokenAmount: 100, quoteAmount: 1, blockTime: at(0) }), // 0.01/unit
      trade({ side: "buy", tokenAmount: 100, quoteAmount: 4, blockTime: at(1) }), // 0.04/unit
      trade({ side: "sell", tokenAmount: 150, quoteAmount: 3, blockTime: at(2) }), // 0.02/unit
    ]);
    // cost = 100*0.01 + 50*0.04 = 3 ; proceeds = 3 => pnl 0
    expect(metrics.realized.SOL.costMatched).toBeCloseTo(3);
    expect(metrics.realized.SOL.pnl).toBeCloseTo(0);
    expect(positions[0]!.status).toBe("open");
    expect(positions[0]!.netQuantity).toBeCloseTo(50);
    expect(positions[0]!.openCostBasis.SOL).toBeCloseTo(2); // 50 * 0.04
  });

  it("does NOT invent PnL for sells with no matching buy; reports them as unmatched", () => {
    const { metrics, positions } = computePortfolio([trade({ side: "sell", tokenAmount: 100, quoteAmount: 5 })]);
    expect(metrics.realized.SOL.pnl).toBe(0);
    expect(metrics.realized.SOL.results).toBe(0);
    expect(metrics.coverage.unmatchedSells).toBe(1);
    expect(positions[0]!.balanceInferredFromOutsideHistory).toBe(true);
    expect(metrics.coverage.notes.join(" ")).toMatch(/no matching buy/);
  });

  it("partially matched sell realizes only the matched part", () => {
    const { metrics } = computePortfolio([
      trade({ side: "buy", tokenAmount: 50, quoteAmount: 1 }),
      trade({ side: "sell", tokenAmount: 100, quoteAmount: 4, blockTime: at(1) }),
    ]);
    expect(metrics.realized.SOL.costMatched).toBeCloseTo(1);
    expect(metrics.realized.SOL.proceedsMatched).toBeCloseTo(2); // 50 of 100 units at 0.04
    expect(metrics.coverage.unmatchedSells).toBe(1);
  });

  it("keeps SOL and USD accounting separate (never mixes currencies)", () => {
    const { metrics } = computePortfolio([
      trade({ side: "buy", tokenAmount: 10, quoteAmount: 1, quoteKind: "SOL" }),
      trade({ side: "sell", tokenAmount: 10, quoteAmount: 500, quoteKind: "USD", quoteMint: USDC_MINT, blockTime: at(1) }),
    ]);
    // the USD sell cannot be matched to a SOL-cost lot
    expect(metrics.realized.USD.results).toBe(0);
    expect(metrics.realized.SOL.results).toBe(0);
    expect(metrics.coverage.unmatchedSells).toBe(1);
  });

  it("excludes token-for-token (unpriced) trades from PnL but keeps balances", () => {
    const { metrics, positions } = computePortfolio([
      trade({ side: "buy", tokenAmount: 10, quoteAmount: 7, quoteKind: "OTHER", quoteMint: "OTHER_MINT" }),
    ]);
    expect(metrics.trades).toMatchObject({ total: 1, priced: 0, unpriced: 1 });
    expect(positions[0]!.netQuantity).toBe(10);
    expect(metrics.coverage.notes.join(" ")).toMatch(/token-for-token/);
  });

  it("ignores malformed rows instead of producing NaN", () => {
    const { metrics } = computePortfolio([
      trade({ side: "buy", tokenAmount: 0, quoteAmount: 1 }),
      trade({ side: "buy", tokenAmount: 5, quoteAmount: Number.NaN }),
    ]);
    expect(metrics.trades.total).toBe(0);
  });
});

describe("win rate, sample size and honesty", () => {
  const roundTrips = (count: number, winEvery = 2) => {
    const ts: Trade[] = [];
    for (let i = 0; i < count; i++) {
      ts.push(trade({ side: "buy", tokenMint: `T${i}`, tokenAmount: 10, quoteAmount: 1, blockTime: at(i * 3) }));
      ts.push(trade({ side: "sell", tokenMint: `T${i}`, tokenAmount: 10, quoteAmount: i % winEvery === 0 ? 2 : 0.5, blockTime: at(i * 3 + 1) }));
    }
    return ts;
  };

  it("withholds win rate below the minimum sample (a tiny sample is not reliable)", () => {
    const { metrics } = computePortfolio(roundTrips(3, 1)); // 3/3 wins
    expect(metrics.winRate.value).toBeNull();
    expect(metrics.winRate.reason).toMatch(/minimum 10/);
    expect(metrics.sample.sufficient).toBe(false);
  });

  it("reports win rate once the sample is sufficient", () => {
    const { metrics } = computePortfolio(roundTrips(10, 2)); // 5 wins of 10
    expect(metrics.winRate).toMatchObject({ wins: 5, results: 10, value: 0.5 });
    expect(metrics.sample.sufficient).toBe(true);
  });

  it("estimates realized drawdown from the cumulative realized SOL curve", () => {
    const { metrics } = computePortfolio([
      trade({ side: "buy", tokenMint: "A", tokenAmount: 1, quoteAmount: 1, blockTime: at(0) }),
      trade({ side: "sell", tokenMint: "A", tokenAmount: 1, quoteAmount: 4, blockTime: at(1) }), // +3 (peak 3)
      trade({ side: "buy", tokenMint: "B", tokenAmount: 1, quoteAmount: 2, blockTime: at(2) }),
      trade({ side: "sell", tokenMint: "B", tokenAmount: 1, quoteAmount: 0.5, blockTime: at(3) }), // -1.5 (cum 1.5)
    ]);
    expect(metrics.realizedDrawdownSol).toBeCloseTo(1.5);
  });

  it("measures concentration of open positions by SOL cost basis", () => {
    const { metrics } = computePortfolio([
      trade({ side: "buy", tokenMint: "A", tokenAmount: 1, quoteAmount: 3 }),
      trade({ side: "buy", tokenMint: "B", tokenAmount: 1, quoteAmount: 1 }),
    ]);
    expect(metrics.topPositionShare).toBeCloseTo(0.75);
  });

  it("is deterministic and independent of input order", () => {
    const ts = roundTrips(12);
    const a = computePortfolio(ts);
    const b = computePortfolio([...ts].reverse());
    expect(b).toEqual(a);
  });

  it("always states that unrealized PnL and fees are not modelled", () => {
    expect(computePortfolio([]).metrics.coverage.notes.join(" ")).toMatch(/Unrealized PnL is not computed/);
  });

  it("handles an empty history without NaN", () => {
    const { metrics } = computePortfolio([]);
    expect(metrics.trades.total).toBe(0);
    expect(metrics.avgHoldingHours).toBeNull();
    expect(metrics.realized.SOL.roiPct).toBeNull();
  });
});
