import { describe, expect, it } from "vitest";
import { EVM_STABLES, MemoryWalletRepository, computePortfolio, explorerTxUrl, groupEvmTransfers, normalizeEvmBatch, normalizeEvmTx, refreshWalletHistory, type EvmTransfer, type TradeHistoryProvider } from "../src";

const W = "0x" + "a".repeat(40);
const POOL = "0x" + "b".repeat(40);
const TOK = "0x" + "c".repeat(40);
const USDC = Object.keys(EVM_STABLES.base)[0]!;
const WETH = "0x4200000000000000000000000000000000000006";
let n = 0;
const tr = (hash: string, from: string, to: string, token: string | null, amount: number, block = 10): EvmTransfer => ({ id: `${n++}`, hash, block, at: new Date(1_790_000_000_000 + block * 1000).toISOString(), from, to, token, amount });
const run = (...transfers: EvmTransfer[]) => normalizeEvmTx({ chain: "base", hash: "0x1", transfers }, W);

describe("EVM swap reading", () => {
  it("reads a native-coin buy and a stablecoin sell", () => {
    expect(run(tr("h", W, POOL, null, 1), tr("h", POOL, W, TOK, 100))).toMatchObject({ trade: { side: "buy", tokenAmount: 100, quoteAmount: 1, quoteKind: "NATIVE" } });
    expect(run(tr("h", W, POOL, TOK, 100), tr("h", POOL, W, USDC, 50))).toMatchObject({ trade: { side: "sell", quoteAmount: 50, quoteKind: "USD" } });
  });
  it("treats wrapped native as the native coin and nets a refund", () => {
    expect(run(tr("h", W, POOL, null, 1), tr("h", POOL, W, null, 0.25), tr("h", POOL, W, TOK, 5))).toMatchObject({ trade: { quoteAmount: 0.75 } });
    expect(run(tr("h", W, POOL, WETH, 2), tr("h", POOL, W, TOK, 5))).toMatchObject({ trade: { quoteKind: "NATIVE", quoteAmount: 2 } });
    expect(run(tr("h", W, POOL, null, 1), tr("h", POOL, W, WETH, 1))).toMatchObject({ status: "ignored" });
  });
  it("never invents a trade", () => {
    expect(run(tr("h", POOL, W, TOK, 100))).toMatchObject({ status: "ignored", reason: "token moved with no payment seen" });
    expect(run(tr("h", W, POOL, null, 1), tr("h", POOL, W, TOK, 1), tr("h", POOL, W, "0x" + "d".repeat(40), 1))).toMatchObject({ status: "unparsed" });
    expect(run(tr("h", POOL, W, null, 1), tr("h", POOL, W, TOK, 100))).toMatchObject({ status: "unparsed" });
  });
  it("drops blocks that may be only half read, and duplicate transfers", () => {
    const a = tr("old", W, POOL, null, 1, 5), b = tr("new", W, POOL, null, 1, 9);
    expect(groupEvmTransfers("base", [a, b, b], 5)).toEqual([{ chain: "base", hash: "new", transfers: [b] }]);
  });
  it("keeps native profit apart from SOL", () => {
    const buy = normalizeEvmBatch([{ chain: "base", hash: "1", transfers: [tr("1", W, POOL, null, 1, 1), tr("1", POOL, W, TOK, 10, 1)] }, { chain: "base", hash: "2", transfers: [tr("2", W, POOL, TOK, 10, 2), tr("2", POOL, W, null, 3, 2)] }], W);
    const m = computePortfolio(buy.trades).metrics;
    expect(m.realized.NATIVE).toMatchObject({ pnl: 2, results: 1, wins: 1 });
    expect(m.realized.SOL.results).toBe(0);
    expect(m.winRate.results).toBe(1);
  });
  it("refreshes an EVM wallet only with a provider for its chain", async () => {
    const repo = new MemoryWalletRepository();
    const { walletId } = await repo.ingestDiscovery({ chain: "base", address: W, source: "s", reason: "r" });
    const provider: TradeHistoryProvider = {
      id: "alchemy", chains: ["base"], normalize: normalizeEvmBatch,
      fetchSwapHistory: async () => ({ transactions: [{ chain: "base", hash: "1", transfers: [tr("1", W, POOL, null, 1), tr("1", POOL, W, TOK, 10)] }], pagesFetched: 2, reachedEnd: true, rateLimited: false }),
    };
    expect((await refreshWalletHistory(repo, provider, (await repo.getWallet(walletId))!, { maxPages: 1 })).tradesInserted).toBe(1);
    await expect(refreshWalletHistory(repo, { ...provider, chains: ["ethereum"] }, (await repo.getWallet(walletId))!, { maxPages: 1 })).rejects.toThrow(/not supported/);
  });
  it("links transactions to the right explorer", () => {
    expect(explorerTxUrl("bnb", "0x9")).toBe("https://bscscan.com/tx/0x9");
    expect(explorerTxUrl("solana", "s")).toBe("https://solscan.io/tx/s");
  });
});
