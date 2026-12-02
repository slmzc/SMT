import { describe, expect, it } from "vitest";
import {
  MemoryDiscoveryRepository, MemoryEarlyBuyerRepository, MemoryExtractionProgressRepository, MemoryWalletRepository,
  ProviderError, TokenScanRefusedError,
  advanceExtractionProgress, derivePricePerToken, extractEarlyBuyerObservations, extractionLimitsSchema, mergeEarlyBuyer,
  planEarlyBuyerReconcile, recordExtractionFailure, runEarlyBuyerExtraction,
  type EarlyBuyerObservation, type RawHistoryPage, type StoredEarlyBuyer, type TokenActivityProvider, type TokenSwapEvent,
} from "../src";

const MINT = "TokenMintTarget1111111111111111111111111111";
const SOL = "So11111111111111111111111111111111111111112";
const W1 = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const W2 = "DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK";
const W3 = "5ZWj7a1f8tWkjBESHKgrLmXshuXxqeY9SYcfbshpAqPG";
const W4 = "6bTmXn3c2vQ5oE8yLr4uHq9sAj7dKf1wZp2GxCiN8VtM";
const W5 = "7cUnYo4d3wR6pF9zMs5vIr0tBk8eLg2xAq3HyDjO9WuN";
const W6 = "8dVoZp5e4xS7qG0aNt6wJs1uCl9fMh3yBr4IzEkP0XvO";
const T0 = 1_795_000_000;
const NOW = "2026-12-02T10:00:00.000Z";
const id = { tokenId: "t1", chain: "solana" as const, mint: MINT };

// --- price -------------------------------------------------------------------------------------------------------------
describe("SMR-M5 per-buy price (calculated, never guessed)", () => {
  it("is quote / token amount for SOL and USD quotes", () => {
    expect(derivePricePerToken(100, 1.5, "SOL")).toBeCloseTo(0.015, 10);
    expect(derivePricePerToken(4, 2, "USD")).toBe(0.5);
  });
  it("is null for unpriced quotes and missing/zero/non-finite amounts", () => {
    expect(derivePricePerToken(100, 1.5, "OTHER")).toBeNull();
    expect(derivePricePerToken(100, 1.5, null)).toBeNull();
    expect(derivePricePerToken(null, 1.5, "SOL")).toBeNull();
    expect(derivePricePerToken(100, null, "SOL")).toBeNull();
    expect(derivePricePerToken(0, 1.5, "SOL")).toBeNull();
    expect(derivePricePerToken(100, 0, "SOL")).toBeNull();
    expect(derivePricePerToken(Number.NaN, 1, "SOL")).toBeNull();
    expect(derivePricePerToken(Number.POSITIVE_INFINITY, 1, "SOL")).toBeNull();
  });
  it("is attached to extracted observations and keeps each quote kind separate", () => {
    const mk = (wallet: string, minute: number, quoteKind: "SOL" | "USD" | "OTHER"): TokenSwapEvent => ({
      wallet, side: "buy", tokenMint: MINT, tokenAmount: 10, quoteMint: SOL, quoteAmount: 5, quoteKind,
      blockTime: new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString(), signature: `${wallet}-${minute}`, source: "JUPITER",
    });
    const r = extractEarlyBuyerObservations([mk("A", 1, "SOL"), mk("B", 2, "USD"), mk("C", 3, "OTHER")], { tokenId: "t1", mint: MINT, provider: "helius", launchReached: true, observedAt: NOW });
    expect(r.observations.map((o) => [o.walletAddress, o.quoteKind, o.pricePerToken])).toEqual([["A", "SOL", 0.5], ["B", "USD", 0.5], ["C", "OTHER", null]]);
  });
});

const obs = (over: Partial<EarlyBuyerObservation> = {}): EarlyBuyerObservation => ({
  tokenId: "t1", chain: "solana", mint: MINT, walletAddress: "A", rank: 1, excluded: false, tag: null, tagLabel: null,
  firstBuyAt: "2026-12-01T00:10:00.000Z", signature: "s1", side: "buy", tokenAmount: 10, quoteAmount: 5, quoteKind: "SOL", pricePerToken: 0.5,
  dexSource: "JUPITER", provider: "helius", launchReached: false, observedAt: NOW, ...over,
});

describe("SMR-M5 merge with prices", () => {
  it("fills a missing price for the SAME evidence (row stored before prices existed)", () => {
    const { row, change } = mergeEarlyBuyer(obs({ pricePerToken: null }), obs());
    expect(change).toBe("updated");
    expect(row.pricePerToken).toBe(0.5);
  });
  it("never copies a price from different evidence", () => {
    const { row, change } = mergeEarlyBuyer(obs({ pricePerToken: null }), obs({ signature: "other", firstBuyAt: "2026-12-01T00:20:00.000Z" }));
    expect(row.pricePerToken).toBeNull();
    expect(change).toBe("unchanged");
  });
  it("an earlier buy replaces the evidence including its price", () => {
    const { row } = mergeEarlyBuyer(obs(), obs({ signature: "earlier", firstBuyAt: "2026-12-01T00:01:00.000Z", pricePerToken: 0.1 }));
    expect([row.signature, row.pricePerToken]).toEqual(["earlier", 0.1]);
  });
});

// --- reconcile (pure) --------------------------------------------------------------------------------------------------
const stored = (wallet: string, minute: number, over: Partial<StoredEarlyBuyer> = {}): StoredEarlyBuyer => ({
  ...obs({ walletAddress: wallet, signature: `${wallet}-${minute}`, firstBuyAt: new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString(), rank: null }), id: `id-${wallet}`, ...over,
});

describe("SMR-M5 reconcile plan", () => {
  it("re-ranks the combined set chronologically", () => {
    const plan = planEarlyBuyerReconcile([stored("C", 3, { rank: 1 }), stored("A", 1, { rank: 2 }), stored("B", 2, { rank: 3 })], { firstActivityAt: null, launchReached: false });
    expect(plan.ranks.sort((a, b) => a.rank - b.rank)).toEqual([{ id: "id-A", rank: 1 }, { id: "id-B", rank: 2 }, { id: "id-C", rank: 3 }]);
    expect(plan).toMatchObject({ ranked: 3, dropped: 0 });
  });
  it("lists only rows whose rank changes", () => {
    const plan = planEarlyBuyerReconcile([stored("A", 1, { rank: 1 }), stored("B", 2, { rank: 2 })], { firstActivityAt: null, launchReached: false });
    expect(plan.ranks).toEqual([]);
  });
  it("applies top-N to the combined set and reports what is dropped", () => {
    const plan = planEarlyBuyerReconcile([stored("A", 1, { rank: 1 }), stored("B", 2, { rank: 2 }), stored("C", 3, { rank: 3 })], { settings: { topN: 2 }, firstActivityAt: null, launchReached: false });
    expect(plan.dropIds).toEqual(["id-C"]);
    expect(plan.dropped).toBe(1);
  });
  it("applies the time window relative to the earliest known activity", () => {
    const plan = planEarlyBuyerReconcile([stored("A", 1, { rank: 1 }), stored("B", 20, { rank: 2 })], { settings: { windowMinutes: 5 }, firstActivityAt: new Date(Date.UTC(2026, 11, 1, 0, 0)).toISOString(), launchReached: false });
    expect(plan.dropIds).toEqual(["id-B"]);
  });
  it("leaves excluded/tagged rows alone and ranks around them", () => {
    const plan = planEarlyBuyerReconcile([stored("POOL", 0, { excluded: true, tag: "pool", tagLabel: "Raydium", rank: null }), stored("A", 1, { rank: 5 })], { firstActivityAt: null, launchReached: false });
    expect(plan.ranks).toEqual([{ id: "id-A", rank: 1 }]);
    expect(plan.dropIds).toEqual([]);
  });
  it("marks rows launch-reached only when asked, never rows that are dropped", () => {
    const rows = [stored("A", 1, { rank: 1 }), stored("B", 2, { rank: 2 })];
    expect(planEarlyBuyerReconcile(rows, { firstActivityAt: null, launchReached: false }).markLaunchReachedIds).toEqual([]);
    expect(planEarlyBuyerReconcile(rows, { settings: { topN: 1 }, firstActivityAt: null, launchReached: true }).markLaunchReachedIds).toEqual(["id-A"]);
  });
});

// --- progress state machine (pure) -------------------------------------------------------------------------------------
const limits = extractionLimitsSchema.parse({});
const run = (o: Partial<Parameters<typeof advanceExtractionProgress>[2]> = {}) => ({
  pagesFetched: 1, transactions: 100, reachedEnd: false, rateLimited: false, nextCursor: "sigX", firstActivityAt: "2026-12-01T00:00:00.000Z", ...o,
});

describe("SMR-M5 extraction progress", () => {
  it("validates limits and defaults to 30 total pages", () => {
    expect(limits).toEqual({ maxPagesTotal: 30, maxConsecutiveFailures: 3 });
    expect(extractionLimitsSchema.safeParse({ maxPagesTotal: 0 }).success).toBe(false);
    expect(extractionLimitsSchema.safeParse({ maxPagesTotal: 201 }).success).toBe(false);
    expect(extractionLimitsSchema.safeParse({ maxPagesPerRun: 51 }).success).toBe(false);
  });
  it("stays in_progress with the provider cursor after a partial run", () => {
    const p = advanceExtractionProgress(null, id, run(), limits, NOW);
    expect(p).toMatchObject({ status: "in_progress", cursor: "sigX", pagesFetchedTotal: 1, transactionsTotal: 100, runs: 1, launchReached: false, stopReason: null });
  });
  it("accumulates across runs and keeps the earliest activity", () => {
    const p1 = advanceExtractionProgress(null, id, run({ firstActivityAt: "2026-12-01T00:10:00.000Z" }), limits, NOW);
    const p2 = advanceExtractionProgress(p1, id, run({ nextCursor: "sigY", firstActivityAt: "2026-12-01T00:00:00.000Z" }), limits, NOW);
    expect(p2).toMatchObject({ pagesFetchedTotal: 2, transactionsTotal: 200, runs: 2, cursor: "sigY", firstActivityAt: "2026-12-01T00:00:00.000Z" });
  });
  it("is complete (launch reached, no cursor) only when the provider confirmed the end", () => {
    const p = advanceExtractionProgress(null, id, run({ reachedEnd: true, nextCursor: null }), limits, NOW);
    expect(p).toMatchObject({ status: "complete", cursor: null, launchReached: true });
  });
  it("a rate-limited run that fetched nothing keeps the cursor and counts a no-progress run", () => {
    const p1 = advanceExtractionProgress(null, id, run(), limits, NOW);
    const p2 = advanceExtractionProgress(p1, id, run({ pagesFetched: 0, transactions: 0, rateLimited: true, nextCursor: undefined }), limits, NOW);
    expect(p2).toMatchObject({ status: "in_progress", cursor: "sigX", consecutiveFailures: 1 });
  });
  it("a run that fetches a page resets the no-progress counter", () => {
    let p = advanceExtractionProgress(null, id, run({ pagesFetched: 0, rateLimited: true, nextCursor: undefined }), limits, NOW);
    expect(p.consecutiveFailures).toBe(1);
    p = advanceExtractionProgress(p, id, run(), limits, NOW);
    expect(p.consecutiveFailures).toBe(0);
  });
  it("is parked as failed after repeated no-progress runs", () => {
    let p = advanceExtractionProgress(null, id, run(), limits, NOW);
    for (let i = 0; i < 3; i++) p = advanceExtractionProgress(p, id, run({ pagesFetched: 0, rateLimited: true, nextCursor: undefined }), limits, NOW);
    expect(p.status).toBe("failed");
    expect(p.stopReason).toMatch(/No progress in 3/);
    expect(p.launchReached).toBe(false);
  });
  it("is capped (not complete) at the total page limit and says launch was not reached", () => {
    const p = advanceExtractionProgress(null, id, run({ pagesFetched: 30 }), limits, NOW);
    expect(p).toMatchObject({ status: "capped", launchReached: false });
    expect(p.stopReason).toMatch(/launch was not reached/);
  });
  it("is capped when the provider offers no cursor after fetching", () => {
    const p = advanceExtractionProgress(null, id, run({ nextCursor: null }), limits, NOW);
    expect(p).toMatchObject({ status: "capped", cursor: null });
  });
  it("records a thrown failure, keeps the cursor and parks after the limit", () => {
    const p1 = advanceExtractionProgress(null, id, run(), limits, NOW);
    const f1 = recordExtractionFailure(p1, id, "boom", limits, NOW);
    expect(f1).toMatchObject({ status: "in_progress", cursor: "sigX", consecutiveFailures: 1, lastError: "boom", pagesFetchedTotal: 1 });
    const f3 = recordExtractionFailure(recordExtractionFailure(f1, id, "boom", limits, NOW), id, "boom", limits, NOW);
    expect(f3.status).toBe("failed");
  });
});

// --- end-to-end resumable extraction with a paging fake provider --------------------------------------------------------
const tokLeg = (wallet: string, rawAmt: string) => ({ userAccount: wallet, tokenAccount: `ta-${wallet.slice(0, 4)}`, mint: MINT, rawTokenAmount: { tokenAmount: rawAmt, decimals: 6 } });
/** idx = chronological index (0 = oldest). Buy of 1 token for (idx+1) SOL, so the calculated price equals idx+1. */
const buyTx = (idx: number, wallet: string) => ({
  signature: `sig-${idx}`, timestamp: T0 + idx * 60, type: "SWAP", source: "JUPITER",
  events: { swap: { nativeInput: { account: wallet, amount: String((idx + 1) * 1_000_000_000) }, tokenOutputs: [tokLeg(wallet, "1000000")] } },
});
// oldest -> newest
const SEQUENCE = [W1, W2, W1, W3, W4, W2, W5, W6];

class PagingProvider implements TokenActivityProvider {
  readonly id = "helius";
  calls: { before: string | undefined; maxPages: number }[] = [];
  /** call numbers (1-based) that are rate-limited / throw */
  rateLimitCalls = new Set<number>();
  throwCalls = new Set<number>();
  constructor(private readonly pageSize = 3, private readonly seq: string[] = SEQUENCE) {}

  async fetchTokenSwapHistory(_mint: string, opts: { maxPages: number; before?: string }): Promise<RawHistoryPage> {
    this.calls.push({ before: opts.before, maxPages: opts.maxPages });
    const n = this.calls.length;
    if (this.throwCalls.has(n)) throw new ProviderError("Could not reach Helius (network error or timeout).");
    if (this.rateLimitCalls.has(n)) return { transactions: [], pagesFetched: 0, reachedEnd: false, rateLimited: true, nextCursor: opts.before ?? null };
    const newestFirst = this.seq.map((w, i) => buyTx(i, w)).reverse();
    let start = opts.before ? newestFirst.findIndex((t) => t.signature === opts.before) + 1 : 0;
    const transactions: unknown[] = [];
    let pages = 0, reachedEnd = false, cursor: string | undefined = opts.before;
    while (pages < opts.maxPages) {
      const page = newestFirst.slice(start, start + this.pageSize);
      pages++;
      transactions.push(...page);
      start += page.length;
      if (page.length < this.pageSize) { reachedEnd = true; break; }
      cursor = page[page.length - 1]!.signature;
    }
    return { transactions, pagesFetched: pages, reachedEnd, rateLimited: false, nextCursor: reachedEnd ? null : (cursor ?? null) };
  }
}

function setup(provider = new PagingProvider()) {
  const deps = { wallets: new MemoryWalletRepository(), discovery: new MemoryDiscoveryRepository(), provider, earlyBuyers: new MemoryEarlyBuyerRepository(), progress: new MemoryExtractionProgressRepository() };
  const step = (extra: Partial<Parameters<typeof runEarlyBuyerExtraction>[1]> = {}) =>
    runEarlyBuyerExtraction(deps, { ...id, dailyCap: 1000, ingest: { dataMode: "live" }, now: () => new Date(NOW), ...extra });
  return { deps, step };
}

describe("SMR-M5 resumable extraction (end to end)", () => {
  it("continues from the saved cursor, never refetches fetched pages, and ends with correct chronological ranks", async () => {
    const { deps, step } = setup();
    const r1 = await step({ limits: { maxPagesPerRun: 1 } });
    expect(r1.resumed).toBe(false);
    expect(r1.progress).toMatchObject({ status: "in_progress", cursor: "sig-5", pagesFetchedTotal: 1 });
    expect((await deps.earlyBuyers.listForToken("t1")).map((b) => [b.walletAddress, b.rank, b.launchReached])).toEqual([[W2, 1, false], [W5, 2, false], [W6, 3, false]]);

    const r2 = await step({ limits: { maxPagesPerRun: 1 } });
    expect(r2.resumed).toBe(true);
    expect(r2.progress).toMatchObject({ status: "in_progress", cursor: "sig-2", pagesFetchedTotal: 2, runs: 2 });
    // older buyers found by run 2 displace later ones in the ranking
    expect((await deps.earlyBuyers.listForToken("t1")).map((b) => [b.walletAddress, b.rank])).toEqual([[W1, 1], [W3, 2], [W4, 3], [W2, 4], [W5, 5], [W6, 6]]);

    const r3 = await step({ limits: { maxPagesPerRun: 1 } });
    expect(r3.progress).toMatchObject({ status: "complete", cursor: null, launchReached: true, pagesFetchedTotal: 3, runs: 3 });
    expect(deps.provider.calls.map((c) => c.before)).toEqual([undefined, "sig-5", "sig-2"]);

    const final = await deps.earlyBuyers.listForToken("t1");
    expect(final.map((b) => [b.walletAddress, b.rank, b.launchReached])).toEqual([[W1, 1, true], [W2, 2, true], [W3, 3, true], [W4, 4, true], [W5, 5, true], [W6, 6, true]]);
    // one row per wallet; the EARLIEST observed buy wins (W2 first bought at idx 1, again at idx 5)
    expect(final.find((b) => b.walletAddress === W2)).toMatchObject({ signature: "sig-1", pricePerToken: 2, quoteKind: "SOL" });
    expect(final.find((b) => b.walletAddress === W1)).toMatchObject({ signature: "sig-0", pricePerToken: 1 });
    expect(await deps.earlyBuyers.countForToken("t1")).toEqual({ ranked: 6, excluded: 0 });
  });

  it("a resumed run is bounded by the remaining total page budget", async () => {
    const { deps, step } = setup();
    await step({ limits: { maxPagesPerRun: 2, maxPagesTotal: 3 } });
    await step({ limits: { maxPagesPerRun: 2, maxPagesTotal: 3 } });
    expect(deps.provider.calls.map((c) => c.maxPages)).toEqual([2, 1]);
  });

  it("is capped at the total page limit, labelled partial, and not fetched further", async () => {
    const { deps, step } = setup();
    await step({ limits: { maxPagesPerRun: 1, maxPagesTotal: 2 } });
    const r2 = await step({ limits: { maxPagesPerRun: 1, maxPagesTotal: 2 } });
    expect(r2.progress).toMatchObject({ status: "capped", launchReached: false });
    expect(r2.progress.stopReason).toMatch(/Page limit reached/);
    expect((await deps.earlyBuyers.listForToken("t1")).every((b) => !b.launchReached)).toBe(true);
    expect(deps.provider.calls).toHaveLength(2);
  });

  it("parks an extraction whose total limit was lowered below what is already fetched, without calling the provider", async () => {
    const { deps, step } = setup();
    await step({ limits: { maxPagesPerRun: 2, maxPagesTotal: 5 } });
    const r = await step({ limits: { maxPagesTotal: 1 } });
    expect(r.report).toBeNull();
    expect(r.progress.status).toBe("capped");
    expect(deps.provider.calls).toHaveLength(1);
  });

  it("a rate-limited run keeps the cursor and the next run continues; repeated no-progress parks it", async () => {
    const p = new PagingProvider();
    p.rateLimitCalls = new Set([2, 3]);
    const { deps, step } = setup(p);
    await step({ limits: { maxPagesPerRun: 1, maxConsecutiveFailures: 2 } });
    const limited = await step({ limits: { maxPagesPerRun: 1, maxConsecutiveFailures: 2 } });
    expect(limited.progress).toMatchObject({ status: "in_progress", cursor: "sig-5", consecutiveFailures: 1 });
    const parked = await step({ limits: { maxPagesPerRun: 1, maxConsecutiveFailures: 2 } });
    expect(parked.progress).toMatchObject({ status: "failed", cursor: "sig-5" });
    expect(parked.progress.stopReason).toMatch(/No progress/);
    expect(await deps.progress.listResumable(5)).toEqual([]); // parked extractions are not auto-resumed
  });

  it("a provider error is recorded, rethrown and retried from the same cursor", async () => {
    const p = new PagingProvider();
    p.throwCalls = new Set([2]);
    const { deps, step } = setup(p);
    await step({ limits: { maxPagesPerRun: 1 } });
    await expect(step({ limits: { maxPagesPerRun: 1 } })).rejects.toThrow(ProviderError);
    expect(await deps.progress.get("t1")).toMatchObject({ status: "in_progress", cursor: "sig-5", consecutiveFailures: 1, lastError: "Could not reach Helius (network error or timeout)." });
    const retry = await step({ limits: { maxPagesPerRun: 1 } });
    expect(retry.progress).toMatchObject({ cursor: "sig-2", consecutiveFailures: 0, lastError: null });
    expect(deps.provider.calls.map((c) => c.before)).toEqual([undefined, "sig-5", "sig-5"]);
  });

  it("a budget refusal makes no provider call and does not count as a failed run", async () => {
    const { deps, step } = setup();
    await step({ limits: { maxPagesPerRun: 1 } });
    const before = await deps.progress.get("t1");
    await expect(step({ dailyCap: 1 })).rejects.toThrow(TokenScanRefusedError); // 1 page already used today
    expect(await deps.progress.get("t1")).toEqual(before);
    expect(deps.provider.calls).toHaveLength(1);
  });

  it("a finished extraction is re-extracted from the newest transaction and stays idempotent", async () => {
    const { deps, step } = setup();
    await step({ limits: { maxPagesPerRun: 5 } });
    expect((await deps.progress.get("t1"))!.status).toBe("complete");
    const again = await step({ limits: { maxPagesPerRun: 5 } });
    expect(again.resumed).toBe(false);
    expect(again.progress.runs).toBe(1);
    expect(deps.provider.calls.map((c) => c.before)).toEqual([undefined, undefined]);
    expect(await deps.earlyBuyers.countForToken("t1")).toEqual({ ranked: 6, excluded: 0 });
  });

  it("top-N is applied to the combined set across runs (older buyers displace newer ones)", async () => {
    const { deps, step } = setup();
    const o = { settings: { topN: 2 }, limits: { maxPagesPerRun: 1 } };
    await step(o); await step(o);
    expect((await deps.earlyBuyers.listForToken("t1")).map((b) => b.walletAddress)).toEqual([W1, W3]);
    const last = await step(o);
    expect((await deps.earlyBuyers.listForToken("t1")).map((b) => [b.walletAddress, b.rank])).toEqual([[W1, 1], [W2, 2]]);
    expect(last.reconciled.dropped).toBeGreaterThanOrEqual(0);
    expect(await deps.earlyBuyers.countForToken("t1")).toEqual({ ranked: 2, excluded: 0 });
  });

  it("the time window is anchored to the earliest activity found across runs", async () => {
    const { deps, step } = setup();
    const o = { settings: { windowMinutes: 3 }, limits: { maxPagesPerRun: 1 } };
    await step(o); await step(o); await step(o);
    // first activity = idx 0; window = idx 0..3 -> W1 (0), W2 (1), W3 (3); W4 (4) and later fall outside
    expect((await deps.earlyBuyers.listForToken("t1")).map((b) => [b.walletAddress, b.rank])).toEqual([[W1, 1], [W2, 2], [W3, 3]]);
  });

  it("without a provider cursor a partial run is capped (old behaviour), never silently 'complete'", async () => {
    const p = new PagingProvider();
    const orig = p.fetchTokenSwapHistory.bind(p);
    p.fetchTokenSwapHistory = async (m, o) => ({ ...(await orig(m, o)), nextCursor: undefined });
    const { step } = setup(p);
    const r = await step({ limits: { maxPagesPerRun: 1 } });
    expect(r.progress).toMatchObject({ status: "capped", launchReached: false });
  });
});
