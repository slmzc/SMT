import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const A = "0x" + "a".repeat(40);
const B = "0x" + "B".repeat(40);
const pool = (chainId: string, base: string, price: string, liq: number, sym = "ZED", name = "Zed Coin") => ({ chainId, dexId: "dex", pairAddress: `${chainId}-p`, baseToken: { address: base, symbol: sym, name }, quoteToken: { address: "0xq", symbol: "WETH", name: "Wrapped Ether" }, priceUsd: price, liquidity: { usd: liq }, volume: { h24: 10 } });

afterEach(() => vi.unstubAllGlobals());

describe("market pairs", () => {
  it("prices the base token only and lower-cases EVM addresses", async () => {
    const { toMarketPairs } = await import("@/lib/cross-chain");
    const out = toMarketPairs([pool("bsc", B, "2", 5), pool("unknownchain", A, "1", 1), { chainId: "base" }]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ chain: "bnb", address: B.toLowerCase(), priceUsd: 2, liquidityUsd: 5, symbol: "ZED" });
  });
});

describe("loading", () => {
  it("shows invented markets in demo mode, only when asked", async () => {
    const { loadCrossChain } = await import("@/lib/cross-chain");
    expect(await loadCrossChain("base", A, { read: false })).toBeNull();
    const r = await loadCrossChain("base", A, { read: true });
    expect(r!.data.source).toBe("demo");
    expect(r!.saved).toBe(false);
    expect(r!.data.rows.map((x) => x.basis).sort()).toEqual(["name-symbol", "name-symbol", "symbol-only", "this"]);
    expect(r!.data.spread).not.toBeNull();
  });
});
