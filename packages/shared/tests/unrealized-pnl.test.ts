import { describe, expect, it } from "vitest";
import { computeUnrealizedPnl } from "../src/unrealized-pnl";
import type { Position } from "../src/analytics";

const base: Position = {
  tokenMint: "MINT", status: "open", netQuantity: 100, buys: 1, sells: 0, unpricedTrades: 0,
  firstTradeAt: "2026-01-01T00:00:00Z", lastTradeAt: "2026-01-01T00:00:00Z",
  openCostBasis: { SOL: 0, USD: 100, NATIVE: 0 }, realized: { SOL: { pnl: 0, cost: 0, proceeds: 0 }, USD: { pnl: 0, cost: 0, proceeds: 0 }, NATIVE: { pnl: 0, cost: 0, proceeds: 0 } },
  unmatchedSellQuantity: 0, balanceInferredFromOutsideHistory: false,
};

describe("SMR-M6 unrealized PnL", () => {
  it("prices USD cost basis and computes unrealized PnL", () => {
    const res = computeUnrealizedPnl([base], { tokenUsd: { MINT: 1.5 } });
    expect(res.pricedPositions).toBe(1);
    expect(res.totalCostBasisUsd).toBe(100);
    expect(res.totalUnrealizedPnlUsd).toBe(50);
  });
  it("converts SOL cost basis with the supplied SOL price", () => {
    const pos = { ...base, openCostBasis: { SOL: 2, USD: 0, NATIVE: 0 } };
    const res = computeUnrealizedPnl([pos], { tokenUsd: { MINT: 0.05 }, solUsd: 100 });
    expect(res.totalCostBasisUsd).toBe(200);
    expect(res.totalUnrealizedPnlUsd).toBe(-195);
  });
  it("does not report a profit on cost paid in ETH or BNB", () => {
    const res = computeUnrealizedPnl([{ ...base, openCostBasis: { SOL: 0, USD: 0, NATIVE: 1 } }], { tokenUsd: { MINT: 5 } });
    expect(res).toMatchObject({ pricedPositions: 0, unpricedPositions: 1, totalUnrealizedPnlUsd: null });
  });
  it("never treats a missing price as zero", () => {
    const res = computeUnrealizedPnl([base], {});
    expect(res.unpricedPositions).toBe(1);
    expect(res.totalUnrealizedPnlUsd).toBeNull();
  });
});
