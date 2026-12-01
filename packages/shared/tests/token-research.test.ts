import { describe, expect, it } from "vitest";
import { MemoryTokenRepository } from "../src/memory-token-repository";
import { MemoryTokenResearchRepository } from "../src/memory-token-research";
import { refreshTokenResearch } from "../src/token-research";
import type { MarketLiquiditySnapshot, TokenMetadata } from "../src/providers";

const MINT = "So11111111111111111111111111111111111111112";

describe("SMR-M3 token research", () => {
  it("records metadata and market snapshots", async () => {
    const tokens = new MemoryTokenRepository();
    const research = new MemoryTokenResearchRepository();
    const { token } = await tokens.intakeToken({ chain: "solana", address: MINT });
    const meta: TokenMetadata = { chain: "solana", address: MINT, symbol: "TEST", name: "Test", decimals: 9, source: "fake", fetchedAt: new Date().toISOString() };
    const market: MarketLiquiditySnapshot = { chain: "solana", address: MINT, priceUsd: 1.23, liquidityUsd: 45000, source: "fake", fetchedAt: new Date().toISOString() };
    const res = await refreshTokenResearch({
      tokens, research,
      metadataProvider: { id: "fake", fetchTokenMetadata: async () => meta },
      marketProvider: { id: "fake", fetchMarketLiquidity: async () => market },
    }, token.id);
    expect(res.metadataRecorded).toBe(true);
    expect(res.marketRecorded).toBe(true);
    expect((await research.listMetadataSnapshots(token.id)).length).toBe(1);
    expect((await research.listMarketSnapshots(token.id))[0]!.liquidityUsd).toBe(45000);
  });
  it("records provider errors without throwing", async () => {
    const tokens = new MemoryTokenRepository();
    const research = new MemoryTokenResearchRepository();
    const { token } = await tokens.intakeToken({ chain: "solana", address: MINT });
    const res = await refreshTokenResearch({
      tokens, research,
      metadataProvider: { id: "bad", fetchTokenMetadata: async () => { throw new Error("boom"); } },
      marketProvider: null,
    }, token.id);
    expect(res.metadataRecorded).toBe(false);
    expect(res.errors[0]).toContain("metadata:bad:boom");
  });
  it("copies resolved name/symbol/decimals onto the token record, fill-only", async () => {
    const tokens = new MemoryTokenRepository();
    const research = new MemoryTokenResearchRepository();
    const { token } = await tokens.intakeToken({ chain: "solana", address: MINT, symbol: "MINE" });
    const res = await refreshTokenResearch({
      tokens, research,
      metadataProvider: { id: "fake", fetchTokenMetadata: async () => ({ chain: "solana", address: MINT, name: "Real Name", symbol: "REAL", decimals: 6, source: "fake", fetchedAt: new Date().toISOString() }) },
      marketProvider: null,
    }, token.id);
    expect(res.identityApplied).toBe(true);
    const after = await tokens.getToken(token.id);
    expect(after?.name).toBe("Real Name");
    expect(after?.decimals).toBe(6);
    expect(after?.symbol).toBe("MINE"); // user-entered value is never overwritten
  });
  it("reports a missing provider instead of silently doing nothing", async () => {
    const tokens = new MemoryTokenRepository();
    const { token } = await tokens.intakeToken({ chain: "solana", address: MINT });
    const res = await refreshTokenResearch({ tokens, research: new MemoryTokenResearchRepository(), metadataProvider: null, marketProvider: null }, token.id);
    expect(res.errors[0]).toMatch(/no-provider/);
  });
});
