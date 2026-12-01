import { describe, expect, it } from "vitest";
import {
  MAX_ATTEMPTS,
  MemoryDiscoveryRepository,
  MemoryWalletRepository,
  ProviderError,
  QUALIFICATION_VERSION,
  evaluateQualification,
  processCandidate,
  processQueue,
  resolveQualificationRules,
  sanitizeError,
  type CandidateRecord,
  type TradeHistoryProvider,
} from "../src";

const L = "ABCDEFGHJKMNPQRSTUVWXYZ";
const addr = (n: number) => `9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYd${L[n]}`;
const mintOf = (n: number) => `TokenMint${L[n]}`.padEnd(44, "1");
const DAY = 86_400;
const T0 = Date.parse("2026-11-30T10:00:00Z");
const BASE_TS = Math.floor(T0 / 1000) - 20 * DAY;

const leg = (w: string, mint: string) => ({ userAccount: w, tokenAccount: "t", mint, rawTokenAmount: { tokenAmount: "100", decimals: 0 } });
const buy = (w: string, sig: string, ts: number, mint: string) => ({
  signature: sig, timestamp: ts, type: "SWAP", source: "JUPITER",
  events: { swap: { nativeInput: { account: w, amount: "1000000000" }, tokenOutputs: [leg(w, mint)] } },
});
/** `swaps` swaps spread over `tokens` mints and `days` distinct days. */
const history = (w: string, swaps: number, tokens: number, days: number) =>
  Array.from({ length: swaps }, (_, i) => buy(w, `${w.slice(0, 4)}-s${i}`, BASE_TS + (i % days) * DAY + i * 10, mintOf(i % tokens)));

interface Script { txs?: unknown[]; reachedEnd?: boolean; rateLimited?: boolean; throws?: unknown }
class FakeProvider implements TradeHistoryProvider {
  readonly id = "helius";
  calls = 0;
  pagesRequested: number[] = [];
  onCall?: () => void;
  constructor(private scripts: Record<string, Script> = {}, private fallback: Script = { txs: [] }) {}
  async fetchSwapHistory(address: string, opts: { maxPages: number }) {
    this.calls++;
    this.pagesRequested.push(opts.maxPages);
    this.onCall?.();
    const s = this.scripts[address] ?? this.fallback;
    if (s.throws) throw s.throws;
    return { transactions: s.txs ?? [], pagesFetched: 1, reachedEnd: s.reachedEnd ?? true, rateLimited: s.rateLimited ?? false };
  }
}

async function setup(opts: { clock?: { t: number } } = {}) {
  const clock = opts.clock ?? { t: T0 };
  const now = () => new Date(clock.t);
  const wallets = new MemoryWalletRepository();
  const discovery = new MemoryDiscoveryRepository({ now, wallets });
  const scoreCalls: unknown[] = [];
  const origRecordScore = wallets.recordScore.bind(wallets);
  wallets.recordScore = async (...a) => { scoreCalls.push(a); return origRecordScore(...a); };
  const enqueue = async (n: number, priority = 50, source = "early-buyers"): Promise<CandidateRecord> => {
    const { walletId } = await wallets.ingestDiscovery({ chain: "solana", address: addr(n), source, reason: "r", dedupeKey: `k${n}` });
    const { candidate } = await discovery.createCandidate({ walletId, reasonCode: "early_buyer", reason: "Early buyer", priority, priorityVersion: "prio-1", actor: "system:test" });
    return discovery.transitionCandidate(candidate.id, "queued", { actor: "system:test", expectedFrom: "new" });
  };
  return { clock, now, wallets, discovery, scoreCalls, enqueue };
}
const run = (s: Awaited<ReturnType<typeof setup>>, provider: TradeHistoryProvider, o: Partial<Parameters<typeof processQueue>[1]> = {}) =>
  processQueue({ wallets: s.wallets, discovery: s.discovery, provider }, { dailyCap: 500, now: s.now, ...o });

describe("qualification rules qual-1 (pure)", () => {
  it("defaults: >=10 swaps, >=3 distinct tokens, >=3 active days; boundaries are inclusive", () => {
    const base = { totalSwaps: 10, distinctTokens: 3, activeDays: 3, historyComplete: true };
    expect(evaluateQualification(base).passed).toBe(true);
    expect(evaluateQualification({ ...base, totalSwaps: 9 }).passed).toBe(false);
    expect(evaluateQualification({ ...base, distinctTokens: 2 }).passed).toBe(false);
    expect(evaluateQualification({ ...base, activeDays: 2 }).passed).toBe(false);
  });

  it("reject codes: complete+zero -> no_trade_history; complete+low -> insufficient_activity; partial+anything-failing -> insufficient_observed_data", () => {
    const f = { distinctTokens: 0, activeDays: 0 };
    expect(evaluateQualification({ ...f, totalSwaps: 0, historyComplete: true }).rejectCode).toBe("no_trade_history");
    expect(evaluateQualification({ distinctTokens: 1, activeDays: 1, totalSwaps: 4, historyComplete: true }).rejectCode).toBe("insufficient_activity");
    expect(evaluateQualification({ ...f, totalSwaps: 0, historyComplete: false }).rejectCode).toBe("insufficient_observed_data");
    expect(evaluateQualification({ distinctTokens: 1, activeDays: 1, totalSwaps: 4, historyComplete: false }).rejectCode).toBe("insufficient_observed_data");
  });

  it("summary carries metric values and coverage; partial is labelled and never called weak", () => {
    const partialFail = evaluateQualification({ totalSwaps: 4, distinctTokens: 1, activeDays: 1, historyComplete: false, pagesFetched: 2 });
    expect(partialFail.summary).toContain("swaps 4 (need >= 10)");
    expect(partialFail.summary).toContain("PARTIAL");
    expect(partialFail.summary).toContain("does not mean the wallet is weak");
    const partialPass = evaluateQualification({ totalSwaps: 12, distinctTokens: 4, activeDays: 5, historyComplete: false, pagesFetched: 2 });
    expect(partialPass.passed).toBe(true);
    expect(partialPass.summary).toContain("PARTIAL");
    expect(partialPass.summary).toContain("not a score");
  });

  it("is deterministic and configurable within hard bounds (strict)", () => {
    const i = { totalSwaps: 20, distinctTokens: 5, activeDays: 6, historyComplete: true };
    expect(evaluateQualification(i)).toEqual(evaluateQualification(i));
    expect(evaluateQualification({ ...i, totalSwaps: 20 }, { minSwaps: 25 }).passed).toBe(false);
    expect(resolveQualificationRules({ minSwaps: 15 })).toEqual({ minSwaps: 15, minDistinctTokens: 3, minActiveDays: 3 });
    expect(() => resolveQualificationRules({ minSwaps: 0 })).toThrow();
    expect(() => resolveQualificationRules({ minSwaps: 5000 })).toThrow();
    expect(() => resolveQualificationRules({ nope: 1 })).toThrow();
  });
});

describe("processQueue: qualification outcomes", () => {
  it("qualified: reason with metric values + coverage, qual version, auto tags, API usage recorded, NO score written", async () => {
    const s = await setup();
    const c = await s.enqueue(1);
    const p = new FakeProvider({ [addr(1)]: { txs: history(addr(1), 12, 4, 4) } });
    const sum = await run(s, p);
    expect(sum).toMatchObject({ claimed: 1, qualified: 1, rejected: 0, stopped: "empty", apiCalls: 1 });
    const after = (await s.discovery.getCandidate(c.id))!;
    expect(after).toMatchObject({ status: "qualified", qualificationVersion: QUALIFICATION_VERSION, attempts: 1, leaseUntil: null });
    expect(after.reason).toContain("Preliminary screen passed");
    expect(after.reason).toContain("swaps 12");
    expect(after.reason).toContain("not a score");
    const w = (await s.wallets.getWallet(c.walletId))!;
    expect(w.tags).toEqual(expect.arrayContaining([{ tag: "candidate:qualified", origin: "auto" }, { tag: "src:early-buyers", origin: "auto" }]));
    expect(w.metricsSnapshots[0]).toMatchObject({ coverage: { historyComplete: true } }); // full metrics + coverage stay on the wallet
    expect(w.scoreHistory).toHaveLength(0);
    expect(s.scoreCalls).toHaveLength(0);
    expect(await s.wallets.getProviderUsage("helius", "2026-11-30")).toBe(1);
  });

  it("rejected: no_trade_history (complete, empty) and insufficient_activity (complete, below thresholds)", async () => {
    const s = await setup();
    const a = await s.enqueue(1);
    const b = await s.enqueue(2);
    const p = new FakeProvider({ [addr(2)]: { txs: history(addr(2), 4, 1, 1) } }, { txs: [] });
    await run(s, p);
    expect(await s.discovery.getCandidate(a.id)).toMatchObject({ status: "rejected", reasonCode: "no_trade_history", qualificationVersion: "qual-1" });
    const rb = (await s.discovery.getCandidate(b.id))!;
    expect(rb).toMatchObject({ status: "rejected", reasonCode: "insufficient_activity" });
    expect(rb.reason).toContain("swaps 4 (need >= 10)");
  });

  it("partial history below the thresholds -> insufficient_observed_data (never 'weak'); partial but passing -> qualified, labelled PARTIAL", async () => {
    const s = await setup();
    const a = await s.enqueue(1, 60);
    const b = await s.enqueue(2, 50);
    const p = new FakeProvider({ [addr(1)]: { txs: history(addr(1), 4, 1, 1), reachedEnd: false }, [addr(2)]: { txs: history(addr(2), 12, 4, 4), reachedEnd: false } });
    await run(s, p);
    const ra = (await s.discovery.getCandidate(a.id))!;
    expect(ra).toMatchObject({ status: "rejected", reasonCode: "insufficient_observed_data" });
    expect(ra.reason).toContain("PARTIAL");
    const rb = (await s.discovery.getCandidate(b.id))!;
    expect(rb.status).toBe("qualified");
    expect(rb.reason).toContain("PARTIAL");
  });

  it("claims the highest priority first and respects max", async () => {
    const s = await setup();
    const lo = await s.enqueue(1, 10);
    const hi = await s.enqueue(2, 90);
    const p = new FakeProvider({}, { txs: history(addr(2), 12, 4, 4) });
    const sum = await run(s, p, { max: 1 });
    expect(sum).toMatchObject({ claimed: 1, stopped: "max" });
    expect(sum.results[0]!.candidateId).toBe(hi.id);
    expect((await s.discovery.getCandidate(lo.id))!.status).toBe("queued");
  });

  it("never writes a score, whatever the outcome", async () => {
    const s = await setup();
    for (let n = 1; n <= 3; n++) await s.enqueue(n);
    await run(s, new FakeProvider({ [addr(1)]: { txs: history(addr(1), 12, 4, 4) } }), { max: 10 });
    expect(s.scoreCalls).toHaveLength(0);
    expect((await s.wallets.stats()).scored).toBe(0);
  });
});

describe("processQueue: stored snapshots, wallet re-check, chain", () => {
  it("a fresh snapshot (<6h) is reused with ZERO API calls; a stale one is refetched", async () => {
    const s = await setup();
    const c = await s.enqueue(1);
    const p = new FakeProvider({ [addr(1)]: { txs: history(addr(1), 12, 4, 4) } });
    await run(s, p);
    expect(p.calls).toBe(1);

    // manual re-evaluation (user action) -> processCandidate reuses the stored snapshot
    const inv = await s.discovery.transitionCandidate(c.id, "investigating", { actor: "user" });
    s.clock.t += 3_600_000; // 1h later: still fresh
    const r = await processCandidate({ wallets: s.wallets, discovery: s.discovery, provider: p }, inv, { dailyCap: 500, now: s.now });
    expect(r).toMatchObject({ outcome: "qualified", usedStoredSnapshot: true, apiCalls: 0 });
    expect(p.calls).toBe(1);

    const inv2 = await s.discovery.transitionCandidate(c.id, "investigating", { actor: "user" });
    s.clock.t += 7 * 3_600_000; // stale now
    const r2 = await processCandidate({ wallets: s.wallets, discovery: s.discovery, provider: p }, inv2, { dailyCap: 500, now: s.now });
    expect(r2).toMatchObject({ usedStoredSnapshot: false, apiCalls: 1 });
    expect(p.calls).toBe(2);
  });

  it("per-wallet 60s refresh cooldown (a user just refreshed): uses the stored snapshot instead of failing", async () => {
    const s = await setup();
    const c = await s.enqueue(1);
    const p = new FakeProvider({ [addr(1)]: { txs: history(addr(1), 12, 4, 4) } });
    await run(s, p); // snapshot captured now
    const inv = await s.discovery.transitionCandidate(c.id, "investigating", { actor: "user" });
    s.clock.t += 30_000;
    const r = await processCandidate({ wallets: s.wallets, discovery: s.discovery, provider: p }, inv, { dailyCap: 500, now: s.now, snapshotFreshMs: 1000 });
    expect(r).toMatchObject({ outcome: "qualified", usedStoredSnapshot: true });
    expect(p.calls).toBe(1);
  });

  it("wallet excluded after queuing -> candidate archived (wallet_excluded), no provider call", async () => {
    const s = await setup();
    const c = await s.enqueue(1);
    await s.wallets.setStatus(c.walletId, "excluded", "test");
    const p = new FakeProvider();
    const sum = await run(s, p);
    expect(sum.archived).toBe(1);
    expect(await s.discovery.getCandidate(c.id)).toMatchObject({ status: "archived", reasonCode: "wallet_excluded" });
    expect(p.calls).toBe(0);
    expect((await s.wallets.getWallet(c.walletId))!.status).toBe("excluded"); // wallet untouched
  });

  it("non-Solana wallet: rejected insufficient_observed_data without a provider call", async () => {
    const s = await setup();
    const { walletId } = await s.wallets.ingestDiscovery({ chain: "base", address: "0x" + "a".repeat(40), source: "seed:x", reason: "r", dedupeKey: "k" });
    const { candidate } = await s.discovery.createCandidate({ walletId, reasonCode: "seed_list", reason: "seed", priority: 50, actor: "system:test" });
    await s.discovery.transitionCandidate(candidate.id, "queued", { actor: "system:test" });
    const p = new FakeProvider();
    await run(s, p);
    expect(await s.discovery.getCandidate(candidate.id)).toMatchObject({ status: "rejected", reasonCode: "insufficient_observed_data" });
    expect(p.calls).toBe(0);
  });

  it("processCandidate ignores a candidate that is not investigating", async () => {
    const s = await setup();
    const c = await s.enqueue(1);
    const r = await processCandidate({ wallets: s.wallets, discovery: s.discovery, provider: new FakeProvider() }, c, { dailyCap: 500, now: s.now });
    expect(r.outcome).toBe("skipped");
  });
});

describe("processQueue: failure classes", () => {
  it("rate limit: the candidate is requeued with backoff and the batch STOPS (other candidates untouched, attempts not burned)", async () => {
    const s = await setup();
    const hi = await s.enqueue(1, 90);
    const lo = await s.enqueue(2, 10);
    const p = new FakeProvider({ [addr(1)]: { txs: history(addr(1), 5, 2, 2), rateLimited: true } });
    const sum = await run(s, p, { max: 10 });
    expect(sum).toMatchObject({ claimed: 1, retryScheduled: 1, stopped: "rate_limited" });
    const a = (await s.discovery.getCandidate(hi.id))!;
    expect(a).toMatchObject({ status: "queued", attempts: 1, reasonCode: "retry_scheduled" });
    expect(Date.parse(a.nextAttemptAt!) - T0).toBe(5 * 60_000);
    expect(await s.discovery.getCandidate(lo.id)).toMatchObject({ status: "queued", attempts: 0 });
    expect(p.calls).toBe(1);
  });

  it("HTTP 429 from the provider behaves like a rate limit", async () => {
    const s = await setup();
    const c = await s.enqueue(1);
    const sum = await run(s, new FakeProvider({}, { throws: new ProviderError("slow down", 429) }));
    expect(sum.stopped).toBe("rate_limited");
    expect((await s.discovery.getCandidate(c.id))!.status).toBe("queued");
  });

  it("401/403: run stops, the attempt is NOT counted, it waits 1h (no call burned every tick), and the API key is never stored", async () => {
    const s = await setup();
    const c = await s.enqueue(1);
    const p = new FakeProvider({}, { throws: new ProviderError("Helius rejected the API key", 401) });
    const sum = await run(s, p);
    expect(sum).toMatchObject({ claimed: 1, deferred: 1, stopped: "auth_error" });
    const after = (await s.discovery.getCandidate(c.id))!;
    expect(after).toMatchObject({ status: "queued", attempts: 0 });
    expect(after.nextAttemptAt).not.toBeNull();
    expect(Date.parse(after.nextAttemptAt!) - T0).toBeGreaterThan(50 * 60_000); // injected clock, not Date.now()
    expect(after.lastError).toContain("rejected the API key");
  });

  it("network / 5xx: retry 5m -> 30m -> 2h, then rejected + retry_exhausted (separate code, D5)", async () => {
    const s = await setup();
    const c = await s.enqueue(1);
    const p = new FakeProvider({}, { throws: new Error("fetch failed") });
    const delays: number[] = [];
    for (let i = 0; i < 3; i++) {
      const sum = await run(s, p);
      expect(sum.retryScheduled).toBe(1);
      const cur = (await s.discovery.getCandidate(c.id))!;
      delays.push(Date.parse(cur.nextAttemptAt!) - s.clock.t);
      expect(cur).toMatchObject({ status: "queued", attempts: i + 1 });
      s.clock.t = Date.parse(cur.nextAttemptAt!); // wait it out
    }
    expect(delays).toEqual([5 * 60_000, 30 * 60_000, 120 * 60_000]);
    const last = await run(s, p);
    expect(last.retryExhausted).toBe(1);
    expect(await s.discovery.getCandidate(c.id)).toMatchObject({ status: "rejected", reasonCode: "retry_exhausted", attempts: MAX_ATTEMPTS + 1 });
    expect((await s.discovery.getCandidate(c.id))!.lastError).toContain("fetch failed");
  });

  it("a candidate in backoff is not claimed before nextAttemptAt", async () => {
    const s = await setup();
    await s.enqueue(1);
    const p = new FakeProvider({}, { throws: new Error("boom") });
    await run(s, p);
    const again = await run(s, p); // clock unchanged -> still in backoff
    expect(again).toMatchObject({ claimed: 0, stopped: "empty" });
    expect(p.calls).toBe(1);
  });

  it("daily budget exhausted: stays queued, attempt NOT counted, zero provider calls, batch stops", async () => {
    const s = await setup();
    const c = await s.enqueue(1);
    await s.wallets.addProviderUsage("helius", "2026-11-30", 500);
    const p = new FakeProvider();
    const sum = await run(s, p, { dailyCap: 500 });
    expect(sum).toMatchObject({ deferred: 1, stopped: "daily_budget", apiCalls: 0 });
    expect(p.calls).toBe(0);
    const after = (await s.discovery.getCandidate(c.id))!;
    expect(after).toMatchObject({ status: "queued", attempts: 0 });
    expect(after.nextAttemptAt).toBe("2026-12-01T00:00:00.000Z");
  });

  it("pages are capped by SMIA_CANDIDATE_MAX_PAGES (default 2, max 10) and by the remaining daily budget", async () => {
    const s = await setup();
    await s.enqueue(1);
    await s.enqueue(2);
    await s.enqueue(3);
    const p = new FakeProvider({}, { txs: history(addr(1), 12, 4, 4) });
    await run(s, p, { max: 1 });
    await run(s, p, { max: 1, maxPages: 99 });
    await s.wallets.addProviderUsage("helius", "2026-11-30", 497); // 2 used so far +497 = 499 of 500 -> 1 left
    await run(s, p, { max: 1, maxPages: 5 });
    expect(p.pagesRequested).toEqual([2, 10, 1]);
  });

  it("unexpected errors are isolated per candidate and never crash the batch", async () => {
    const s = await setup();
    const a = await s.enqueue(1, 90);
    const b = await s.enqueue(2, 10);
    const orig = s.wallets.getWallet.bind(s.wallets);
    s.wallets.getWallet = async (id: string) => { if (id === a.walletId) throw new Error("storage hiccup"); return orig(id); };
    const sum = await run(s, new FakeProvider({}, { txs: history(addr(2), 12, 4, 4) }), { max: 10 });
    expect(sum.claimed).toBe(2);
    expect((await s.discovery.getCandidate(a.id))!).toMatchObject({ status: "queued", reasonCode: "retry_scheduled" });
    expect((await s.discovery.getCandidate(b.id))!.status).toBe("qualified");
  });

  it("stops BEFORE claiming when the time budget is used up", async () => {
    const s = await setup();
    for (let n = 1; n <= 3; n++) await s.enqueue(n);
    const p = new FakeProvider({}, { txs: history(addr(1), 12, 4, 4) });
    p.onCall = () => { s.clock.t += 30_000; };
    const sum = await run(s, p, { max: 10, timeBudgetMs: 25_000 });
    expect(sum).toMatchObject({ claimed: 1, stopped: "time_budget" });
    expect((await s.discovery.countByStatus()).queued).toBe(2);
  });

  it("expired leases are released back to the queue before claiming", async () => {
    const s = await setup();
    const c = await s.enqueue(1);
    await s.discovery.claimCandidates({ limit: 1, leaseSeconds: 60, now: new Date(T0 - 3_600_000).toISOString() });
    expect((await s.discovery.getCandidate(c.id))!.status).toBe("investigating");
    const sum = await run(s, new FakeProvider({}, { txs: history(addr(1), 12, 4, 4) }));
    expect(sum.leasesReleased).toBe(1);
    expect((await s.discovery.getCandidate(c.id))!.status).toBe("qualified");
  });
});

describe("sanitizeError", () => {
  it("strips URLs and api-key fragments", () => {
    const msg = sanitizeError(new Error("GET https://api.helius.xyz/v0/addresses/abc/transactions?api-key=SECRET123&x=1 failed"));
    expect(msg).not.toContain("SECRET123");
    expect(msg).not.toContain("helius.xyz");
    expect(sanitizeError("api_key=ABC failed")).not.toContain("ABC");
  });
});

describe("saved qualification rules (M4.9i)", () => {
  const strong = (w: string) => ({ txs: history(w, 4, 2, 2) }); // 4 swaps / 2 tokens / 2 days: fails qual-1 defaults

  it("rejects bad values (0, 1000+, text, unknown keys) and audits a valid save; round-trips", async () => {
    const s = await setup();
    for (const bad of [{ minSwaps: 0 }, { minSwaps: 1001 }, { minActiveDays: 366 }, { minSwaps: "9" }, { other: 1 }]) {
      await expect(s.discovery.updateSettings({ qualification: bad as never }, "user")).rejects.toThrow(/Invalid qualification rules/);
    }
    expect((await s.discovery.getSettings()).qualification).toEqual({});
    await s.discovery.updateSettings({ qualification: { minSwaps: 4, minDistinctTokens: 2, minActiveDays: 2 } }, "user");
    expect((await s.discovery.getSettings()).qualification).toEqual({ minSwaps: 4, minDistinctTokens: 2, minActiveDays: 2 });
    const audit = await s.discovery.listAudit();
    expect(audit.some((a) => a.action === "discovery.qualification.config" && a.actor === "user")).toBe(true);
  });

  it("processQueue uses the saved rules for the NEXT run only; earlier decisions are untouched", async () => {
    const s = await setup();
    const a = await s.enqueue(1);
    const p = new FakeProvider({ [addr(1)]: strong(addr(1)), [addr(2)]: strong(addr(2)) });
    await run(s, p);
    expect((await s.discovery.getCandidate(a.id))?.status).toBe("rejected"); // default qual-1

    await s.discovery.updateSettings({ qualification: { minSwaps: 4, minDistinctTokens: 2, minActiveDays: 2 } }, "user");
    const b = await s.enqueue(2);
    await run(s, p);
    expect((await s.discovery.getCandidate(b.id))?.status).toBe("qualified"); // saved rules
    expect((await s.discovery.getCandidate(a.id))?.status).toBe("rejected"); // not re-evaluated
  });
});
