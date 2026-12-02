import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { CompositeMetadataProvider, SolanaOnChainMetadataProvider, pickPair } from "../src/lib/dexscreener-market";

const MINT = "2j5SaS7xDqPQxZvX5q7mQm3z4yYk2yB9u8dYHrthnW2ZM";

describe("pickPair", () => {
  it("prefers the deepest-liquidity pair on the right chain where the token is the base token", () => {
    const pair = pickPair([
      { chainId: "ethereum", baseToken: { address: MINT, symbol: "ETHX" }, liquidity: { usd: 9_000_000 } },
      { chainId: "solana", baseToken: { address: "OTHER", symbol: "NO" }, quoteToken: { address: MINT }, liquidity: { usd: 5_000_000 } },
      { chainId: "solana", baseToken: { address: MINT, symbol: "LOW" }, liquidity: { usd: 10 } },
      { chainId: "solana", baseToken: { address: MINT, symbol: "TOP" }, liquidity: { usd: 500 } },
    ], "solana", MINT);
    expect(pair?.baseToken?.symbol).toBe("TOP");
  });
  it("returns null when no pair exists on the chain", () => {
    expect(pickPair([{ chainId: "base", baseToken: { address: MINT } }], "solana", MINT)).toBeNull();
  });
});

describe("SolanaOnChainMetadataProvider", () => {
  const rpc = (result: unknown) => vi.fn(async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: "smr", result }), { status: 200 })) as unknown as typeof fetch;
  it("reads decimals from the parsed mint account", async () => {
    const p = new SolanaOnChainMetadataProvider(undefined, rpc({ value: { data: { parsed: { type: "mint", info: { decimals: 6 } } } } }));
    expect((await p.fetchTokenMetadata("solana", MINT))?.decimals).toBe(6);
  });
  it("returns null for non-mint accounts and non-solana chains", async () => {
    const p = new SolanaOnChainMetadataProvider(undefined, rpc({ value: { data: { parsed: { type: "account" } } } }));
    expect(await p.fetchTokenMetadata("solana", MINT)).toBeNull();
    expect(await p.fetchTokenMetadata("base", "0xabc")).toBeNull();
  });
  it("does not leak the API key in errors", async () => {
    const f = vi.fn(async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
    const err = await new SolanaOnChainMetadataProvider("SECRETKEY", f).fetchTokenMetadata("solana", MINT).catch((e) => e);
    expect(String(err.message)).not.toContain("SECRETKEY");
  });
});

describe("CompositeMetadataProvider", () => {
  const mk = (id: string, v: object | null | Error) => ({ id, fetchTokenMetadata: async () => { if (v instanceof Error) throw v; return v ? { chain: "solana", address: MINT, source: id, fetchedAt: "t", ...v } : null; } });
  it("merges fields: name/symbol from one provider, decimals from another", async () => {
    const m = await new CompositeMetadataProvider([mk("dex", { name: "N", symbol: "S" }), mk("rpc", { decimals: 9 })]).fetchTokenMetadata("solana", MINT);
    expect(m).toMatchObject({ name: "N", symbol: "S", decimals: 9 });
  });
  it("survives one failing provider", async () => {
    const m = await new CompositeMetadataProvider([mk("dex", new Error("down")), mk("rpc", { decimals: 6 })]).fetchTokenMetadata("solana", MINT);
    expect(m?.decimals).toBe(6);
  });
  it("throws only when every provider fails", async () => {
    await expect(new CompositeMetadataProvider([mk("a", new Error("x")), mk("b", new Error("y"))]).fetchTokenMetadata("solana", MINT)).rejects.toThrow();
  });
});

describe("DexScreener 24h buy/sell counts (sellability proxy input)", () => {
  it("copies txns.h24 buys/sells into the market snapshot and leaves them undefined when absent", async () => {
    const { DexScreenerMarketProvider } = await import("../src/lib/dexscreener-market");
    const mk = (txns: unknown) => async () => new Response(JSON.stringify({ pairs: [{ chainId: "solana", pairAddress: "P", baseToken: { address: "MINT" }, liquidity: { usd: 10000 }, txns }] }), { status: 200 });
    const orig = globalThis.fetch;
    try {
      globalThis.fetch = mk({ h24: { buys: 120, sells: 45 } }) as unknown as typeof fetch;
      expect(await new DexScreenerMarketProvider().fetchMarketLiquidity("solana", "MINT")).toMatchObject({ buys24h: 120, sells24h: 45 });
      globalThis.fetch = mk(undefined) as unknown as typeof fetch;
      const none = await new DexScreenerMarketProvider().fetchMarketLiquidity("solana", "MINT");
      expect(none?.buys24h).toBeUndefined();
    } finally {
      globalThis.fetch = orig;
    }
  });
});
