import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const on = { dexscreener: true, geckoterminal: true, alchemy: true, goplus: true };
vi.mock("../src/lib/market-switches", () => ({ getMarketSwitches: async () => on }));
vi.mock("../src/lib/repository", () => ({ getConfig: () => ({ mode: "live", marketProvider: "auto" }) }));
const alchemy = vi.fn(async (_chain: string, list: string[]) => new Map(list.map((a) => [a, 7])));
vi.mock("../src/lib/alchemy-prices", () => ({ alchemyPrices: alchemy }));

const A = "0x" + "1".repeat(40), B = "0x" + "2".repeat(40), C = "0x" + "3".repeat(40);
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("market fallbacks", () => {
  it("asks the next service only for what is missing and records where each price came from", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      urls.push(u);
      if (u.includes("dexscreener")) return json([{ baseToken: { address: A, symbol: "AAA" }, priceUsd: "1", liquidity: { usd: 5000 }, info: { imageUrl: "https://dd.dexscreener.com/a.png" } }]);
      return json({ data: [{ attributes: { address: B, symbol: "BBB", price_usd: "2", total_reserve_in_usd: "9000" } }] });
    }));
    const { getEvmMarket } = await import("../src/lib/evm-market");
    const out = await getEvmMarket("base", [A, B, C]);
    expect(out.get(A)).toMatchObject({ priceUsd: 1, source: "dexscreener" });
    expect(out.get(B)).toMatchObject({ priceUsd: 2, source: "geckoterminal" });
    expect(out.get(C)).toMatchObject({ priceUsd: 7, liquidityUsd: null, source: "alchemy" });
    expect(urls.find((u) => u.includes("geckoterminal"))).not.toContain(A);
    expect(alchemy).toHaveBeenCalledWith("base", [C]);
    const { countedUsd } = await import("../src/lib/evm-read");
    expect(countedUsd({ native: 0, nativeUsd: null, sent: 0, tokenCount: 2, more: false, tokens: [
      { address: A, symbol: null, name: null, amount: 1, priceUsd: 1, valueUsd: 10, logoUrl: null, priceSource: "dexscreener" },
      { address: C, symbol: null, name: null, amount: 1, priceUsd: 7, valueUsd: 700, logoUrl: null, priceSource: "alchemy" },
    ] })).toBe(10);
  });
  it("uses GeckoTerminal for a pair when DexScreener fails, and respects a switched-off service", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      urls.push(u);
      if (u.includes("dexscreener")) return new Response("", { status: 500 });
      return json({ data: { attributes: { symbol: "G", price_usd: "3" } }, included: [{ type: "pool", attributes: { address: C, reserve_in_usd: "10" } }] });
    }));
    const { FallbackMarketProvider } = await import("../src/lib/market-fallback");
    const provider = new FallbackMarketProvider();
    expect(await provider.fetchMarketLiquidity("base", A)).toMatchObject({ priceUsd: 3, pairAddress: C, source: "geckoterminal" });
    on.geckoterminal = false;
    urls.length = 0;
    await expect(provider.fetchPair("base", A)).rejects.toThrow(/DexScreener/);
    expect(urls.every((u) => u.includes("dexscreener"))).toBe(true);
    on.geckoterminal = true;
  });
});
