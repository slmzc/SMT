import { describe, expect, it } from "vitest";
import {
  MemoryBacktrackRepository, MemoryDiscoveryRepository, MemoryEarlyBuyerRepository, MemoryExtractionProgressRepository, MemoryWalletRepository,
  SOL_MINT, addBacktrackBudget, countOutcomes, createBacktrackCampaign, runBacktrackStep, selectCandidates,
  type BacktrackDeps, type BacktrackSettings, type BacktrackSourceToken, type RawHistoryPage, type StoredEarlyBuyer, type Trade,
} from "../src";

const A = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const B = "DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK";
const M1 = "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs";
const M2 = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const TOKENS: BacktrackSourceToken[] = [
  { tokenId: "t1", chain: "solana", mint: M1, symbol: "ONE" },
  { tokenId: "t2", chain: "solana", mint: M2, symbol: "TWO" },
];
const NOW = new Date("2026-12-02T10:00:00Z");

/** SYNTHETIC Helius-shaped swap. */
const swap = (wallet: string, mint: string, side: "buy" | "sell", sol: number, ts: number, sig: string) => {
  const token = { userAccount: wallet, mint, rawTokenAmount: { tokenAmount: "1000000", decimals: 3 } };
  const native = { account: wallet, amount: String(sol * 1e9) };
  return {
    signature: sig, timestamp: ts, type: "SWAP", source: "JUPITER", feePayer: wallet,
    events: { swap: side === "buy" ? { nativeInput: native, tokenOutputs: [token], tokenInputs: [] } : { nativeOutput: native, tokenInputs: [token], tokenOutputs: [] } },
  };
};
const page = (transactions: unknown[]): RawHistoryPage => ({ transactions, pagesFetched: 1, reachedEnd: true, rateLimited: false, nextCursor: null });

function setup(over: { failHistory?: () => boolean } = {}) {
  const wallets = new MemoryWalletRepository();
  const calls: string[] = [];
  const evaluated: string[] = [];
  const t = 1_795_000_000;
  const tokenPages: Record<string, unknown[]> = {
    [M1]: [swap(A, M1, "buy", 1, t + 10, "a1"), swap(B, M1, "buy", 1, t + 20, "b1")],
    [M2]: [swap(A, M2, "buy", 1, t + 30, "a2")],
  };
  const deps: BacktrackDeps = {
    campaigns: new MemoryBacktrackRepository(),
    wallets,
    discovery: new MemoryDiscoveryRepository({ wallets }),
    earlyBuyers: new MemoryEarlyBuyerRepository(),
    progress: new MemoryExtractionProgressRepository(),
    provider: {
      id: "helius",
      fetchTokenSwapHistory: async (mint) => { calls.push(`token:${mint}`); return page(tokenPages[mint] ?? []); },
      fetchSwapHistory: async (address) => {
        calls.push(`wallet:${address}`);
        if (over.failHistory?.()) throw new Error("boom");
        return page([
          swap(address, "WIN", "buy", 1, t + 100, `${address}-w1`), swap(address, "WIN", "sell", 2, t + 200, `${address}-w2`),
          swap(address, "LOSS", "buy", 2, t + 100, `${address}-l1`), swap(address, "LOSS", "sell", 1, t + 200, `${address}-l2`),
          swap(address, M1, "buy", 1, t + 100, `${address}-s1`), swap(address, M1, "sell", 9, t + 200, `${address}-s2`),
        ]);
      },
    },
    evaluate: async (id) => { evaluated.push(id); return { score: 40, confidence: 0.2, lifecycleState: "investigating" }; },
  };
  return { deps, calls, evaluated, wallets };
}
const create = (deps: BacktrackDeps, settings: Partial<BacktrackSettings> = {}) => createBacktrackCampaign(deps.campaigns, { name: "Winners", tokens: TOKENS, settings });
const run = (deps: BacktrackDeps, id: string, maxSteps = 20, dailyCap = 100) => runBacktrackStep(deps, id, { dailyCap, dataMode: "live", maxSteps, now: () => NOW });

describe("SMR-M9 backtracking", () => {
  it("validates bounds: token count, duplicates and an unreachable repeat minimum", async () => {
    const { deps } = setup();
    const many = Array.from({ length: 11 }, (_, i) => ({ ...TOKENS[0]!, tokenId: `x${i}` }));
    await expect(createBacktrackCampaign(deps.campaigns, { name: "Winners", tokens: many })).rejects.toThrow();
    await expect(createBacktrackCampaign(deps.campaigns, { name: "Winners", tokens: [TOKENS[0]!, TOKENS[0]!] })).rejects.toThrow();
    await expect(createBacktrackCampaign(deps.campaigns, { name: "Winners", tokens: [TOKENS[0]!], settings: { minSourceTokens: 2 } })).rejects.toThrow();
  });

  it("finds the repeat early buyer, links evidence to token and time, and applies M7 only", async () => {
    const { deps, evaluated, wallets } = setup();
    const c = await create(deps);
    const r = await run(deps, c.id);
    expect(r.campaign).toMatchObject({ status: "completed", phase: "done", belowMinimum: 1, overCap: 0, apiCallsUsed: 3 });
    const rows = await deps.campaigns.listWallets(c.id);
    expect(rows.map((w) => w.address)).toEqual([A]);
    expect(rows[0]!.evidence.map((e) => [e.tokenId, e.signature])).toEqual([["t1", "a1"], ["t2", "a2"]]);
    expect(rows[0]!.evidence.every((e) => !Number.isNaN(Date.parse(e.firstBuyAt)))).toBe(true);
    // Source-token results are not counted.
    expect(rows[0]!.outcomes).toEqual({ otherTokens: 2, successful: 1, failed: 1, unresolved: 0 });
    expect(rows[0]).toMatchObject({ status: "done", lifecycleState: "investigating" });
    expect(evaluated).toEqual([rows[0]!.walletId]);
    const detail = await wallets.getWallet(rows[0]!.walletId!);
    expect(detail!.provenance.filter((p) => p.source === "reverse-campaign")).toHaveLength(2);
    expect(await wallets.getProviderUsage("helius", "2026-12-02")).toBe(3);
  });

  it("resumes step by step without repeating work", async () => {
    const { deps, calls } = setup();
    const c = await create(deps);
    for (let i = 0; i < 2; i++) expect((await run(deps, c.id, 1)).campaign!.status).toBe("paused");
    expect((await run(deps, c.id, 1)).campaign!.status).toBe("completed");
    expect(calls).toEqual([`token:${M1}`, `token:${M2}`, `wallet:${A}`]);
    expect((await run(deps, c.id)).ran).toBe(false);
    expect(calls).toHaveLength(3);
  });

  it("never exceeds the campaign budget and continues after budget is added", async () => {
    const { deps, calls } = setup();
    const c = await create(deps, { maxApiCalls: 2 });
    const first = await run(deps, c.id);
    expect(first.campaign).toMatchObject({ status: "budget_exhausted", apiCallsUsed: 2, phase: "investigate" });
    expect(calls).toHaveLength(2);
    await addBacktrackBudget(deps.campaigns, c.id, 5);
    expect((await run(deps, c.id)).campaign).toMatchObject({ status: "completed", apiCallsUsed: 3 });
  });

  it("stops at the daily provider cap and stays resumable", async () => {
    const { deps, calls } = setup();
    const c = await create(deps);
    const r = await run(deps, c.id, 20, 1);
    expect(r.campaign!.status).toBe("paused");
    expect(r.message).toContain("daily");
    expect(calls).toHaveLength(1);
  });

  it("counts a failed request, retries, then parks the wallet as failed", async () => {
    const { deps } = setup({ failHistory: () => true });
    const c = await create(deps);
    expect((await run(deps, c.id)).campaign).toMatchObject({ status: "paused", apiCallsUsed: 3 });
    await run(deps, c.id);
    const last = await run(deps, c.id);
    expect(last.campaign).toMatchObject({ status: "completed", apiCallsUsed: 5 });
    expect((await deps.campaigns.listWallets(c.id))[0]).toMatchObject({ status: "failed", attempts: 3 });
  });

  it("reuses a finished extraction without spending calls", async () => {
    const { deps, calls } = setup();
    await run(deps, (await create(deps)).id);
    calls.length = 0;
    const second = await create(deps);
    await run(deps, second.id);
    expect(calls.filter((c) => c.startsWith("token:"))).toEqual([]);
  });

  it("spends nothing on an excluded wallet", async () => {
    const { deps, calls, wallets } = setup();
    const c = await create(deps);
    await run(deps, c.id, 2);
    const id = (await wallets.lookupWallets("solana", [A])).get(A)!.id;
    await wallets.setStatus(id, "excluded");
    await run(deps, c.id);
    expect(calls.some((x) => x.startsWith("wallet:"))).toBe(false);
    expect((await deps.campaigns.listWallets(c.id))[0]!.status).toBe("skipped");
  });

  it("does not run twice at once", async () => {
    const { deps, calls } = setup();
    const c = await create(deps);
    const [x, y] = await Promise.all([run(deps, c.id), run(deps, c.id)]);
    expect([x.ran, y.ran].sort()).toEqual([false, true]);
    expect(calls).toHaveLength(3);
  });

  it("selection ignores excluded and sell-side rows and reports the wallet cap", () => {
    const row = (wallet: string, rank: number, extra: Partial<StoredEarlyBuyer> = {}) =>
      ({ walletAddress: wallet, rank, excluded: false, side: "buy", firstBuyAt: NOW.toISOString(), signature: wallet, launchReached: true, ...extra }) as StoredEarlyBuyer;
    const r = selectCandidates(TOKENS, new Map([["t1", [row("x", 2), row("y", 1), row("z", 3, { excluded: true }), row("s", 4, { side: "sell" })]]]), { maxWallets: 1, minSourceTokens: 1 });
    expect(r.selected.map((s) => s.address)).toEqual(["y"]);
    expect(r).toMatchObject({ overCap: 1, belowMinimum: 0 });
  });

  it("an open position is unresolved, never a success or failure", () => {
    const buy: Trade = { signature: "s", blockTime: NOW.toISOString(), source: "J", side: "buy", tokenMint: "OPEN", tokenAmount: 1, quoteMint: SOL_MINT, quoteAmount: 1, quoteKind: "SOL" };
    expect(countOutcomes([buy], new Set())).toEqual({ otherTokens: 1, successful: 0, failed: 0, unresolved: 1 });
  });
});
