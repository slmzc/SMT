import { describe, expect, it } from "vitest";
import {
  BUILTIN_TOKENS, CHAINS, EVM_STABLES, SOL_MINT, VERIFIED_COINS, WRAPPED_NATIVE, isLookAlike, isMoneyAsset, isValidAddress, normalizeEvmTx,
  verifiedCoin, verifiedFor, verifiedOnChain,
} from "../src";

describe("verified coins", () => {
  it("has valid, unique addresses, each with a source", () => {
    for (const c of VERIFIED_COINS) {
      expect(isValidAddress(c.chain, c.address), `${c.chain} ${c.symbol}`).toBe(true);
      if (c.chain !== "solana") expect(c.address).toBe(c.address.toLowerCase());
      expect(c.source).toMatch(/^https:\/\//);
    }
    expect(new Set(VERIFIED_COINS.map((c) => `${c.chain}|${c.address}`)).size).toBe(VERIFIED_COINS.length);
    // Only the original chains have curated verified-coins lists
    const chains_with_verified = ["solana", "ethereum", "base", "bnb", "robinhood"] as const;
    for (const chain of chains_with_verified) expect(verifiedOnChain(chain).length, `${chain} has verified coins`).toBeGreaterThan(0);
  });

  it("covers every listed stablecoin and wrapped coin used for trade reading", () => {
    for (const [chain, stables] of Object.entries(EVM_STABLES)) {
      for (const [address, symbol] of Object.entries(stables)) expect(verifiedCoin(chain, address)?.symbol).toBe(symbol);
    }
    for (const [chain, address] of Object.entries(WRAPPED_NATIVE)) expect(verifiedCoin(chain, address)?.kind).toBe("wrapped");
  });

  it("matches by chain, ignoring letter case on EVM only", () => {
    expect(verifiedCoin("ethereum", "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48")?.symbol).toBe("USDC");
    expect(verifiedCoin("base", "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48")).toBeNull();
    expect(verifiedCoin("solana", "epjfwdd5aufqssqem2qn1xzybapc8g4weggkzwytdt1v")).toBeNull();
    expect(verifiedFor("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v")?.symbol).toBe("USDC");
    // Without a chain an EVM address is never marked.
    expect(verifiedFor("0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48")).toBeNull();
  });

  it("says when a coin is not the original issuer's own", () => {
    expect(verifiedCoin("bnb", "0x55d398326f99059ff775485246999027b3197955")?.kind).toBe("pegged");
    expect(verifiedCoin("base", "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca")?.kind).toBe("bridged");
  });

  it("treats verified coins as money, and copies of their names as look-alikes", () => {
    expect(isMoneyAsset("ethereum", "0x6c3ea9036406852006290770bedfcaba0e23a0e8")).toBe(true);
    expect(isMoneyAsset("solana", "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr")).toBe(true);
    expect(isLookAlike({ mint: "0x1111111111111111111111111111111111111111", symbol: "PYUSD" })).toBe(true);
    expect(isLookAlike({ mint: "0x60a3e35cc302bfa44cb288bc5a4f316fdb1adb42", symbol: "EURC" })).toBe(false);
    expect(isLookAlike({ mint: SOL_MINT, symbol: "SOL" })).toBe(false);
    expect(BUILTIN_TOKENS.get(SOL_MINT)?.symbol).toBe("SOL");
  });

  it("does not count a euro coin as a US dollar payment", () => {
    const me = "0x1111111111111111111111111111111111111111";
    const other = "0x2222222222222222222222222222222222222222";
    const at = "2026-01-01T00:00:00.000Z";
    const r = normalizeEvmTx({ chain: "base", hash: "0xaa", transfers: [
      { id: "1", hash: "0xaa", block: 1, at, from: me, to: other, token: "0x60a3e35cc302bfa44cb288bc5a4f316fdb1adb42", amount: 100 },
      { id: "2", hash: "0xaa", block: 1, at, from: other, to: me, token: "0x3333333333333333333333333333333333333333", amount: 5 },
    ] }, me);
    expect(r.status).not.toBe("parsed");
  });
});

describe("verified coins are payment, not investments", () => {
  it("keeps them out of the buy radar", async () => {
    const { buildBuyRadar, verifiedOnChain } = await import("../src");
    const now = new Date("2026-06-01T00:00:00Z");
    const other = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
    const events = [...verifiedOnChain("solana").map((c) => c.address), other].flatMap((tokenMint, i) => ["a", "b", "c"].map((walletId) => ({
      walletId, walletAddress: walletId, signature: `${i}${walletId}`, side: "buy" as const, tokenMint, tokenAmount: 1, quoteKind: "NATIVE" as const, quoteMint: "So11111111111111111111111111111111111111112", quoteAmount: 1, blockTime: "2026-05-31T23:00:00Z",
    })));
    const radar = buildBuyRadar(events as never, { now, windowMinutes: 24 * 60 });
    expect(radar.map((t) => t.mint)).toEqual([other]);
  });
});
