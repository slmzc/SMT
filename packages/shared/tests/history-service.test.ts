import { describe, expect, it } from "vitest";
import { MemoryWalletRepository, RefreshRefusedError, refreshWalletHistory, type TradeHistoryProvider } from "../src";

const W = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const TOK = "TokenMint1111111111111111111111111111111111";
const leg = (mint: string, raw: string, d: number) => ({ userAccount: W, tokenAccount: "t", mint, rawTokenAmount: { tokenAmount: raw, decimals: d } });
const buy = (sig: string, ts: number) => ({ signature: sig, timestamp: ts, type: "SWAP", source: "JUPITER", events: { swap: { nativeInput: { account: W, amount: "1000000000" }, tokenOutputs: [leg(TOK, "100", 0)] } } });
const sell = (sig: string, ts: number) => ({ signature: sig, timestamp: ts, type: "SWAP", source: "JUPITER", events: { swap: { tokenInputs: [leg(TOK, "100", 0)], nativeOutput: { account: W, amount: "3000000000" } } } });

const fake = (txs: unknown[], extra: Partial<{ reachedEnd: boolean; rateLimited: boolean }> = {}): TradeHistoryProvider & { calls: number } => ({
  id: "helius", calls: 0,
  async fetchSwapHistory() {
    this.calls++;
    return { transactions: txs, pagesFetched: 1, reachedEnd: extra.reachedEnd ?? true, rateLimited: extra.rateLimited ?? false };
  },
});

async function setup() {
  const repo = new MemoryWalletRepository();
  const { walletId } = await repo.ingestDiscovery({ chain: "solana", address: W, source: "s", reason: "r" });
  return { repo, walletId };
}

describe("refreshWalletHistory", () => {
  it("persists trades, computes metrics and stores a snapshot with coverage", async () => {
    const { repo, walletId } = await setup();
    const p = fake([buy("A", 1_790_000_000), sell("B", 1_790_003_600)]);
    const res = await refreshWalletHistory(repo, p, (await repo.getWallet(walletId))!, { maxPages: 3 });
    expect(res.tradesInserted).toBe(2);
    expect(res.metrics.realized.SOL.pnl).toBeCloseTo(2);
    const w = (await repo.getWallet(walletId))!;
    expect(w.metricsSnapshots[0]).toMatchObject({ source: "helius", coverage: { historyComplete: true, pagesFetched: 1, parsed: 2, unparsed: 0 } });
  });

  it("is idempotent: refreshing the same history again adds no duplicate trades", async () => {
    const { repo, walletId } = await setup();
    const p = fake([buy("A", 1_790_000_000), sell("B", 1_790_003_600)]);
    await refreshWalletHistory(repo, p, (await repo.getWallet(walletId))!, { maxPages: 3, now: () => new Date("2026-11-29T00:00:00Z") });
    const second = await refreshWalletHistory(repo, p, (await repo.getWallet(walletId))!, { maxPages: 3, now: () => new Date("2026-11-29T01:00:00Z") });
    expect(second.tradesInserted).toBe(0);
    expect(await repo.listTrades(walletId)).toHaveLength(2);
  });

  it("enforces the per-wallet cooldown BEFORE calling the provider", async () => {
    const { repo, walletId } = await setup();
    const p = fake([buy("A", 1_790_000_000)]);
    const t = new Date("2026-11-29T00:00:00Z");
    await refreshWalletHistory(repo, p, (await repo.getWallet(walletId))!, { maxPages: 1, now: () => t });
    await expect(refreshWalletHistory(repo, p, (await repo.getWallet(walletId))!, { maxPages: 1, now: () => new Date(t.getTime() + 10_000) })).rejects.toBeInstanceOf(RefreshRefusedError);
    expect(p.calls).toBe(1);
  });

  it("refuses non-Solana wallets without calling the provider", async () => {
    const repo = new MemoryWalletRepository();
    const { walletId } = await repo.ingestDiscovery({ chain: "base", address: "0x" + "a".repeat(40), source: "s", reason: "r" });
    const p = fake([]);
    await expect(refreshWalletHistory(repo, p, (await repo.getWallet(walletId))!, { maxPages: 1 })).rejects.toThrow(/only supported for Solana/);
    expect(p.calls).toBe(0);
  });

  it("clearly flags partial history (page cap / rate limit) in the stored coverage", async () => {
    const { repo, walletId } = await setup();
    await refreshWalletHistory(repo, fake([buy("A", 1_790_000_000)], { reachedEnd: false }), (await repo.getWallet(walletId))!, { maxPages: 2 });
    const cov = (await repo.getWallet(walletId))!.metricsSnapshots[0]!.coverage as { historyComplete: boolean; notes: string[] };
    expect(cov.historyComplete).toBe(false);
    expect(cov.notes[0]).toMatch(/older activity may exist/);
    const { repo: r2, walletId: id2 } = await setup();
    await refreshWalletHistory(r2, fake([], { rateLimited: true, reachedEnd: false }), (await r2.getWallet(id2))!, { maxPages: 2 });
    expect(((await r2.getWallet(id2))!.metricsSnapshots[0]!.coverage as { notes: string[] }).notes[0]).toMatch(/rate-limited/);
  });

  it("surfaces unparseable swaps instead of dropping them silently", async () => {
    const { repo, walletId } = await setup();
    const res = await refreshWalletHistory(repo, fake([buy("A", 1_790_000_000), { signature: "BAD", timestamp: 5, type: "SWAP" }]), (await repo.getWallet(walletId))!, { maxPages: 1 });
    expect(res.unparsed).toBe(1);
    const cov = (await repo.getWallet(walletId))!.metricsSnapshots[0]!.coverage as { notes: string[] };
    expect(cov.notes.join(" ")).toMatch(/could not be interpreted/);
  });

  it("caps maxPages at 20 regardless of the caller", async () => {
    const { repo, walletId } = await setup();
    let seen = 0;
    const p: TradeHistoryProvider = { id: "helius", async fetchSwapHistory(_a, o) { seen = o.maxPages; return { transactions: [], pagesFetched: 0, reachedEnd: true, rateLimited: false }; } };
    await refreshWalletHistory(repo, p, (await repo.getWallet(walletId))!, { maxPages: 9999 });
    expect(seen).toBe(20);
  });
});
