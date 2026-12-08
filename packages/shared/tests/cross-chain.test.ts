import { describe, expect, it } from "vitest";
import { buildCrossChain, CHAINS, coinFamily, liquidityLevel, swapImpactPct, verifiedCounterparts, HISTORY_MAX, type MarketPair } from "../src";

const A = "0x" + "a".repeat(40);
const B = "0x" + "b".repeat(40);
const pair = (o: Partial<MarketPair> & Pick<MarketPair, "chain" | "address">): MarketPair => ({ symbol: "ZED", name: "Zed Coin", priceUsd: 1, liquidityUsd: 50_000, volume24hUsd: 1000, ...o });
const base = { chain: "base" as const, address: A, symbol: "ZED", name: "Zed Coin" };

describe("liquidity and impact", () => {
  it("levels", () => {
    expect([null, 0, 500, 5_000, 50_000, 500_000].map(liquidityLevel)).toEqual(["unknown", "none", "very-thin", "thin", "moderate", "deep"]);
  });
  it("a swap through a constant-product pool", () => {
    expect(swapImpactPct(100_000)).toBe(1.96);
    expect(swapImpactPct(0)).toBeNull();
    expect(swapImpactPct(null)).toBeNull();
  });
});

describe("cross-network picture", () => {
  it("matches by address, name+symbol, symbol only, and compares only the stronger ones", () => {
    const d = buildCrossChain({
      base, source: "dexscreener", now: new Date("2026-12-04T00:00:00Z"),
      pairs: [
        pair({ chain: "base", address: A, priceUsd: 1, liquidityUsd: 200_000 }),
        pair({ chain: "base", address: A, priceUsd: 1.01, liquidityUsd: 1_000 }),
        pair({ chain: "ethereum", address: A.toUpperCase().replace("0X", "0x"), priceUsd: 1.05, liquidityUsd: 80_000 }),
        pair({ chain: "bnb", address: B, priceUsd: 0.98, liquidityUsd: 30_000 }),
        pair({ chain: "solana", address: "SoLmint1111111111111111111111111111111111111", name: "Other", priceUsd: 7, liquidityUsd: 90_000 }),
        pair({ chain: "robinhood", address: "0x" + "c".repeat(40), symbol: "OTHER", name: "Nope" }),
      ],
    });
    const by = Object.fromEntries(d.rows.map((r) => [r.chain, r]));
    expect(by.base).toMatchObject({ basis: "this", pairs: 2, liquidityUsd: 201_000, priceUsd: 1, level: "deep", bestPair: null });
    expect(by.ethereum!.basis).toBe("same-address");
    expect(by.bnb!.basis).toBe("name-symbol");
    expect(by.solana!.basis).toBe("symbol-only");
    expect(by.robinhood).toBeUndefined();
    expect(by.solana!.compared).toBe(false);
    expect(d.spread).toMatchObject({ lowChain: "bnb", highChain: "ethereum", pct: 7.14, suspicious: false, referenceChain: "base" });
    expect(by.ethereum!.diffPct).toBe(5);
    expect(d.missing).toContain("robinhood");
    expect(d.missing).not.toContain("base");
    expect(d.missing).not.toContain("ethereum");
    expect(d.missing).not.toContain("bnb");
    expect(d.history).toHaveLength(1);
  });

  it("leaves thin pools out of the comparison and flags very large gaps", () => {
    const d = buildCrossChain({ base, source: "dexscreener", pairs: [
      pair({ chain: "base", address: A, priceUsd: 1, liquidityUsd: 100_000 }),
      pair({ chain: "ethereum", address: A, priceUsd: 2, liquidityUsd: 100_000 }),
      pair({ chain: "bnb", address: B, priceUsd: 50, liquidityUsd: 300 }),
    ] });
    expect(d.rows.find((r) => r.chain === "bnb")).toMatchObject({ compared: false, level: "very-thin" });
    expect(d.spread).toMatchObject({ pct: 100, suspicious: true });
  });

  it("has no spread with a single usable row and still lists this token", () => {
    const d = buildCrossChain({ base, source: "demo", pairs: [] });
    expect(d.rows).toHaveLength(1);
    expect(d.rows[0]).toMatchObject({ basis: "this", level: "unknown", pairs: 0 });
    expect(d.spread).toBeNull();
    expect(d.missing.length).toBe(CHAINS.length);
  });

  it("keeps earlier readings, capped", () => {
    let d = buildCrossChain({ base, source: "demo", pairs: [] });
    for (let i = 0; i < HISTORY_MAX + 5; i++) d = buildCrossChain({ base, source: "demo", pairs: [], previous: d });
    expect(d.history).toHaveLength(HISTORY_MAX);
  });
});

describe("verified coins across networks", () => {
  const usdcEth = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
  const usdcBase = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";

  it("lists the verified contracts of the same coin, USDbC as USDC", () => {
    const cps = verifiedCounterparts("ethereum", usdcEth);
    expect(cps.map((c) => c.chain).sort()).toEqual(["base", "base", "bnb", "solana"]);
    expect(coinFamily("USDbC")).toBe("USDC");
    expect(verifiedCounterparts("ethereum", "0x" + "9".repeat(40))).toEqual([]);
  });

  it("marks verified matches and flags same-symbol contracts that are not on the list", () => {
    const d = buildCrossChain({
      base: { chain: "ethereum", address: usdcEth, symbol: "USDC", name: "USD Coin" }, source: "dexscreener",
      pairs: [
        pair({ chain: "ethereum", address: usdcEth, symbol: "USDC", name: "USD Coin", priceUsd: 1, liquidityUsd: 9e8 }),
        pair({ chain: "base", address: usdcBase, symbol: "USDC", name: "USD Coin", priceUsd: 1.0004, liquidityUsd: 5e8 }),
        pair({ chain: "base", address: B, symbol: "USDC", name: "USD Coin", priceUsd: 0.2, liquidityUsd: 9e4 }),
      ],
    });
    expect(d.verified).toBe(true);
    expect(d.rows.find((r) => r.address === usdcBase)!.basis).toBe("verified");
    expect(d.rows.find((r) => r.address === B)).toMatchObject({ basis: "lookalike", compared: false });
    expect(d.spread).toMatchObject({ pct: 0.04, suspicious: false });
  });
});
