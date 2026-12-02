import { describe, expect, it } from "vitest";
import { activeHours, buyerClues, habitClues, measuredScore, finalizeEdge, moneyLinks, SOL_MINT, syntheticAddress } from "../src";

const A = syntheticAddress("ei-a"), B = syntheticAddress("ei-b");
const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
const edge = (type: "transfer" | "funding", sol: number) =>
  finalizeEdge({ chain: "solana", from: A, to: B, type }, [{ signature: `${type}${sol}`, blockTime: at(1), asset: SOL_MINT, amount: sol, direction: "forward", note: "" }], { viaInfrastructure: false });

describe("entity intelligence", () => {
  it("does not add a funding row and a transfer row of the same money", () => {
    expect(moneyLinks(A, [edge("funding", 2), edge("transfer", 3)])).toMatchObject([{ from: A, to: B, sol: 3 }]);
    expect(moneyLinks(syntheticAddress("other"), [edge("funding", 2)])).toEqual([]);
  });
  it("needs three wallets in one second, and two for a shared funder", () => {
    const buy = (address: string, s: number, sol: number) => ({ address, at: at(s), sol });
    expect(buyerClues([buy("a", 5, 1), buy("b", 5, 3)])).toEqual([]);
    const clues = buyerClues([buy("a", 5, 1), buy("b", 5, 1.01), buy("c", 5, 0.99), buy("d", 500, 1)], new Map([["a", "f"], ["d", "f"]]));
    expect(clues.map((c) => [c.kind, c.wallets.length])).toEqual([["same-second", 3], ["same-size", 3], ["same-funder", 2]]);
  });
  it("separates a result from chance only with enough signals", () => {
    expect(measuredScore(9, 9, 0.4).verdict).toBe("too-few");
    expect(measuredScore(11, 12, 0.4).verdict).toBe("above");
    expect(measuredScore(6, 12, 0.4).verdict).toBe("no-difference");
    expect(measuredScore(0, 12, 0.4).verdict).toBe("below");
    expect(measuredScore(10, 10, 0.5).chancePct).toBeCloseTo(100 / 1024, 5);
    expect(measuredScore(12, 12, 1).verdict).toBe("too-few");
  });
  it("links shared hours only with enough, concentrated trades", () => {
    const at2 = (n: number, hour: number) => Array.from({ length: n }, (_, i) => ({ blockTime: new Date(Date.UTC(2026, 0, i + 1, hour)).toISOString() }));
    const spread = Array.from({ length: 48 }, (_, i) => ({ blockTime: new Date(Date.UTC(2026, 0, 1, i)).toISOString() }));
    expect(habitClues([{ address: "a", trades: at2(25, 3) }, { address: "b", trades: at2(25, 3) }, { address: "c", trades: at2(25, 15) }])).toMatchObject([{ wallets: ["a", "b"] }]);
    expect(habitClues([{ address: "a", trades: at2(19, 3) }, { address: "b", trades: at2(25, 3) }])).toEqual([]);
    expect(habitClues([{ address: "a", trades: spread }, { address: "b", trades: spread }])).toEqual([]);
  });
  it("counts hours in Sri Lanka time", () => {
    expect(activeHours([{ blockTime: "2026-01-01T20:00:00Z" }])[1]).toBe(1);
  });
});
