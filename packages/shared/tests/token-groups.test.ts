import { describe, it, expect } from "vitest";
import { findGroupCandidates } from "../src/token-groups";

describe("findGroupCandidates", () => {
  const tokens = [
    { id: "t1", chain: "solana" as const, address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC", name: "USD Coin", groupId: null },
    { id: "t2", chain: "ethereum" as const, address: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", symbol: "USDC", name: "USD Coin", groupId: null },
    { id: "t3", chain: "base" as const, address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", symbol: "USDC", name: "USD Coin", groupId: null },
    { id: "t4", chain: "ethereum" as const, address: "0xdead000000000000000000000000000000000001", symbol: "MEME", name: "MemeToken", groupId: null },
    { id: "t5", chain: "base" as const, address: "0xdead000000000000000000000000000000000001", symbol: "MEME", name: "MemeToken", groupId: null },
  ];

  it("finds verified-coin family matches for USDC", () => {
    // Adding USDC on BNB — should match the verified USDC entries on other chains
    const candidates = findGroupCandidates(
      "bnb", "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d", "USDC", "USD Coin",
      tokens,
    );
    // Should find at least the verified USDC matches
    const verifiedMatches = candidates.filter((c) => c.basis === "verified");
    expect(verifiedMatches.length).toBeGreaterThanOrEqual(1);
  });

  it("finds same-address matches on EVM chains", () => {
    // Adding MEME on ethereum — same address exists on base
    const candidates = findGroupCandidates(
      "ethereum", "0xdead000000000000000000000000000000000001", "MEME", "MemeToken",
      tokens.filter((t) => t.id !== "t4"), // exclude the token itself on ethereum
    );
    const sameAddr = candidates.filter((c) => c.basis === "same-address");
    expect(sameAddr).toHaveLength(1);
    expect(sameAddr[0]!.chain).toBe("base");
  });

  it("finds name-symbol matches", () => {
    const otherTokens = [
      { id: "x1", chain: "base" as const, address: "0xabc1", symbol: "PEPE", name: "Pepe Token", groupId: null },
    ];
    const candidates = findGroupCandidates(
      "ethereum", "0xdef1", "PEPE", "Pepe Token",
      otherTokens,
    );
    const nameMatches = candidates.filter((c) => c.basis === "name-symbol");
    expect(nameMatches).toHaveLength(1);
    expect(nameMatches[0]!.tokenId).toBe("x1");
  });

  it("does not match tokens on the same chain", () => {
    const candidates = findGroupCandidates(
      "ethereum", "0xnew", "USDC", "USD Coin",
      [{ id: "s1", chain: "ethereum" as const, address: "0xold", symbol: "USDC", name: "USD Coin", groupId: null }],
    );
    expect(candidates).toHaveLength(0);
  });

  it("deduplicates candidates across match types", () => {
    // A token that matches both by verified family and name-symbol should only appear once
    const candidates = findGroupCandidates(
      "bnb", "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d", "USDC", "USD Coin",
      tokens,
    );
    const ids = candidates.map((c) => c.tokenId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
