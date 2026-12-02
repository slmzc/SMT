import { describe, expect, it } from "vitest";
import {
  MemoryWalletRepository, SUCCESSOR_TAG, activityStatus, findSuccessors, finalizeEdge, moneyFrontier, readMoneyWallet, syntheticAddress, traceMain,
  SOL_MINT, type RelationshipEdge,
} from "../src";

const addr = (s: string) => syntheticAddress(`mt-${s}`);
const A = addr("a"), B = addr("b"), C = addr("c"), D = addr("d"), E = addr("e");
const T = Date.parse("2026-11-10T12:00:00.000Z");
const iso = (h: number) => new Date(T + h * 3_600_000).toISOString();
const edge = (from: string, to: string, sol: number, h: number) =>
  finalizeEdge({ chain: "solana", from, to, type: "transfer", isSynthetic: true }, [{ signature: `s${from.slice(0, 6)}${to.slice(0, 6)}`, blockTime: iso(h), asset: SOL_MINT, amount: sol, direction: "forward", note: "" }], { viaInfrastructure: false }) as RelationshipEdge;

describe("main wallet up to three steps back", () => {
  const chain = [edge(E, D, 5, -4), edge(D, C, 5, -3), edge(C, B, 5, -2), edge(B, A, 5, -1)];
  it("follows pass-through wallets three steps and no further", () => {
    expect(traceMain(A, chain, { before: iso(0), isRelay: () => true })).toMatchObject({ main: D, path: [D, C, B, A] });
  });
  it("stops at a wallet that trades itself", () => {
    expect(traceMain(A, chain, { before: iso(0), isRelay: (x) => x !== C })!.main).toBe(C);
  });
  it("does not step back to money too small to be what was passed on", () => {
    expect(traceMain(A, [edge(C, B, 0.5, -2), edge(B, A, 5, -1)], { before: iso(0), isRelay: () => true })!.main).toBe(B);
  });
});

describe("has it stopped trading", () => {
  const now = new Date("2026-12-02T00:00:00.000Z");
  const times = ["2026-10-01", "2026-10-03", "2026-10-05"].map((d) => `${d}T00:00:00.000Z`);
  it("says quiet only as far as the history was read", () => {
    expect(activityStatus({ tradeTimes: times, readAt: "2026-12-01T00:00:00.000Z", now }).state).toBe("quiet");
    expect(activityStatus({ tradeTimes: times, readAt: "2026-10-06T00:00:00.000Z", now }).state).toBe("unchecked");
    expect(activityStatus({ tradeTimes: ["2026-11-30T00:00:00.000Z"], now }).state).toBe("active");
    expect(activityStatus({ tradeTimes: [], now }).state).toBe("unknown");
  });
  it("allows a wallet that always trades rarely its own rhythm", () => {
    const rare = ["2026-08-01", "2026-09-01", "2026-10-15"].map((d) => `${d}T00:00:00.000Z`);
    expect(activityStatus({ tradeTimes: rare, readAt: now.toISOString(), now }).state).toBe("active");
  });
});

describe("reading further along the money", () => {
  const NOW = new Date("2026-11-20T00:00:00.000Z");
  const page = (transactions: unknown[]) => ({ transactions, pagesFetched: 1, reachedEnd: true, rateLimited: false, nextCursor: null });
  const send = (from: string, to: string, sol: number, h: number) => ({ signature: `t${from.slice(0, 6)}${to.slice(0, 6)}`, timestamp: (T + h * 3_600_000) / 1000, type: "TRANSFER", nativeTransfers: [{ fromUserAccount: from, toUserAccount: to, amount: sol * 1e9 }] });
  const buy = (who: string, h: number) => ({
    signature: `b${who.slice(0, 6)}${h}`, type: "SWAP", source: "X", timestamp: (T + h * 3_600_000) / 1000, feePayer: who,
    events: { swap: { nativeInput: { account: who, amount: "1000000000" }, tokenOutputs: [{ userAccount: who, mint: addr("mint"), rawTokenAmount: { tokenAmount: "5000000", decimals: 6 } }] } },
  });
  const deps = (wallets: MemoryWalletRepository, transfers: Record<string, unknown[]>, swaps: Record<string, unknown[]>) => ({
    wallets, dailyCap: 100, now: () => NOW, synthetic: true,
    provider: { id: "p", fetchTransferHistory: async (a: string) => page(transfers[a] ?? []), fetchSwapHistory: async (a: string) => page(swaps[a] ?? []) },
  });

  it("asks for the unread pass-through wallet behind a buyer, once", async () => {
    const wallets = new MemoryWalletRepository();
    await wallets.upsertRelationships([edge(B, A, 5, -1)]);
    const buyers = [{ address: A, firstBuyAt: iso(0) }];
    expect(await moneyFrontier(wallets, buyers)).toEqual([B]);
    const d = deps(wallets, { [B]: [send(C, B, 5, -2)] }, {});
    expect(await readMoneyWallet(d, B, "t")).toBe(true);
    expect(await moneyFrontier(wallets, buyers)).toEqual([C]);
    expect(await readMoneyWallet({ ...d, dailyCap: 0 }, C, "t")).toBe(false);
  });

  it("follows the money of a quiet wallet through a pass-through to where it trades now", async () => {
    const wallets = new MemoryWalletRepository();
    await wallets.ingestDiscovery({ chain: "solana", address: A, source: "manual", reason: "t", dedupeKey: "x", seenAt: iso(0) });
    const transfers = { [A]: [send(A, B, 8, 2)], [B]: [send(A, B, 8, 2), send(B, C, 7.9, 3)], [C]: [send(B, C, 7.9, 3)] };
    const r = await findSuccessors(deps(wallets, transfers, { [A]: [buy(A, 0)], [C]: [buy(C, 5)] }), A);
    expect(r.found).toMatchObject([{ address: C, via: [B], sol: 8, traded: true }]);
    const c = await wallets.findWallet("solana", C);
    expect(c!.isMonitored).toBe(true);
    expect(c!.tags.map((t) => t.tag)).toContain(SUCCESSOR_TAG);
    expect((await wallets.findWallet("solana", B))!.isMonitored).toBe(false);
  });
});
