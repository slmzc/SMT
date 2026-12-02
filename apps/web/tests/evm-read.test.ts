import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { pickPair } from "@/lib/dexscreener-market";
import { readBalances, readSupply } from "@/lib/evm-read";

const A = "0x" + "a".repeat(40);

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
    expect(await readBalances(rpc, A)).toEqual({ native: 1, sent: 5, tokens: [], tokenCount: null });
  });
  it("reads supply only from something that answers like a token", async () => {
    expect(await readSupply(async (_m, p) => ((p[0] as { data: string }).data === "0x18160ddd" ? "0xf4240" : "0x6"), A)).toEqual({ supply: 1, decimals: 6 });
    expect(await readSupply(async () => "0x", A)).toBeNull();
  });
});
