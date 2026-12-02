import { describe, expect, it } from "vitest";
import {
  DEFAULT_MONITOR_CONFIG, MemoryWalletLifecycleRepository, MemoryWalletMonitorRepository, MonitorConfigError, ProviderError, SOL_MINT,
  backoffMinutes, detectActivity, eventDelaySeconds, isWalletPollDue, monitorHealth, monitorTierFor, resolveMonitorConfig, retryWallet, runMonitor,
  selectDueWallets, setWalletMuted, validateMonitorConfig,
  type MonitorConfig, type MonitorState, type RawHistoryPage, type TradeHistoryProvider, type LifecycleState, type WalletRepository,
} from "../src";

const ADDR = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const MINT_A = "DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK";
const MINT_B = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYC";
const T0 = new Date("2026-12-02T10:00:00Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

/** Helius-style SWAP where `wallet` pays SOL and receives a token (buy), or the reverse (sell). */
function swap(sig: string, when: Date, side: "buy" | "sell", mint = MINT_A, wallet = ADDR) {
  const sol = { account: wallet, amount: 2_000_000_000 };
  const tok = { userAccount: wallet, mint, rawTokenAmount: { tokenAmount: "5000000", decimals: 6 } };
  return {
    signature: sig, timestamp: Math.floor(when.getTime() / 1000), type: "SWAP", source: "JUPITER",
    events: { swap: side === "buy" ? { nativeInput: sol, tokenOutputs: [tok] } : { tokenInputs: [tok], nativeOutput: sol } },
  };
}

class FakeProvider implements TradeHistoryProvider {
  readonly id = "fake";
  calls = 0;
  next: RawHistoryPage | Error = { transactions: [], pagesFetched: 1, reachedEnd: true, rateLimited: false };
  async fetchSwapHistory(): Promise<RawHistoryPage> {
    this.calls += 1;
    if (this.next instanceof Error) throw this.next;
    return this.next;
  }
}
const page = (transactions: unknown[], over: Partial<RawHistoryPage> = {}): RawHistoryPage => ({ transactions, pagesFetched: 1, reachedEnd: true, rateLimited: false, ...over });

async function setup(opts: { states?: Record<string, LifecycleState>; cfg?: Partial<MonitorConfig>; budget?: number; now?: { t: Date }; walletOver?: Record<string, unknown> } = {}) {
  const lifecycle = new MemoryWalletLifecycleRepository();
  const monitor = new MemoryWalletMonitorRepository();
  const provider = new FakeProvider();
  const states = opts.states ?? { w1: "elite" };
  for (const [id, state] of Object.entries(states)) await lifecycle.save({ walletId: id, state, pinned: false, since: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" }, null);
  await monitor.setControl(false, null);
  const clock = opts.now ?? { t: T0 };
  let budget = opts.budget ?? 1000;
  const wallets = { getWallet: async (id: string) => ({ id, chain: "solana", address: id === "w1" ? ADDR : `${ADDR.slice(0, -2)}${id.padStart(2, "0").slice(-2)}`, status: "active", ...(opts.walletOver ?? {}) }) } as unknown as Pick<WalletRepository, "getWallet">;
  const deps = {
    monitor, lifecycle, wallets, provider, now: () => clock.t,
    reserveCalls: async (n: number) => { const g = Math.min(n, budget); budget -= g; return g; },
    releaseCalls: async (n: number) => { budget += n; },
    config: resolveMonitorConfig(opts.cfg),
  };
  return { deps, monitor, provider, clock, budgetLeft: () => budget };
}

describe("SMR-M12 tiers and config", () => {
  it("monitors Elite (priority) and Qualified (standard); Emerging/Watch are low; the rest never", () => {
    expect(monitorTierFor("elite")).toBe("priority");
    expect(monitorTierFor("qualified")).toBe("standard");
    expect(monitorTierFor("emerging")).toBe("low");
    expect(monitorTierFor("watch")).toBe("low");
    for (const s of ["discovered", "investigating", "rejected", "excluded"] as const) expect(monitorTierFor(s)).toBeNull();
  });
  it("rejects invalid configuration and keeps lower tiers at least as slow", () => {
    expect(() => validateMonitorConfig(DEFAULT_MONITOR_CONFIG as MonitorConfig)).not.toThrow();
    expect(() => resolveMonitorConfig({ intervalMinutes: { priority: 30, standard: 15 } })).toThrow(MonitorConfigError);
    expect(() => resolveMonitorConfig({ maxWalletsPerRun: 0 })).toThrow();
    expect(() => resolveMonitorConfig({ maxPagesPerWallet: 9 })).toThrow();
    expect(() => resolveMonitorConfig({ backoffBaseMinutes: 100, backoffMaxMinutes: 10 })).toThrow();
  });
  it("backoff doubles and is capped", () => {
    const c = { backoffBaseMinutes: 5, backoffMaxMinutes: 60 };
    expect([1, 2, 3, 4, 5, 50].map((n) => backoffMinutes(n, c))).toEqual([5, 10, 20, 40, 60, 60]);
  });
});

describe("SMR-M12 due selection", () => {
  const cfg = resolveMonitorConfig({ maxWalletsPerRun: 2 });
  const st = (id: string, over: Partial<MonitorState> = {}): MonitorState => ({
    walletId: id, tier: "standard", enrolledAt: T0.toISOString(), watermarkAt: T0.toISOString(), lastPolledAt: T0.toISOString(), lastSuccessAt: T0.toISOString(), lastEventAt: null,
    consecutiveFailures: 0, lastError: null, nextPollAt: null, suspended: false, muted: false, gapCount: 0, lastGapAt: null, updatedAt: T0.toISOString(), ...over,
  });
  it("a tier is due only after its interval", () => {
    expect(isWalletPollDue(st("a"), "standard", cfg, at(14))).toBe(false);
    expect(isWalletPollDue(st("a"), "standard", cfg, at(15))).toBe(true);
    expect(isWalletPollDue(st("a"), "priority", cfg, at(5))).toBe(true);
  });
  it("muted, suspended and backing-off wallets are not due", () => {
    expect(isWalletPollDue(st("a", { muted: true }), "standard", cfg, at(999))).toBe(false);
    expect(isWalletPollDue(st("a", { suspended: true }), "standard", cfg, at(999))).toBe(false);
    expect(isWalletPollDue(st("a", { nextPollAt: at(100).toISOString() }), "standard", cfg, at(50))).toBe(false);
    expect(isWalletPollDue(st("a", { nextPollAt: at(100).toISOString() }), "standard", cfg, at(120))).toBe(true);
  });
  it("orders priority first, then longest unpolled, and never exceeds the per-run cap", () => {
    const candidates = [
      { walletId: "q1", lifecycle: "qualified" as const }, { walletId: "e1", lifecycle: "elite" as const },
      { walletId: "q2", lifecycle: "qualified" as const }, { walletId: "d1", lifecycle: "discovered" as const },
    ];
    const states = new Map([["q1", st("q1", { lastPolledAt: at(-60).toISOString() })], ["e1", st("e1", { lastPolledAt: at(-60).toISOString() })], ["q2", st("q2", { lastPolledAt: at(-120).toISOString() })]]);
    const out = selectDueWallets(candidates, states, { ...cfg, maxWalletsPerRun: 3 }, at(0));
    expect(out.map((x) => x.walletId)).toEqual(["e1", "q2", "q1"]);
    expect(selectDueWallets(candidates, states, cfg, at(0))).toHaveLength(2);
  });
  it("low tier is skipped unless enabled", () => {
    const c = [{ walletId: "w", lifecycle: "watch" as const }];
    expect(selectDueWallets(c, new Map(), cfg, at(0))).toHaveLength(0);
    expect(selectDueWallets(c, new Map(), resolveMonitorConfig({ lowTierEnabled: true }), at(0))).toHaveLength(1);
  });
});

describe("SMR-M12 activity detection", () => {
  const cfg = resolveMonitorConfig();
  const state = { enrolledAt: at(0).toISOString(), watermarkAt: at(0).toISOString() };
  const run = (txs: unknown[], over: Partial<Parameters<typeof detectActivity>[0]> = {}) =>
    detectActivity({ wallet: { id: "w1", address: ADDR }, state, tier: "priority", transactions: txs, reachedEnd: true, now: at(10), cfg, ...over });

  it("turns new buys and sells into events with evidence fields", () => {
    const r = run([swap("s2", at(5), "sell"), swap("s1", at(3), "buy", MINT_B)]);
    expect(r.events.map((e) => [e.signature, e.side, e.tokenMint])).toEqual([["s2", "sell", MINT_A], ["s1", "buy", MINT_B]]);
    expect(r.events[0]).toMatchObject({ walletId: "w1", walletAddress: ADDR, quoteKind: "SOL", quoteMint: SOL_MINT, tokenAmount: 5, quoteAmount: 2, source: "JUPITER", tier: "priority" });
    expect(eventDelaySeconds(r.events[0]!)).toBe(5 * 60);
  });
  it("history from before enrollment is never reported as live activity", () => {
    const r = run([swap("old", at(-120), "buy")]);
    expect(r.events).toHaveLength(0);
    expect(r.beforeWindow).toBe(1);
  });
  it("re-reads a short overlap before the watermark, so late-indexed swaps are kept", () => {
    const r = run([swap("late", at(40), "buy")], { state: { enrolledAt: at(0).toISOString(), watermarkAt: at(60).toISOString() } }); // 20 min before watermark, overlap 30
    expect(r.events).toHaveLength(1);
    const r2 = run([swap("too-old", at(20), "buy")], { state: { enrolledAt: at(0).toISOString(), watermarkAt: at(60).toISOString() } }); // 40 min before
    expect(r2.events).toHaveLength(0);
  });
  it("ignores failed, non-swap and uninterpretable transactions and counts them", () => {
    const failed = { ...swap("f", at(2), "buy"), transactionError: { err: 1 } };
    const transfer = { signature: "t", timestamp: Math.floor(at(2).getTime() / 1000), type: "TRANSFER" };
    const broken = { signature: "b", timestamp: Math.floor(at(2).getTime() / 1000), type: "SWAP", events: {} };
    const r = run([failed, transfer, broken, swap("ok", at(2), "buy")]);
    expect(r.events.map((e) => e.signature)).toEqual(["ok"]);
    expect(r.ignored).toBe(2);
    expect(r.unparsed).toBe(1);
  });
  it("advances the watermark to the newest seen transaction and never moves it back", () => {
    expect(run([swap("n", at(8), "buy")]).newWatermarkAt).toBe(at(8).toISOString());
    expect(run([], { state: { enrolledAt: at(0).toISOString(), watermarkAt: at(9).toISOString() } }).newWatermarkAt).toBe(at(9).toISOString());
  });
  it("flags a gap when the page stops short of the watermark while older history exists", () => {
    expect(run([swap("a", at(50), "buy")], { reachedEnd: false, state: { enrolledAt: at(0).toISOString(), watermarkAt: at(20).toISOString() } }).gap).toBe(true);
    expect(run([swap("a", at(15), "buy")], { reachedEnd: false, state: { enrolledAt: at(0).toISOString(), watermarkAt: at(20).toISOString() } }).gap).toBe(false);
    expect(run([swap("a", at(50), "buy")], { reachedEnd: true, state: { enrolledAt: at(0).toISOString(), watermarkAt: at(20).toISOString() } }).gap).toBe(false);
  });
  it("truncates to the per-wallet cap, keeps the newest events and reports a gap", () => {
    const txs = [1, 2, 3, 4, 5].map((i) => swap(`s${i}`, at(i), "buy"));
    const r = run(txs, { cfg: resolveMonitorConfig({ maxEventsPerWalletPerRun: 3 }) });
    expect(r.events.map((e) => e.signature)).toEqual(["s5", "s4", "s3"]);
    expect(r.truncated).toBe(2);
    expect(r.gap).toBe(true);
  });
  it("is deterministic", () => {
    const txs = [swap("x", at(2), "buy"), swap("y", at(2), "sell")];
    expect(run(txs)).toEqual(run([...txs].reverse()));
  });
});

describe("SMR-M12 monitoring run", () => {
  it("does nothing while paused (default) unless a person forces a run", async () => {
    const s = await setup();
    await s.monitor.setControl(true, null);
    const r = await runMonitor(s.deps, { trigger: "tick" });
    expect(r.ran).toBe(false);
    expect(r.status).toBe("paused");
    expect(s.provider.calls).toBe(0);
    const forced = await runMonitor(s.deps, { trigger: "manual", force: true });
    expect(forced.ran).toBe(true);
  });
  it("a fresh repository starts paused", async () => {
    expect((await new MemoryWalletMonitorRepository().getControl()).paused).toBe(true);
  });
  it("enrolls a new wallet without spending a provider call, then polls it when due", async () => {
    const s = await setup();
    const first = await runMonitor(s.deps, { trigger: "tick" });
    expect(first).toMatchObject({ walletsEnrolled: 1, walletsPolled: 0, callsUsed: 0 });
    expect(s.provider.calls).toBe(0);
    expect(s.budgetLeft()).toBe(1000);
    s.clock.t = at(5);
    s.provider.next = page([swap("s1", at(2), "buy"), swap("s0", at(-30), "sell")]);
    const second = await runMonitor(s.deps, { trigger: "tick" });
    expect(second).toMatchObject({ walletsPolled: 1, newEvents: 1, callsUsed: 1, status: "ok" });
    expect(s.provider.calls).toBe(1);
    expect((await s.monitor.listEvents()).map((e) => e.signature)).toEqual(["s1"]);
  });
  it("is not due before the tier interval", async () => {
    const s = await setup({ states: { w1: "qualified" } });
    await runMonitor(s.deps, { trigger: "tick" });
    s.clock.t = at(14);
    const r = await runMonitor(s.deps, { trigger: "tick" });
    expect(r.status).toBe("idle");
    expect(s.provider.calls).toBe(0);
  });
  it("stores a repeated event once across polls", async () => {
    const s = await setup();
    await runMonitor(s.deps, { trigger: "tick" });
    s.provider.next = page([swap("dup", at(2), "buy")]);
    s.clock.t = at(6);
    const a = await runMonitor(s.deps, { trigger: "tick" });
    s.clock.t = at(12);
    const b = await runMonitor(s.deps, { trigger: "tick" });
    expect(a.newEvents).toBe(1);
    expect(b.newEvents).toBe(0);
    expect(await s.monitor.listEvents()).toHaveLength(1);
  });
  it("stops when the daily budget is used up and records it", async () => {
    const s = await setup({ states: { w1: "elite", w2: "elite" }, budget: 1 });
    await runMonitor(s.deps, { trigger: "tick" }); // enrolls both, no calls
    s.clock.t = at(6);
    const r = await runMonitor(s.deps, { trigger: "tick" });
    expect(r.status).toBe("budget_exhausted");
    expect(r.walletsPolled).toBe(1);
    expect(s.provider.calls).toBe(1);
    expect((await s.monitor.listRuns(1))[0]).toMatchObject({ status: "budget_exhausted" });
  });
  it("hands back reserved calls that were not used", async () => {
    const s = await setup({ cfg: { maxPagesPerWallet: 3 } });
    await runMonitor(s.deps, { trigger: "tick" });
    s.clock.t = at(6);
    s.provider.next = page([], { pagesFetched: 1 });
    await runMonitor(s.deps, { trigger: "tick" });
    expect(s.budgetLeft()).toBe(999);
  });
  it("a provider error backs the wallet off, is visible, and suspends it after repeated failures", async () => {
    const s = await setup({ cfg: { maxConsecutiveFailures: 2 } });
    await runMonitor(s.deps, { trigger: "tick" });
    s.provider.next = new ProviderError("Helius request failed (HTTP 500).", 500);
    s.clock.t = at(6);
    const r1 = await runMonitor(s.deps, { trigger: "tick" });
    expect(r1).toMatchObject({ failures: 1, status: "partial" });
    let [state] = await s.monitor.getStates(["w1"]);
    expect(state).toMatchObject({ consecutiveFailures: 1, suspended: false });
    expect(state!.lastError).toContain("HTTP 500");
    expect(monitorHealth(state!)).toBe("failing");
    s.clock.t = at(7); // still inside the 5 minute backoff
    expect((await runMonitor(s.deps, { trigger: "tick" })).status).toBe("idle");
    s.clock.t = at(12);
    await runMonitor(s.deps, { trigger: "tick" });
    [state] = await s.monitor.getStates(["w1"]);
    expect(state).toMatchObject({ consecutiveFailures: 2, suspended: true });
    expect(monitorHealth(state!)).toBe("suspended");
    s.clock.t = at(5000);
    expect((await runMonitor(s.deps, { trigger: "tick" })).status).toBe("idle"); // suspended wallets are never polled silently
  });
  it("recovers after a successful poll and after a manual retry", async () => {
    const s = await setup({ cfg: { maxConsecutiveFailures: 1 } });
    await runMonitor(s.deps, { trigger: "tick" });
    s.provider.next = new Error("boom api-key=SECRET123");
    s.clock.t = at(6);
    await runMonitor(s.deps, { trigger: "tick" });
    let [state] = await s.monitor.getStates(["w1"]);
    expect(state!.suspended).toBe(true);
    expect(state!.lastError).not.toContain("SECRET123");
    expect(await retryWallet(s.monitor, "w1", at(7))).toBe(true);
    s.provider.next = page([]);
    s.clock.t = at(8);
    await runMonitor(s.deps, { trigger: "tick" });
    [state] = await s.monitor.getStates(["w1"]);
    expect(state).toMatchObject({ suspended: false, consecutiveFailures: 0, lastError: null });
    expect(await retryWallet(s.monitor, "unknown")).toBe(false);
  });
  it("a rate limit stops the run without counting a wallet failure", async () => {
    const s = await setup({ states: { w1: "elite", w2: "elite" } });
    await runMonitor(s.deps, { trigger: "tick" });
    s.provider.next = page([], { rateLimited: true, reachedEnd: false });
    s.clock.t = at(6);
    const r = await runMonitor(s.deps, { trigger: "tick" });
    expect(r.status).toBe("rate_limited");
    expect(s.provider.calls).toBe(1);
    const states = await s.monitor.getStates(["w1", "w2"]);
    expect(states.every((x) => x.consecutiveFailures === 0 && !x.suspended)).toBe(true);
  });
  it("a partial page under a rate limit keeps its events and records a gap", async () => {
    const s = await setup();
    await runMonitor(s.deps, { trigger: "tick" });
    s.provider.next = page([swap("p1", at(3), "buy")], { rateLimited: true, reachedEnd: false });
    s.clock.t = at(6);
    const r = await runMonitor(s.deps, { trigger: "tick" });
    expect(r).toMatchObject({ newEvents: 1, gaps: 1, status: "rate_limited" });
    const [state] = await s.monitor.getStates(["w1"]);
    expect(state).toMatchObject({ gapCount: 1 });
    expect(monitorHealth(state!)).toBe("gap");
  });
  it("records gaps when a page misses the watermark", async () => {
    const s = await setup();
    await runMonitor(s.deps, { trigger: "tick" });
    s.provider.next = page([swap("g", at(30), "buy")], { reachedEnd: false });
    s.clock.t = at(35);
    const r = await runMonitor(s.deps, { trigger: "tick" });
    expect(r.gaps).toBe(1);
  });
  it("stops polling a wallet after it is demoted below Qualified, and never monitors non-active or non-Solana wallets", async () => {
    const s = await setup();
    await runMonitor(s.deps, { trigger: "tick" });
    await s.deps.lifecycle.save({ walletId: "w1", state: "investigating", pinned: false, since: at(1).toISOString(), updatedAt: at(1).toISOString() }, null);
    s.clock.t = at(60);
    expect((await runMonitor(s.deps, { trigger: "tick" })).status).toBe("idle");
    expect(s.provider.calls).toBe(0);
    const archived = await setup({ walletOver: { status: "archived" } });
    expect((await runMonitor(archived.deps, { trigger: "tick" })).walletsSkipped).toBe(1);
    const evm = await setup({ walletOver: { chain: "base" } });
    expect((await runMonitor(evm.deps, { trigger: "tick" })).walletsEnrolled).toBe(0);
  });
  it("a muted wallet is skipped, and mute / unmute works for a wallet that is not enrolled yet", async () => {
    const s = await setup();
    await setWalletMuted(s.monitor, "w1", true, "priority", T0);
    s.clock.t = at(600);
    expect((await runMonitor(s.deps, { trigger: "tick" })).status).toBe("idle");
    await setWalletMuted(s.monitor, "w1", false, "priority", at(601));
    s.provider.next = page([]);
    expect((await runMonitor(s.deps, { trigger: "tick" })).walletsPolled).toBe(1);
  });
  it("reports an empty watch list clearly", async () => {
    const s = await setup({ states: {} });
    const r = await runMonitor(s.deps, { trigger: "tick" });
    expect(r.status).toBe("idle");
    expect(r.stoppedReason).toMatch(/No Qualified or Elite/);
  });
  it("respects the per-run wallet cap and monitors Elite before Qualified", async () => {
    const s = await setup({ states: { w1: "qualified", w2: "elite", w3: "qualified" }, cfg: { maxWalletsPerRun: 1 } });
    await runMonitor(s.deps, { trigger: "tick" });
    expect((await s.monitor.listStates()).map((x) => x.walletId)).toEqual(["w2"]);
  });
});
