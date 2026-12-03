import { describe, expect, it } from "vitest";
import { clusterCoins, isMoneyAsset } from "../src/cluster-coins";
import { SOL_MINT, USDC_MINT } from "../src/analytics";
import { WRAPPED_NATIVE } from "../src/evm";

describe("coins of a cluster", () => {
  it("counts each member once per tie and once overall, most shared first", () => {
    const coins = clusterCoins("solana", ["a", "b", "c"], [
      { mint: "M1", address: "a", tie: "early" }, { mint: "M1", address: "a", tie: "early" }, { mint: "M1", address: "a", tie: "won" },
      { mint: "M2", address: "a", tie: "traded" }, { mint: "M2", address: "b", tie: "traded" }, { mint: "M2", address: "c", tie: "moved" },
      { mint: "M3", address: "outsider", tie: "won" },
    ]);
    expect(coins.map((c) => c.mint)).toEqual(["M2", "M1"]);
    expect(coins[0]).toMatchObject({ wallets: ["a", "b", "c"], count: { traded: 2, moved: 1, won: 0 } });
    expect(coins[1]).toMatchObject({ wallets: ["a"], count: { early: 1, won: 1 } });
  });
  it("leaves out the chain coin, wrapped coin and stablecoins", () => {
    for (const mint of [SOL_MINT, USDC_MINT, "native", ""]) expect(isMoneyAsset("solana", mint)).toBe(true);
    expect(isMoneyAsset("base", WRAPPED_NATIVE.base)).toBe(true);
    expect(isMoneyAsset("base", "0x" + "5".repeat(40))).toBe(false);
  });
});
