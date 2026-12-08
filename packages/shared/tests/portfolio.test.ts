import { describe, expect, it } from "vitest";
import { PORTFOLIO_NETWORKS, networkChunks, parsePortfolio, portfolioTotal } from "../src/portfolio";

const row = (o: Record<string, unknown>) => ({ network: "eth-mainnet", tokenAddress: null, tokenBalance: "0xde0b6b3a7640000", tokenMetadata: {}, tokenPrices: [{ currency: "usd", value: "2000" }], ...o });

describe("parsePortfolio", () => {
  it("values the native coin and an ERC-20 per chain", () => {
    const out = parsePortfolio({ data: { tokens: [
      row({}),
      row({ network: "base-mainnet", tokenAddress: "0x833589FCD6EDB6E08F4C7C32D4F71B54BDA02913", tokenBalance: "0x989680", tokenMetadata: { symbol: "USDC", decimals: 6 }, tokenPrices: [{ currency: "usd", value: "1" }] }),
    ] } });
    expect(out.map((c) => c.chain).sort()).toEqual(["base", "ethereum"]);
    expect(out.find((c) => c.chain === "ethereum")!.tokens[0]).toMatchObject({ address: null, amount: 1, valueUsd: 2000 });
    expect(out.find((c) => c.chain === "base")!.tokens[0]).toMatchObject({ address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", symbol: "USDC", amount: 10, valueUsd: 10 });
    expect(portfolioTotal(out)).toBe(2010);
  });
  it("lists an unpriced token but never counts it", () => {
    const out = parsePortfolio({ data: { tokens: [row({ tokenAddress: "0x" + "a".repeat(40), tokenMetadata: { decimals: 18, symbol: "SCAM" }, tokenPrices: [] })] } });
    expect(out[0]!.tokens[0]).toMatchObject({ symbol: "SCAM", priceUsd: null, valueUsd: null });
    expect(out[0]!.totalUsd).toBe(0);
  });
  it("skips zero balances, unknown networks, and tokens with no decimals", () => {
    const out = parsePortfolio({ data: { tokens: [
      row({ tokenBalance: "0x0" }), row({ network: "mystery-mainnet" }),
      row({ tokenAddress: "0x" + "b".repeat(40), tokenMetadata: {} }), row({ tokenBalance: "nonsense" }),
    ] } });
    expect(out).toEqual([]);
  });
  it("sorts by value and survives a malformed body", () => {
    const out = parsePortfolio({ data: { tokens: [
      row({ tokenAddress: "0x" + "c".repeat(40), tokenMetadata: { decimals: 0 }, tokenBalance: "0x5", tokenPrices: [{ currency: "usd", value: "1" }] }), row({}),
    ] } });
    expect(out[0]!.tokens.map((t) => t.valueUsd)).toEqual([2000, 5]);
    expect(parsePortfolio(null)).toEqual([]);
    expect(parsePortfolio({ data: { tokens: "x" } })).toEqual([]);
  });
});
describe("networkChunks", () => {
  it("covers every network once in small groups", () => {
    const chunks = networkChunks(5);
    expect(chunks.every((c) => c.length <= 5)).toBe(true);
    expect(chunks.flat().sort()).toEqual(Object.values(PORTFOLIO_NETWORKS).sort());
  });
});
