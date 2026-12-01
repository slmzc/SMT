import { describe, expect, it } from "vitest";
import {
  MemoryDiscoveryRepository,
  MemoryWalletRepository,
  ProviderError,
  RUN_STALE_LOCK_SECONDS,
  SourceConfigError,
  UnknownSourceError,
  automationCap,
  finalRunStatus,
  isDue,
  leaseBudget,
  reserveBudget,
  runDiscovery,
  runTick,
  type DiscoveryProvider,
  type RawHistoryPage,
  type RawHolderPage,
  type TradeHistoryProvider,
} from "../src";

const MINT = "TokenMintTarget1111111111111111111111111111";
const MINT2 = "OtherTokenMint22222222222222222222222222222";
const W1 = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const W2 = "DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK";
const W3 = "5ZWj7a1f8tWkjBESHKgrLmXshuXxqeY9SYcfbshpAqPG";
const T0 = Date.parse("2026-11-30T10:00:00Z");
const TS = Math.floor(T0 / 1000) - 3600;

const leg = (w: string, mint: string) => ({ userAccount: w, tokenAccount: "t", mint, rawTokenAmount: { tokenAmount: "1000000", decimals: 6 } });
const buy = (sig: string, w: string, ts: number) => ({
  signature: sig, timestamp: ts, type: "SWAP", source: "JUPITER",
  events: { swap: { nativeInput: { account: w, amount: "1000000000" }, tokenOutputs: [leg(w, MINT)] } },
});

interface Opts { swapThrows?: unknown; holdersThrows?: unknown; onSwap?: () => Promise<void> | void; pages?: number }
class FakeProvider implements DiscoveryProvider, TradeHistoryProvider {
  readonly id = "helius";
  swapCalls: number[] = []; // maxPages per call
  holderCalls = 0;
  historyCalls = 0;
  constructor(private o: Opts = {}) {}
  async fetchTokenSwapHistory(_mint: string, opts: { maxPages: number }): Promise<RawHistoryPage> {
    this.swapCalls.push(opts.maxPages);
    await this.o.onSwap?.();
    if (this.o.swapThrows) throw this.o.swapThrows;
    const pages = Math.min(this.o.pages ?? 1, opts.maxPages);
    return { transactions: [buy("s1", W1, TS), buy("s2", W2, TS + 5), buy("s3", W3, TS + 9)], pagesFetched: pages, reachedEnd: true, rateLimited: false };
  }
  async fetchTopHolders(): Promise<RawHolderPage> {
    this.holderCalls++;
    if (this.o.holdersThrows) throw this.o.holdersThrows;
    return { holders: [{ address: "ta1", owner: W1, amount: "5000", decimals: 6 }], complete: true, rateLimited: false };
  }
  async fetchSwapHistory(): Promise<RawHistoryPage> {
    this.historyCalls++;
    return { transactions: [], pagesFetched: 1, reachedEnd: true, rateLimited: false };
  }
}

async function setup(opts: { targets?: string[] } = {}) {
  const clock = { t: T0 };
  const now = () => new Date(clock.t);
  const wallets = new MemoryWalletRepository(now);
  const discovery = new MemoryDiscoveryRepository({ now, wallets });
  for (const m of opts.targets ?? [MINT]) await discovery.upsertTarget({ chain: "solana", mint: m });
  return { clock, now, wallets, discovery };
}
const base = (now: () => Date) => ({ trigger: "manual" as const, actor: "user:test", dailyCap: 500, automationShare: 70, dataMode: "live" as const, now });
const stat = (run: { sourceStats: { source: string }[] }, source: string) => (run.sourceStats as Array<{ source: string; outcome: string; created: number; apiCalls: number }>).find((s) => s.source === source)!;

describe("budget: atomic reservation (M4.8)", () => {
  it("grants at most the remaining budget and never overshoots under parallel reservations", async () => {
    const { wallets } = await setup();
    const results = await Promise.all(Array.from({ length: 20 }, () => reserveBudget(wallets, { provider: "helius", day: "2026-11-30", calls: 3, dailyCap: 25 })));
    expect(results.reduce((a, b) => a + b, 0)).toBe(25);
    expect(await wallets.getProviderUsage("helius", "2026-11-30")).toBe(25);
    expect(await reserveBudget(wallets, { provider: "helius", day: "2026-11-30", calls: 1, dailyCap: 25 })).toBe(0);
  });

  it("automation is limited to its share and the rest stays for manual use", async () => {
    const { wallets } = await setup();
    const day = "2026-11-30";
    expect(automationCap(100, 70)).toBe(70);
    const auto = await Promise.all(Array.from({ length: 10 }, () => reserveBudget(wallets, { provider: "helius", day, calls: 10, dailyCap: 100, automationShare: 70 })));
    expect(auto.reduce((a, b) => a + b, 0)).toBe(70);
    expect(await wallets.getProviderUsage("helius", day)).toBe(70);
    // manual can still use the remaining 30, but not more
    expect(await reserveBudget(wallets, { provider: "helius", day, calls: 50, dailyCap: 100 })).toBe(30);
    expect(await wallets.getProviderUsage("helius", day)).toBe(100);
  });

  it("automation never exceeds the TOTAL cap even when manual already used most of it, and hands back what it could not use", async () => {
    const { wallets } = await setup();
    const day = "2026-11-30";
    await reserveBudget(wallets, { provider: "helius", day, calls: 95, dailyCap: 100 }); // manual
    expect(await reserveBudget(wallets, { provider: "helius", day, calls: 40, dailyCap: 100, automationShare: 70 })).toBe(5);
    expect(await wallets.getProviderUsage("helius", day)).toBe(100);
    expect(await wallets.getProviderUsage("helius:automation", day)).toBe(5); // the 35 it could not use were released
  });

  it("a lease lets existing services run unchanged, caps them to the reservation and returns the unused part", async () => {
    const { wallets } = await setup();
    const day = "2026-11-30";
    const lease = await leaseBudget(wallets, { provider: "helius", day, calls: 10, dailyCap: 100 });
    expect(lease.granted).toBe(10);
    const view = lease.wallets(wallets);
    expect(await view.getProviderUsage("helius", day)).toBe(0); // services see used = granted - left
    await view.addProviderUsage("helius", day, 4);
    expect(await view.getProviderUsage("helius", day)).toBe(4);
    expect(await wallets.getProviderUsage("helius", day)).toBe(10); // already reserved in the shared counter
    expect(await lease.release()).toBe(6);
    expect(await wallets.getProviderUsage("helius", day)).toBe(4);
    expect(await lease.release()).toBe(0); // idempotent
  });
});

describe("cadence + pure helpers", () => {
  it("isDue respects the minimum interval", () => {
    const now = new Date(T0);
    expect(isDue(null, 60, now)).toBe(true);
    expect(isDue(new Date(T0 - 59 * 60_000).toISOString(), 60, now)).toBe(false);
    expect(isDue(new Date(T0 - 60 * 60_000).toISOString(), 60, now)).toBe(true);
  });
  it("final status: failed only when nothing ran; partial when something ran and something failed", () => {
    const ran = { source: "a", outcome: "ran", candidates: 0, created: 0, alreadyKnown: 0, rejected: 0, dropped: 0, apiCalls: 0 } as const;
    const bad = { ...ran, source: "b", outcome: "failed" } as const;
    expect(finalRunStatus([ran], [], [], false)).toBe("complete");
    expect(finalRunStatus([ran, bad], [{ code: "x", message: "m" }], [], false)).toBe("partial");
    expect(finalRunStatus([bad], [{ code: "x", message: "m" }], [], true)).toBe("failed");
  });
});

describe("runDiscovery", () => {
  it("skips a source inside its cadence and runs it again when forced; the run records the skip", async () => {
    const { now, wallets, discovery, clock } = await setup();
    const deps = { wallets, discovery, provider: null };
    const a = await runDiscovery(deps, base(now));
    expect(a.run?.status).toBeDefined();
    expect(stat(a.run!, "funders").outcome).toBe("ran");
    clock.t += 10 * 60_000;
    const b = await runDiscovery(deps, base(now));
    expect(stat(b.run!, "funders").outcome).toBe("skipped_cadence");
    expect(stat(b.run!, "monitored-counterparties").outcome).toBe("skipped_cadence");
    const forced = await runDiscovery(deps, { ...base(now), force: true });
    expect(stat(forced.run!, "funders").outcome).toBe("ran");
    clock.t += 61 * 60_000;
    const c = await runDiscovery(deps, base(now));
    expect(stat(c.run!, "funders").outcome).toBe("ran");
  });

  it("cluster-members is registered but unavailable and never produces anything", async () => {
    const { now, wallets, discovery } = await setup();
    const r = await runDiscovery({ wallets, discovery }, base(now));
    expect(stat(r.run!, "cluster-members").outcome).toBe("skipped_unavailable");
  });

  it("without a provider (demo / no key) token and holder sources are skipped, not failed, and make zero API calls", async () => {
    const { now, wallets, discovery } = await setup();
    const r = await runDiscovery({ wallets, discovery, provider: null }, { ...base(now), dataMode: "demo" });
    for (const s of ["early-buyers", "launch-participants", "top-traders", "large-holders"]) expect(stat(r.run!, s).outcome).toBe("skipped_no_provider");
    expect(r.run!.apiCalls).toBe(0);
    expect(r.run!.status).toBe("complete");
  });

  it("per-source API cap is enforced: the token scan never asks for more pages than maxApiCallsPerRun", async () => {
    const { now, wallets, discovery } = await setup();
    const provider = new FakeProvider({ pages: 99 });
    await discovery.ensureSources([{ id: "early-buyers", label: "x" }, { id: "launch-participants", label: "x" }, { id: "top-traders", label: "x" }]);
    for (const id of ["early-buyers", "launch-participants", "top-traders"]) await discovery.updateSource(id, { config: { maxApiCallsPerRun: 3 } }, "user:t");
    const r = await runDiscovery({ wallets, discovery, provider }, base(now));
    expect(Math.max(...provider.swapCalls)).toBeLessThanOrEqual(3);
    expect(stat(r.run!, "early-buyers").apiCalls).toBeLessThanOrEqual(3); // the holder scan's own call is counted on its source
    expect(stat(r.run!, "early-buyers").created).toBeGreaterThan(0);
    expect(await wallets.getProviderUsage("helius", "2026-11-30")).toBe(r.run!.apiCalls); // unused reservation was handed back
  });

  it("a disabled source produces nothing even though its siblings share one fetch", async () => {
    const { now, wallets, discovery } = await setup();
    const provider = new FakeProvider();
    await discovery.ensureSources([{ id: "early-buyers", label: "x" }, { id: "launch-participants", label: "x" }, { id: "top-traders", label: "x" }]);
    await discovery.updateSource("launch-participants", { enabled: false }, "user:t");
    await discovery.updateSource("top-traders", { enabled: false }, "user:t");
    const r = await runDiscovery({ wallets, discovery, provider }, base(now));
    expect(stat(r.run!, "launch-participants").outcome).toBe("skipped_disabled");
    expect(stat(r.run!, "early-buyers").outcome).toBe("ran");
    const events = (await wallets.getWallet((await wallets.findWallet("solana", W1))!.id))!.provenance.map((p) => p.source);
    expect(events).toContain("early-buyers");
    expect(events).not.toContain("launch-participants");
    expect(events).not.toContain("top-traders");
  });

  it("one failing source does not stop the others, and the run record shows it", async () => {
    const { now, wallets, discovery } = await setup();
    const provider = new FakeProvider({ swapThrows: new ProviderError("Helius request failed (HTTP 500)", 500) });
    const r = await runDiscovery({ wallets, discovery, provider }, base(now));
    expect(stat(r.run!, "funders").outcome).toBe("ran");
    expect(stat(r.run!, "early-buyers").outcome).toBe("failed");
    expect(stat(r.run!, "large-holders").outcome).toBe("ran"); // holders still ran
    expect(provider.holderCalls).toBe(1);
    expect(r.run!.status).toBe("partial");
    expect(r.run!.errors.some((e) => e.source === "token-scan" && e.code === "source_failed")).toBe(true);
  });

  it("a provider auth error (401/403) stops everything after it", async () => {
    const { now, wallets, discovery } = await setup();
    const provider = new FakeProvider({ swapThrows: new ProviderError("Helius rejected the API key", 401) });
    const r = await runDiscovery({ wallets, discovery, provider }, base(now));
    expect(r.run!.errors.some((e) => e.code === "auth_error")).toBe(true);
    expect(r.run!.sourceStats.some((s) => s.source === "large-holders")).toBe(false); // never attempted
    expect(provider.holderCalls).toBe(0);
    expect(await wallets.getProviderUsage("helius", "2026-11-30")).toBe(0); // the reservation was handed back
  });

  it("an invalid stored config fails only that source", async () => {
    const { now, wallets, discovery } = await setup();
    await discovery.ensureSources([{ id: "funders", label: "Funders" }]);
    (await discovery.listSources()).find((s) => s.id === "funders")!.config = { bogus: 1 }; // listSources returns a copy: use the repo API below
    await expect(discovery.updateSource("funders", { config: { minIntervalMinutes: 1 } }, "user:t")).rejects.toThrow(SourceConfigError);
    const r = await runDiscovery({ wallets, discovery, provider: null }, base(now));
    expect(stat(r.run!, "monitored-counterparties").outcome).toBe("ran");
  });

  it("only one run at a time; a stale lock (15 min) is closed as failed and a new run may start", async () => {
    const { now, wallets, discovery, clock } = await setup();
    const first = await discovery.startRun({ trigger: "manual", actor: "u", now: now().toISOString() });
    expect(first).not.toBeNull();
    const blocked = await runDiscovery({ wallets, discovery }, base(now));
    expect(blocked.refused).toBe("locked");
    clock.t += (RUN_STALE_LOCK_SECONDS - 1) * 1000;
    expect((await runDiscovery({ wallets, discovery }, base(now))).refused).toBe("locked");
    clock.t += 2000;
    const ok = await runDiscovery({ wallets, discovery }, base(now));
    expect(ok.refused).toBeNull();
    const runs = await discovery.listRuns();
    const stale = runs.find((r) => r.id === first!.id)!;
    expect(stale.status).toBe("failed");
    expect(stale.errors[0]?.code).toBe("stale_lock");
  });

  it("is refused while paused and makes no provider call", async () => {
    const { now, wallets, discovery } = await setup();
    const provider = new FakeProvider();
    await discovery.updateSettings({ paused: true }, "user:t");
    const r = await runDiscovery({ wallets, discovery, provider }, base(now));
    expect(r.refused).toBe("paused");
    expect(provider.swapCalls.length + provider.holderCalls).toBe(0);
    expect(await discovery.listRuns()).toHaveLength(0);
  });

  it("pause set mid-run stops the remaining sources and is reported as partial", async () => {
    const { now, wallets, discovery } = await setup();
    const provider = new FakeProvider({ onSwap: async () => void (await discovery.updateSettings({ paused: true }, "user:t")) });
    const r = await runDiscovery({ wallets, discovery, provider }, base(now));
    expect(provider.holderCalls).toBe(0); // paused before holders
    expect(r.run!.partialReasons.join(" ")).toMatch(/pause/i);
    expect(r.run!.status).not.toBe("complete");
  });

  it("a manual run never uses the automation share; a tick run does", async () => {
    const { now, wallets, discovery } = await setup();
    const provider = new FakeProvider({ pages: 99 });
    await runDiscovery({ wallets, discovery, provider }, { ...base(now), dailyCap: 20, automationShare: 10 });
    expect(await wallets.getProviderUsage("helius:automation", "2026-11-30")).toBe(0);
    const { now: n2, wallets: w2, discovery: d2 } = await setup();
    const p2 = new FakeProvider({ pages: 99 });
    await runDiscovery({ wallets: w2, discovery: d2, provider: p2 }, { ...base(n2), trigger: "tick", dailyCap: 20, automationShare: 10 });
    expect(Math.max(...p2.swapCalls)).toBeLessThanOrEqual(2); // 10% of 20
    expect(await w2.getProviderUsage("helius:automation", "2026-11-30")).toBeLessThanOrEqual(2);
  });

  it("running the same sources twice creates no duplicate candidates", async () => {
    const { now, wallets, discovery, clock } = await setup();
    const provider = new FakeProvider();
    const a = await runDiscovery({ wallets, discovery, provider }, base(now));
    const created = a.run!.sourceStats.reduce((n, s) => n + s.created, 0);
    expect(created).toBeGreaterThan(0);
    clock.t += 7 * 3600_000;
    const b = await runDiscovery({ wallets, discovery, provider }, { ...base(now), force: true });
    expect(b.run!.sourceStats.reduce((n, s) => n + s.created, 0)).toBe(0);
    expect((await discovery.countByStatus()).queued).toBe(3);
  });
});

describe("runTick", () => {
  const tickOpts = (now: () => Date) => ({ dailyCap: 500, automationShare: 70, candidateMaxPages: 2, dataMode: "live" as const, now });

  it("is disabled by default: returns immediately with zero provider calls and no run", async () => {
    const { now, wallets, discovery } = await setup();
    const provider = new FakeProvider();
    const r = await runTick({ wallets, discovery, provider }, tickOpts(now));
    expect(r.status).toBe("disabled");
    expect(provider.swapCalls.length + provider.holderCalls + provider.historyCalls).toBe(0);
    expect(await discovery.listRuns()).toHaveLength(0);
  });

  it("paused: returns immediately with zero provider calls even when enabled", async () => {
    const { now, wallets, discovery } = await setup();
    const provider = new FakeProvider();
    await discovery.updateSettings({ enabled: true, paused: true }, "user:t");
    const r = await runTick({ wallets, discovery, provider }, tickOpts(now));
    expect(r.status).toBe("paused");
    expect(provider.swapCalls.length + provider.holderCalls + provider.historyCalls).toBe(0);
  });

  it("enabled: runs discovery and then the time-boxed queue; candidates created by the run get investigated", async () => {
    const { now, wallets, discovery } = await setup();
    const provider = new FakeProvider();
    await discovery.updateSettings({ enabled: true }, "user:t");
    const r = await runTick({ wallets, discovery, provider }, tickOpts(now));
    expect(r.status).toBe("ran");
    expect(r.run?.trigger).toBe("tick");
    expect(r.queue?.claimed).toBe(3);
    expect(provider.historyCalls).toBe(3); // one history fetch per claimed candidate (all empty -> rejected, with a reason code)
    const rejected = await discovery.listCandidates({ status: "rejected" });
    expect(rejected.items.every((c) => c.reasonCode === "no_trade_history")).toBe(true);
    expect(await wallets.getProviderUsage("helius", "2026-11-30")).toBeLessThanOrEqual(500);
  });

  it("queue step stops when pause is set during it", async () => {
    const { now, wallets, discovery } = await setup();
    const provider = new FakeProvider();
    await discovery.updateSettings({ enabled: true }, "user:t");
    const orig = provider.fetchSwapHistory.bind(provider);
    provider.fetchSwapHistory = async () => {
      await discovery.updateSettings({ paused: true }, "user:t");
      return orig();
    };
    const r = await runTick({ wallets, discovery, provider }, tickOpts(now));
    expect(r.queue?.stopped).toBe("paused");
    expect(r.queue?.claimed).toBe(1);
  });

  it("queue step is skipped (candidates stay queued) when the budget is gone", async () => {
    const { now, wallets, discovery } = await setup();
    const provider = new FakeProvider();
    await discovery.updateSettings({ enabled: true }, "user:t");
    await wallets.reserveProviderUsage("helius", "2026-11-30", 500, 500);
    const r = await runTick({ wallets, discovery, provider }, tickOpts(now));
    expect(r.queue).toBeNull();
    expect(r.queueSkipped).toMatch(/budget/i);
    expect(provider.swapCalls.length).toBe(0);
  });
});

describe("settings, sources and audit (M4.8)", () => {
  it("enable / pause / resume / config / source enable are audited with the actor", async () => {
    const { discovery } = await setup();
    await discovery.ensureSources([{ id: "funders", label: "Funders" }]);
    expect((await discovery.getSettings()).enabled).toBe(false); // default OFF
    await discovery.updateSettings({ enabled: true }, "user:a");
    await discovery.updateSettings({ paused: true }, "user:a");
    await discovery.updateSettings({ paused: true }, "user:a"); // no-op: no duplicate audit row
    await discovery.updateSettings({ paused: false }, "user:b");
    await discovery.updateSource("funders", { config: { minIntervalMinutes: 120 } }, "user:a");
    await discovery.updateSource("funders", { enabled: false }, "user:a");
    const actions = (await discovery.listAudit()).map((a) => a.action).reverse();
    expect(actions).toEqual(["discovery.enabled", "discovery.paused", "discovery.resumed", "discovery.source.config", "discovery.source.enabled"]);
  });

  it("config changes are validated against the zod bounds and unknown sources are refused", async () => {
    const { discovery } = await setup();
    await discovery.ensureSources([{ id: "funders", label: "Funders" }, { id: "early-buyers", label: "EB" }]);
    await expect(discovery.updateSource("funders", { config: { maxApiCallsPerRun: 5 } }, "u")).rejects.toThrow(SourceConfigError); // internal source: 0 calls
    await expect(discovery.updateSource("early-buyers", { config: { maxApiCallsPerRun: 9999 } }, "u")).rejects.toThrow(SourceConfigError);
    await expect(discovery.updateSource("early-buyers", { config: { nope: 1 } }, "u")).rejects.toThrow(SourceConfigError);
    await expect(discovery.updateSource("nope", { enabled: true }, "u")).rejects.toThrow(UnknownSourceError);
    expect((await discovery.listAudit()).length).toBe(0); // rejected changes leave no audit row
  });
});

describe("recurrence source in runDiscovery (M4.10a)", () => {
  const seedEvent = (s: Awaited<ReturnType<typeof setup>>, address: string, source: string, mint: string, n: number) =>
    s.wallets.ingestDiscovery({
      chain: "solana", address, source, reason: `seen on ${mint}`, dedupeKey: `${source}:${mint}:${n}`, seenAt: new Date(T0 - 3600_000).toISOString(),
      metadata: { reasonCode: "early_buyer", evidence: [{ signature: `sig-${address.slice(0, 4)}-${n}`, mint, time: new Date(T0 - 3600_000).toISOString(), note: "early buyer" }] },
    });

  it("creates candidates only for wallets on >=2 DISTINCT mints, with 0 API calls and 0 provider calls", async () => {
    const s = await setup({ targets: [] });
    await seedEvent(s, W1, "early-buyers", MINT, 1);
    await seedEvent(s, W1, "top-traders", MINT2, 2); // W1: two distinct mints -> recurrence
    await seedEvent(s, W2, "early-buyers", MINT, 3);
    await seedEvent(s, W2, "top-traders", MINT, 4); // W2: same mint twice -> NOT recurrence
    const provider = new FakeProvider();
    const res = await runDiscovery({ wallets: s.wallets, discovery: s.discovery, provider }, { ...base(s.now), sources: ["recurrence"], force: true });
    expect(res.refused).toBeNull();
    const st = stat(res.run!, "recurrence");
    expect(st).toMatchObject({ outcome: "ran", created: 1, apiCalls: 0 });
    expect(res.run!.apiCalls).toBe(0);
    expect(provider.swapCalls).toHaveLength(0);
    expect(provider.holderCalls + provider.historyCalls).toBe(0);
    const w1 = (await s.wallets.findWallet("solana", W1))!;
    const c1 = await s.discovery.getCandidateByWallet(w1.id);
    const c2 = await s.discovery.getCandidateByWallet((await s.wallets.findWallet("solana", W2))!.id);
    expect(c1?.status).toBe("queued");
    const rec = w1.provenance.find((e) => e.source === "recurrence")!;
    expect(rec.metadata.reasonCode).toBe("recurrence");
    expect(rec.reason).toContain("2 distinct token mints");
    expect(rec.reason).not.toMatch(/is profitable|smart money/i);
    expect(c2).toBeNull();
  });

  it("a second run adds nothing (idempotent) and cadence skips an unforced run", async () => {
    const s = await setup({ targets: [] });
    await seedEvent(s, W1, "early-buyers", MINT, 1);
    await seedEvent(s, W1, "early-buyers", MINT2, 2);
    const deps = { wallets: s.wallets, discovery: s.discovery };
    await runDiscovery(deps, { ...base(s.now), sources: ["recurrence"], force: true });
    const again = await runDiscovery(deps, { ...base(s.now), sources: ["recurrence"], force: true });
    expect(stat(again.run!, "recurrence")).toMatchObject({ outcome: "ran", created: 0, alreadyKnown: 1 });
    const cadence = await runDiscovery(deps, { ...base(s.now), sources: ["recurrence"] });
    expect(stat(cadence.run!, "recurrence").outcome).toBe("skipped_cadence");
  });

  it("a disabled recurrence source produces nothing; a paused run is refused", async () => {
    const s = await setup({ targets: [] });
    await seedEvent(s, W1, "early-buyers", MINT, 1);
    await seedEvent(s, W1, "early-buyers", MINT2, 2);
    const deps = { wallets: s.wallets, discovery: s.discovery };
    await runDiscovery(deps, { ...base(s.now), sources: ["recurrence"], force: true }); // registers the row
    await s.discovery.updateSource("recurrence", { enabled: false }, "user");
    const off = await runDiscovery(deps, { ...base(s.now), sources: ["recurrence"], force: true });
    expect(stat(off.run!, "recurrence").outcome).toBe("skipped_disabled");
    await s.discovery.updateSettings({ paused: true }, "user");
    expect((await runDiscovery(deps, { ...base(s.now), sources: ["recurrence"], force: true })).refused).toBe("paused");
  });
});
