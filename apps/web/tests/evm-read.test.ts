import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { pickPair } from "@/lib/dexscreener-market";
import { parseEvmMarket, type EvmMarket } from "@/lib/evm-market";
import { readBalances, readSupply } from "@/lib/evm-read";

const A = "0x" + "a".repeat(40);
const WRAP = "0x" + "e".repeat(40), GOOD = "0x" + "b".repeat(40), SPAM = "0x" + "c".repeat(40);
const none = { batch: async () => [], market: async () => new Map<string, EvmMarket>(), wrapped: WRAP };

describe("EVM reads", () => {
  it("finds BNB markets, which DexScreener calls bsc", () => {
    expect(pickPair([{ chainId: "bsc", baseToken: { address: A } }], "bnb", A)).not.toBeNull();
  });
  it("reads balances and keeps them when the token list is unavailable", async () => {
    const rpc = async (m: string) => {
      if (m === "eth_getBalance") return "0xde0b6b3a7640000";
      if (m === "eth_getTransactionCount") return "0x5";
      throw new Error("method not supported");
    };
    expect(await readBalances(rpc, A, none)).toEqual({ native: 1, nativeUsd: null, sent: 5, tokens: [], tokenCount: null, more: false });
  });
  it("names and values holdings, ignoring prices from thin markets", async () => {
    const rpc = async (m: string) => {
      if (m === "eth_getBalance") return "0xde0b6b3a7640000";
      if (m === "eth_getTransactionCount") return "0x1";
      return { tokenBalances: [{ contractAddress: SPAM, tokenBalance: "0x64" }, { contractAddress: GOOD, tokenBalance: "0xc8" }] };
    };
    const listing = (symbol: string, priceUsd: number, liquidityUsd: number): EvmMarket => ({ symbol, name: `${symbol} token`, priceUsd, liquidityUsd, logoUrl: null, source: "dexscreener" });
    const r = await readBalances(rpc, A, {
      wrapped: WRAP,
      market: async () => new Map([[WRAP, listing("WETH", 2000, 1e9)], [GOOD, listing("GOOD", 2, 50_000)], [SPAM, listing("SPAM", 1000, 3)]]),
      batch: async (calls) => calls.map(() => ({ decimals: 0 })),
    });
    expect(r?.nativeUsd).toBe(2000);
    expect(r?.tokens.map((t) => [t.symbol, t.amount, t.valueUsd])).toEqual([["GOOD", 200, 400], ["SPAM", 100, null]]);
  });
  it("takes identity only from a listing where the token is the base", () => {
    const into = new Map<string, EvmMarket>();
    parseEvmMarket([{ baseToken: { address: GOOD, symbol: "A" }, liquidity: { usd: 1 } }, { baseToken: { address: GOOD, symbol: "B" }, liquidity: { usd: 9 }, priceUsd: "3" }], new Set([GOOD]), into);
    expect(into.get(GOOD)).toMatchObject({ symbol: "B", priceUsd: 3 });
  });
  it("reads supply only from something that answers like a token", async () => {
    expect(await readSupply(async (_m, p) => ((p[0] as { data: string }).data === "0x18160ddd" ? "0xf4240" : "0x6"), A)).toEqual({ supply: 1, decimals: 6 });
    expect(await readSupply(async () => "0x", A)).toBeNull();
  });
});
