import { describe, expect, it } from "vitest";
import { MemoryEarlyBuyerRepository, buildEntityIndex, earlyBuyerSettingsSchema, extractEarlyBuyerObservations, scanToken, type TokenSwapEvent } from "../src";

const MINT = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const RAYDIUM = "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8";
const ev = (wallet: string, minute: number, side: "buy" | "sell" = "buy", sig = `${wallet}-${minute}-${side}`): TokenSwapEvent => ({
  wallet, side, tokenMint: MINT, tokenAmount: 100, quoteMint: "So11111111111111111111111111111111111111112", quoteAmount: 1.5, quoteKind: "SOL",
  blockTime: new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString(), signature: sig, source: "RAYDIUM",
});
const base = { tokenId: "t1", mint: MINT, provider: "helius", launchReached: true, observedAt: "2026-12-01T10:00:00Z" };

describe("SMR-M5 early-buyer extraction", () => {
  it("keeps the first buy per wallet in chronological order and ranks from 1", () => {
    const r = extractEarlyBuyerObservations([ev("B", 5), ev("A", 1), ev("C", 7), ev("A", 2, "sell")], base);
    expect(r.observations.map((o) => [o.walletAddress, o.rank])).toEqual([["A", 1], ["B", 2], ["C", 3]]);
    expect(r.observations[0]!.signature).toBe("A-1-buy");
    expect(r.label).toBe("Early buyers");
  });
  it("sell-only wallets are not buyers", () => {
    expect(extractEarlyBuyerObservations([ev("S", 1, "sell")], base).observations).toHaveLength(0);
  });
  it("applies top-N and counts what was capped", () => {
    const r = extractEarlyBuyerObservations([ev("A", 1), ev("B", 2), ev("C", 3)], { ...base, settings: { topN: 2 } });
    expect(r.observations).toHaveLength(2);
    expect(r.cappedByTopN).toBe(1);
  });
  it("applies a time window relative to the first observed activity", () => {
    const r = extractEarlyBuyerObservations([ev("A", 0), ev("B", 10), ev("C", 90)], { ...base, settings: { windowMinutes: 30 } });
    expect(r.observations.map((o) => o.walletAddress)).toEqual(["A", "B"]);
    expect(r.outsideWindow).toBe(1);
  });
  it("tags known pools/programs as excluded and does not rank them", () => {
    const r = extractEarlyBuyerObservations([ev(RAYDIUM, 0), ev("A", 1)], base);
    const pool = r.observations.find((o) => o.walletAddress === RAYDIUM)!;
    expect(pool).toMatchObject({ excluded: true, rank: null, tag: "pool", tagLabel: "Raydium AMM v4" });
    expect(r.observations.find((o) => o.walletAddress === "A")!.rank).toBe(1);
    expect(r.excludedCount).toBe(1);
  });
  it("tags a high-frequency address as heuristic, not as a known entity", () => {
    const evs = [ev("HF", 0, "buy", "s1"), ev("HF", 1, "buy", "s2"), ev("HF", 2, "buy", "s3"), ev("HF", 3, "buy", "s4"), ev("A", 4)];
    const r = extractEarlyBuyerObservations(evs, base);
    expect(r.observations.find((o) => o.walletAddress === "HF")).toMatchObject({ excluded: true, tag: "high_frequency" });
  });
  it("labels partial scans as earliest observed", () => {
    const r = extractEarlyBuyerObservations([ev("A", 1)], { ...base, launchReached: false });
    expect(r.label).toBe("Earliest observed (launch not reached)");
    expect(r.observations[0]!.launchReached).toBe(false);
  });
  it("uses user-registered entities", () => {
    const entities = buildEntityIndex([{ chain: "solana", address: "CEX1", kind: "exchange", label: "Some exchange", source: "user" }]);
    expect(extractEarlyBuyerObservations([ev("CEX1", 1)], { ...base, entities }).observations[0]).toMatchObject({ tag: "exchange", excluded: true });
  });
  it("validates settings bounds", () => {
    expect(earlyBuyerSettingsSchema.safeParse({ topN: 0 }).success).toBe(false);
    expect(earlyBuyerSettingsSchema.safeParse({ topN: 101 }).success).toBe(false);
    expect(earlyBuyerSettingsSchema.parse({})).toEqual({ topN: 20, windowMinutes: 0 });
  });
});

describe("SMR-M5 early-buyer repository (dedupe / resumable)", () => {
  it("is idempotent: re-running the same extraction changes nothing", async () => {
    const repo = new MemoryEarlyBuyerRepository();
    const rows = extractEarlyBuyerObservations([ev("A", 1), ev("B", 2)], base).observations;
    expect(await repo.upsertMany(rows)).toEqual({ inserted: 2, updated: 0, unchanged: 0 });
    expect(await repo.upsertMany(rows)).toEqual({ inserted: 0, updated: 0, unchanged: 2 });
    expect(await repo.countForToken("t1")).toEqual({ ranked: 2, excluded: 0 });
  });
  it("the same wallet is deduplicated across scans and keeps the EARLIEST buy", async () => {
    const repo = new MemoryEarlyBuyerRepository();
    await repo.upsertMany(extractEarlyBuyerObservations([ev("A", 10)], { ...base, launchReached: false }).observations);
    const second = extractEarlyBuyerObservations([ev("A", 3), ev("A", 10)], base).observations;
    expect(await repo.upsertMany(second)).toMatchObject({ updated: 1 });
    const list = await repo.listForToken("t1");
    expect(list).toHaveLength(1);
    expect(list[0]!.signature).toBe("A-3-buy");
  });
  it("a later scan does not replace earlier evidence but refreshes classification", async () => {
    const repo = new MemoryEarlyBuyerRepository();
    await repo.upsertMany(extractEarlyBuyerObservations([ev("A", 1), ev("B", 2)], { ...base, launchReached: false }).observations);
    const later = extractEarlyBuyerObservations([ev("Z", 0), ev("A", 1), ev("B", 2)], base).observations;
    await repo.upsertMany(later);
    const list = await repo.listForToken("t1");
    expect(list.map((r) => r.walletAddress)).toEqual(["Z", "A", "B"]);
    expect(list.find((r) => r.walletAddress === "A")!.launchReached).toBe(true);
  });
  it("lists excluded rows only on request and keeps tokens separate", async () => {
    const repo = new MemoryEarlyBuyerRepository();
    await repo.upsertMany(extractEarlyBuyerObservations([ev(RAYDIUM, 0), ev("A", 1)], base).observations);
    await repo.upsertMany(extractEarlyBuyerObservations([ev("A", 1)], { ...base, tokenId: "t2" }).observations);
    expect((await repo.listForToken("t1")).map((r) => r.walletAddress)).toEqual(["A"]);
    expect((await repo.listForToken("t1", { includeExcluded: true })).map((r) => r.walletAddress)).toEqual(["A", RAYDIUM]);
    expect(await repo.countForToken("t2")).toEqual({ ranked: 1, excluded: 0 });
  });
});
