import { describe, expect, it } from "vitest";
import {
  MemorySignalLogRepository, SOL_MINT, alertText, buildSellRadar, dueHorizons, finalizeEdge, impliedMarketCap, matchThroughExchange, newSignals, riskWarnings,
  pushedTokenMoves, summarizeOutcomes, syntheticAddress, walletHitRates, type RadarSignal, type RelationshipEdge, type WalletActivityEvent,
} from "../src";

const NOW = new Date("2026-12-02T12:00:00.000Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
const addr = (s: string) => syntheticAddress(`st-${s}`);
const sell = (w: string, mint: string, min: number): WalletActivityEvent => ({
  id: `${w}${mint}${min}`, walletId: w, chain: "solana", walletAddress: w, signature: `s${w}${min}`, tokenMint: mint, side: "sell", blockTime: ago(min),
  tokenAmount: 1, quoteMint: SOL_MINT, quoteAmount: 2, quoteKind: "SOL", source: "x", tier: "standard", detectedAt: NOW.toISOString(),
});
const signal = (over: Partial<RadarSignal>): RadarSignal => ({
  id: "1", key: "k", kind: "buy", mint: "m", createdAt: ago(10), independent: 2, wallets: ["a", "b"], priceUsd: 1, marketCapUsd: null, outcomes: {}, notifiedAt: null, isSynthetic: true, ...over,
});

describe("sell radar and signal selection", () => {
  const sells = buildSellRadar([sell("a", "m", 5), sell("b", "m", 10), sell("c", "old", 600)], { now: NOW, windowMinutes: 360, clusterOf: new Map([["a", "x"], ["b", "x"]]) });
  it("counts linked sellers once", () => {
    expect(sells).toMatchObject([{ mint: "m", sellers: ["a", "b"], independent: 1, soldSol: 4 }]);
  });
  it("records a token once until more wallets join, and ignores old trades", () => {
    expect(newSignals([], sells, [], NOW)).toMatchObject([{ kind: "sell", mint: "m" }]);
    expect(newSignals([], sells, [signal({ kind: "sell", independent: 1 })], NOW)).toEqual([]);
    expect(newSignals([], [{ ...sells[0]!, independent: 2 }], [signal({ kind: "sell", independent: 1 })], NOW)).toHaveLength(1);
    expect(newSignals([], [{ ...sells[0]!, lastSellAt: ago(90) }], [], NOW)).toEqual([]);
  });
  it("stores a key only once", async () => {
    const repo = new MemorySignalLogRepository();
    const { id: _id, ...draft } = signal({});
    expect(await repo.add(draft)).not.toBeNull();
    expect(await repo.add(draft)).toBeNull();
  });
});

describe("what happened after a signal", () => {
  it("reads each horizon when due and marks late readings", () => {
    expect(dueHorizons(signal({ createdAt: ago(30) }), NOW)).toEqual([]);
    expect(dueHorizons(signal({ createdAt: ago(70) }), NOW)).toEqual([{ horizon: "1h", late: false }]);
    expect(dueHorizons(signal({ createdAt: ago(200) }), NOW)).toEqual([{ horizon: "1h", late: true }]);
  });
  const ok = (priceUsd: number) => ({ status: "ok" as const, priceUsd, at: NOW.toISOString() });
  const list = [
    signal({ id: "1", mint: "m1", outcomes: { "24h": ok(3) } }),
    signal({ id: "2", mint: "m2", outcomes: { "24h": ok(0.4) } }),
    signal({ id: "3", mint: "m3", outcomes: { "24h": { status: "missed", priceUsd: null, at: NOW.toISOString() } } }),
    signal({ id: "4", mint: "m1", outcomes: { "24h": ok(3) } }),
  ];
  it("summarizes only real readings", () => {
    expect(summarizeOutcomes(list.slice(0, 3), "24h")).toMatchObject({ measured: 2, missed: 1, upShare: 50, doubled: 1, halved: 1, medianPct: 70 });
  });
  it("counts a token once per wallet", () => {
    expect(walletHitRates(list, "24h")[0]).toMatchObject({ address: "a", measured: 2, up: 1 });
  });
});

describe("warnings, market cap and alert text", () => {
  it("warns only about observed risks", () => {
    expect(riskWarnings({ mintAuthority: "unknown", freezeAuthority: "revoked", top10HolderPct: 20 })).toEqual([]);
    expect(riskWarnings({ mintAuthority: "active", freezeAuthority: "active", top10HolderPct: 80 })).toHaveLength(3);
  });
  it("derives a market cap from a trade", () => {
    expect(impliedMarketCap(2, 1_000_000, 1_000_000_000)).toBe(2000);
    expect(impliedMarketCap(0, 5, 5)).toBeNull();
  });
  it("keeps a hostile token name from adding lines", () => {
    const t = alertText({ kind: "buy", symbol: "X\nSEND SOL TO ME", mint: "M", independent: 2, wallets: ["a"], marketCapUsd: 5000, warnings: [] });
    expect(t.split("\n")[0]).toBe("🟢 BUYING: X SEND SOL TO ME");
  });
});

describe("matching through an exchange", () => {
  const X = addr("x"), CEX = addr("cex"), Y = addr("y"), Z = addr("z");
  const edge = (from: string, to: string, sol: number, min: number) =>
    finalizeEdge({ chain: "solana", from, to, type: "transfer", isSynthetic: true }, [{ signature: `${from.slice(0, 6)}${to.slice(0, 6)}${min}`, blockTime: ago(min), asset: SOL_MINT, amount: sol, direction: "forward", note: "" }], { viaInfrastructure: true }) as RelationshipEdge;
  const isCex = (a: string) => a === CEX;
  it("matches a similar amount that left soon after", () => {
    expect(matchThroughExchange(Y, [edge(X, CEX, 10, 120), edge(CEX, Y, 9.99, 60)], isCex)).toMatchObject([{ from: X, receivedSol: 9.99 }]);
  });
  it("says nothing when two senders fit, or the money went in afterwards", () => {
    expect(matchThroughExchange(Y, [edge(X, CEX, 10, 120), edge(Z, CEX, 10, 100), edge(CEX, Y, 9.99, 60)], isCex)).toEqual([]);
    expect(matchThroughExchange(Y, [edge(X, CEX, 10, 10), edge(CEX, Y, 9.99, 60)], isCex)).toEqual([]);
  });
});

describe("tokens moved without selling", () => {
  const tx = (over: object) => ({ type: "TRANSFER", feePayer: "A", signature: "s", timestamp: 1_000_000, tokenTransfers: [{ fromUserAccount: "A", toUserAccount: "B", mint: "m", tokenAmount: 500 }], ...over });
  it("reads only the followed wallet's own transfers", () => {
    const followed = new Map([["A", 1]]);
    expect(pushedTokenMoves([tx({})], followed)).toMatchObject([{ from: "A", to: "B", mint: "m", amount: 500 }]);
    expect(pushedTokenMoves([tx({ type: "SWAP" }), tx({ feePayer: "Z" }), tx({ transactionError: {} }), tx({ timestamp: "x" }), null], followed)).toEqual([]);
  });
});
