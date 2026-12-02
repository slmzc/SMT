import { describe, expect, it } from "vitest";
import { MemorySignalRepository, SOL_MINT, computeConsensus, syncSignals, type ConsensusInput, type ConsensusWallet, type WalletActivityEvent } from "../src";

const NOW = new Date("2026-12-02T12:00:00Z");
const MINT = "MintX";
const at = (minutesAgo: number) => new Date(NOW.getTime() - minutesAgo * 60_000).toISOString();
const wallet = (id: string, extra: Partial<ConsensusWallet> = {}): ConsensusWallet => ({ walletId: id, address: `addr-${id}`, tier: "qualified", clusterKey: null, hasGap: false, ...extra });
const ev = (walletId: string, extra: Partial<WalletActivityEvent> = {}): WalletActivityEvent => ({
  id: "e", walletId, chain: "solana", walletAddress: `addr-${walletId}`, signature: `sig-${walletId}`, tokenMint: MINT, side: "buy", blockTime: at(30),
  tokenAmount: 10, quoteMint: SOL_MINT, quoteAmount: 2, quoteKind: "SOL", source: "J", tier: "standard", detectedAt: at(29), ...extra,
});
const input = (extra: Partial<ConsensusInput> = {}): ConsensusInput => ({
  events: [ev("a"), ev("b")], wallets: [wallet("a"), wallet("b")], risk: new Map([[MINT, "pass"]]), clustersChecked: true, truncated: false, now: NOW, ...extra,
});

describe("SMR-M13 consensus", () => {
  it("shows the underlying wallet evidence", () => {
    const [c] = computeConsensus(input());
    expect(c).toMatchObject({ walletCount: 2, groupCount: 2, netSol: 4, level: "watch", spreadMinutes: 0 });
    expect(c!.evidence.map((e) => [e.address, e.signatures])).toEqual([["addr-a", ["sig-a"]], ["addr-b", ["sig-b"]]]);
  });
  it("one cluster is one vote", () => {
    const same = [wallet("a", { clusterKey: "cl-1" }), wallet("b", { clusterKey: "cl-1" })];
    expect(computeConsensus(input({ wallets: same }))).toEqual([]);
    const [c] = computeConsensus(input({ wallets: [...same, wallet("c")], events: [ev("a"), ev("b"), ev("c")] }));
    expect(c).toMatchObject({ walletCount: 3, groupCount: 2, weightedVotes: 2 });
  });
  it("duplicate and repeated buys never add votes or double-count", () => {
    expect(computeConsensus(input({ events: [ev("a"), ev("a", { signature: "s2" }), ev("a", { signature: "s3" })] }))).toEqual([]);
    const [c] = computeConsensus(input({ events: [ev("a"), ev("a"), ev("b")] }));
    expect(c).toMatchObject({ walletCount: 2, netSol: 4 });
  });
  it("ignores unqualified wallets, old buys, base currencies and buyers who sold out", () => {
    expect(computeConsensus(input({ wallets: [wallet("a")] }))).toEqual([]);
    expect(computeConsensus(input({ events: [ev("a"), ev("b", { blockTime: at(361) })] }))).toEqual([]);
    expect(computeConsensus(input({ events: [ev("a", { tokenMint: SOL_MINT }), ev("b", { tokenMint: SOL_MINT })] }))).toEqual([]);
    expect(computeConsensus(input({ events: [ev("a"), ev("b"), ev("b", { side: "sell", signature: "x" })] }))).toEqual([]);
  });
  it("risk and data quality lower confidence; a failed token never rises above watch", () => {
    const w = ["a", "b", "c", "d"].map((id) => wallet(id, { tier: "elite" }));
    const events = w.map((x) => ev(x.walletId));
    const get = (extra: Partial<ConsensusInput>) => computeConsensus(input({ wallets: w, events, ...extra }))[0]!;
    const best = get({});
    expect(best.level).toBe("strong");
    expect(get({ risk: new Map([[MINT, "fail"]]) })).toMatchObject({ level: "watch", risk: "fail" });
    expect(get({ risk: new Map() }).confidence).toBeLessThan(best.confidence);
    expect(get({ clustersChecked: false }).confidence).toBeLessThan(best.confidence);
    expect(get({ truncated: true }).completeness).toBeLessThan(1);
    expect(get({ wallets: w.map((x) => ({ ...x, hasGap: true })) }).completeness).toBeLessThan(1);
  });
});

describe("SMR-M13 signal lifecycle", () => {
  const sync = (repo: MemorySignalRepository, i: ConsensusInput) => syncSignals(repo, computeConsensus(i), i);
  it("creates once, then updates the same signal", async () => {
    const repo = new MemorySignalRepository();
    expect(await sync(repo, input())).toMatchObject({ created: 1 });
    expect(await sync(repo, input())).toMatchObject({ created: 0, updated: 1 });
    expect((await repo.list())[0]!.revision).toBe(1);
    await sync(repo, input({ wallets: ["a", "b", "c"].map((id) => wallet(id)), events: [ev("a"), ev("b"), ev("c")] }));
    expect(await repo.list()).toHaveLength(1);
    expect((await repo.list())[0]).toMatchObject({ revision: 2, level: "moderate" });
  });
  it("withdraws on disqualification and holds a cooldown", async () => {
    const repo = new MemorySignalRepository();
    await sync(repo, input());
    expect(await sync(repo, input({ wallets: [wallet("a")] }))).toMatchObject({ withdrawn: 1 });
    expect(await sync(repo, input())).toMatchObject({ created: 0, inCooldown: 1 });
    // After the cooldown the same old buys still do not raise it again.
    const later = new Date(NOW.getTime() + 13 * 3_600_000);
    expect(await sync(repo, input({ now: later, events: [ev("a"), ev("b")], config: undefined }))).toMatchObject({ created: 0 });
    const fresh = [ev("a", { signature: "n1", blockTime: later.toISOString() }), ev("b", { signature: "n2", blockTime: later.toISOString() })];
    expect(await sync(repo, input({ now: later, events: fresh }))).toMatchObject({ created: 1 });
  });
  it("expires by time, and a truncated query alone never closes a signal", async () => {
    const repo = new MemorySignalRepository();
    await sync(repo, input());
    expect(await sync(repo, input({ events: [], truncated: true }))).toMatchObject({ expired: 0, withdrawn: 0 });
    expect(await sync(repo, input({ events: [], now: new Date(NOW.getTime() + 7 * 3_600_000) }))).toMatchObject({ expired: 1 });
  });
});
