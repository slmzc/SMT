import { describe, expect, it } from "vitest";
import { buildEntityIndex } from "../src/known-entities";
import { HARD_MAX, resolveLimits, sharedTokenEdges, traceRelationships, type TraceInput, type TraceLimits } from "../src/tracer";
import type { Trade } from "../src/analytics";
import { FakeProvider, addr, nativeTx, now } from "./helpers-trace";

const R = addr("R"), F = addr("F"), A = addr("A"), B = addr("B"), C = addr("C"), X = addr("X"), EX = addr("E");

const lim = (o: Partial<TraceLimits> = {}) => resolveLimits({ minEdgeCount: 1, minEdgeSol: 0.01, ...o }).limits;
const run = (provider: FakeProvider, o: Omit<Partial<TraceInput>, "limits"> & { limits?: Partial<TraceLimits> } = {}) =>
  traceRelationships({ chain: "solana", root: R, provider, entities: buildEntityIndex(), now, ...o, limits: lim(o.limits) });

const t = (sig: string, daysAgo: number, from: string, to: string, sol: number) => nativeTx({ sig, daysAgo, from, to, sol });

describe("resolveLimits", () => {
  it("defaults to 2 hops", () => expect(resolveLimits().limits.maxHops).toBe(2));
  it("3 hops needs explicit enabling", () => {
    const a = resolveLimits({ maxHops: 3 });
    expect(a.limits.maxHops).toBe(2);
    expect(a.notes.join(" ")).toMatch(/explicit/i);
    expect(resolveLimits({ maxHops: 3, allowDepth3: true }).limits.maxHops).toBe(3);
  });
  it("never exceeds 3 hops or the hard caps, and says so", () => {
    const r = resolveLimits({ maxHops: 9, allowDepth3: true, maxWallets: 9999, maxApiCalls: 9999, maxBranch: 99 });
    expect(r.limits.maxHops).toBe(3);
    expect(r.limits.maxWallets).toBe(HARD_MAX.wallets);
    expect(r.limits.maxApiCalls).toBe(HARD_MAX.apiCalls);
    expect(r.limits.maxBranch).toBe(HARD_MAX.branch);
    expect(r.notes.length).toBeGreaterThanOrEqual(3);
  });
  it("replaces junk with defaults", () => expect(resolveLimits({ maxWallets: Number.NaN }).limits.maxWallets).toBe(12));
});

describe("traceRelationships — evidence, funding, thresholds", () => {
  const provider = () =>
    new FakeProvider({
      [R]: { txs: [t("fund1", 60, F, R, 2), t("out1", 20, R, A, 0.5), t("out2", 10, R, A, 0.5), t("dust", 5, X, R, 0.0001)] },
    });

  it("every edge has traceable transaction evidence", async () => {
    const r = await run(provider(), { limits: { maxHops: 1 } });
    expect(r.edges.length).toBeGreaterThan(0);
    for (const e of r.edges) {
      expect(e.evidence.length).toBeGreaterThan(0);
      expect(e.evidenceCount).toBe(e.evidence.length);
      for (const ev of e.evidence) {
        expect(ev.signature).toBeTruthy();
        expect(Number.isNaN(Date.parse(ev.blockTime))).toBe(false);
        expect(ev.asset).toBeTruthy();
      }
    }
  });

  it("finds incoming/outgoing transfers with count, volume and timing", async () => {
    const r = await run(provider(), { limits: { maxHops: 1 } });
    const out = r.edges.find((e) => e.type === "transfer" && e.from === R && e.to === A)!;
    expect(out.evidenceCount).toBe(2);
    expect(out.totalSol).toBeCloseTo(1, 6);
    expect(out.firstSeen < out.lastSeen).toBe(true);
    expect(out.directed).toBe(true);
    expect(r.edges.find((e) => e.type === "transfer" && e.from === F && e.to === R)).toBeTruthy();
  });

  it("ignores dust transfers", async () => {
    const r = await run(provider(), { limits: { maxHops: 1 } });
    expect(r.edges.find((e) => e.from === X || e.to === X)).toBeUndefined();
    expect(r.coverage[0]!.dustIgnored).toBe(1);
  });

  it("reports the first funding source as FIRST only when history is complete", async () => {
    const r = await run(provider(), { limits: { maxHops: 1 } });
    expect(r.funding).toHaveLength(1);
    expect(r.funding[0]).toMatchObject({ wallet: R, funder: F, signature: "fund1", isFirstEver: true });
    const f = r.edges.find((e) => e.type === "funding")!;
    expect(f.from).toBe(F);
    expect(f.caveat).toMatch(/not proof of common ownership/i);
    expect(r.status).toBe("complete");
  });

  it("downgrades funding to 'earliest observed' when history is incomplete", async () => {
    const p = new FakeProvider({ [R]: { txs: [t("fund1", 60, F, R, 2)], reachedEnd: false } });
    const r = await run(p, { limits: { maxHops: 1 } });
    expect(r.funding[0]!.isFirstEver).toBe(false);
    expect(r.funding[0]!.note).toMatch(/not necessarily the first/i);
    expect(r.status).toBe("partial");
    expect(r.partialReasons.join(" ")).toMatch(/incomplete/i);
  });

  it("drops transfers older than the time window and marks history incomplete", async () => {
    const p = new FakeProvider({ [R]: { txs: [t("old", 400, F, R, 5), t("new", 5, R, A, 1)] } });
    const r = await run(p, { limits: { maxHops: 1, windowDays: 90 } });
    expect(r.edges.find((e) => e.from === F)).toBeUndefined();
    expect(r.coverage[0]!.windowTrimmed).toBe(true);
    expect(r.coverage[0]!.historyComplete).toBe(false);
    expect(r.funding).toHaveLength(0);
  });

  it("applies amount/frequency thresholds", async () => {
    const p = new FakeProvider({ [R]: { txs: [t("a", 5, R, A, 0.02), t("b", 4, R, B, 0.02), t("c", 3, R, B, 0.02), t("d", 2, R, B, 0.02)] } });
    const r = await run(p, { limits: { maxHops: 1, minEdgeSol: 1, minEdgeCount: 3 } });
    const transfers = r.edges.filter((e) => e.type === "transfer");
    expect(transfers.map((e) => e.to)).toEqual([B]); // A: 1 tiny transfer -> below threshold; B: 3 transfers -> kept
    expect(r.skipped.belowThreshold).toBe(1);
  });
});

describe("traceRelationships — bounds", () => {
  const graph = () =>
    new FakeProvider({
      [R]: { txs: [t("r1", 10, R, A, 1), t("r2", 9, R, B, 1)] },
      [A]: { txs: [t("r1", 10, R, A, 1), t("a1", 8, A, C, 1)] },
      [B]: { txs: [t("r2", 9, R, B, 1)] },
      [C]: { txs: [t("a1", 8, A, C, 1), t("c1", 7, C, X, 1)] },
    });

  it("1 hop fetches only the root", async () => {
    const p = graph();
    const r = await run(p, { limits: { maxHops: 1 } });
    expect([...p.calls.keys()]).toEqual([R]);
    expect(r.walletsExpanded).toBe(1);
  });

  it("2 hops fetch the neighbours but not their neighbours", async () => {
    const p = graph();
    await run(p, { limits: { maxHops: 2 } });
    expect(new Set(p.calls.keys())).toEqual(new Set([R, A, B]));
  });

  it("3 hops only when explicitly allowed", async () => {
    const denied = graph();
    await run(denied, { limits: { maxHops: 3 } });
    expect(denied.calls.has(C)).toBe(false);
    const allowed = graph();
    await run(allowed, { limits: { maxHops: 3, allowDepth3: true } });
    expect(allowed.calls.has(C)).toBe(true);
    expect(allowed.calls.has(X)).toBe(false); // never a 4th hop
  });

  it("cycles and repeated edges never cause a wallet to be fetched twice", async () => {
    const p = new FakeProvider({
      [R]: { txs: [t("1", 10, R, A, 1), t("2", 9, A, R, 1)] },
      [A]: { txs: [t("1", 10, R, A, 1), t("2", 9, A, R, 1), t("3", 8, A, B, 1)] },
      [B]: { txs: [t("3", 8, A, B, 1), t("4", 7, B, R, 1), t("4b", 6, B, A, 1)] },
    });
    const r = await run(p, { limits: { maxHops: 3, allowDepth3: true } });
    for (const n of p.calls.values()) expect(n).toBe(1);
    expect(r.skipped.alreadyVisited).toBeGreaterThan(0);
    // the same transaction seen from both wallets is stored once
    const e = r.edges.find((x) => x.type === "transfer" && x.from === R && x.to === A)!;
    expect(e.evidenceCount).toBe(1);
  });

  it("enforces the per-run API call cap and reports a partial result", async () => {
    const p = graph();
    const r = await run(p, { limits: { maxHops: 2, maxApiCalls: 2 } });
    expect(r.apiCalls).toBeLessThanOrEqual(2);
    expect(p.totalFetches).toBeLessThanOrEqual(2);
    expect(r.status).toBe("partial");
    expect(r.partialReasons.join(" ")).toMatch(/per-run API-call cap/);
  });

  it("enforces the daily budget even when the per-run cap is higher", async () => {
    const p = graph();
    const r = await run(p, { limits: { maxHops: 2, maxApiCalls: 15, apiCallsAvailable: 1 } });
    expect(r.apiCalls).toBe(1);
    expect(r.partialReasons.join(" ")).toMatch(/daily API budget/);
  });

  it("enforces the wallet cap and the per-wallet branch cap", async () => {
    const p = graph();
    const r = await run(p, { limits: { maxHops: 2, maxWallets: 2 } });
    expect(r.walletsExpanded).toBe(2);
    expect(r.partialReasons.join(" ")).toMatch(/wallet cap/);
    const p2 = graph();
    const r2 = await run(p2, { limits: { maxHops: 2, maxBranch: 1 } });
    expect(r2.walletsExpanded).toBe(2); // root + 1 neighbour
    expect(r2.partialReasons.join(" ")).toMatch(/branch cap/);
  });

  it("does not expand excluded wallets", async () => {
    const p = graph();
    const r = await run(p, { limits: { maxHops: 2 }, isExcluded: (a) => a === A });
    expect(p.calls.has(A)).toBe(false);
    expect(r.skipped.excluded).toBe(1);
    expect(r.edges.find((e) => e.from === R && e.to === A)).toBeTruthy(); // the observed edge is still recorded
  });
});

describe("traceRelationships — infrastructure, hubs, shared counterparties", () => {
  it("never expands known entities and cuts the confidence of their edges", async () => {
    const ent = buildEntityIndex([{ chain: "solana", address: EX, kind: "exchange", label: "Test Exchange", source: "manual" }]);
    const mk = (to: string) => new FakeProvider({ [R]: { txs: [t("1", 9, R, to, 5), t("2", 8, R, to, 5), t("3", 7, R, to, 5)] } });
    const p = mk(EX);
    const r = await run(p, { limits: { maxHops: 2 }, entities: ent });
    expect(p.calls.has(EX)).toBe(false);
    expect(r.skipped.infrastructure).toBe(1);
    const e = r.edges.find((x) => x.to === EX)!;
    expect(e.viaInfrastructure).toBe(true);
    const plain = (await run(mk(A), { limits: { maxHops: 1 } })).edges.find((x) => x.to === A)!;
    expect(e.confidence).toBeLessThan(plain.confidence);
    expect(r.nodes.find((n) => n.address === EX)).toMatchObject({ entityKind: "exchange", entityLabel: "Test Exchange" });
  });

  it("two wallets sharing a counterparty get an INFERENCE edge with evidence from both legs", async () => {
    const p = new FakeProvider({
      [R]: { txs: [t("r1", 10, R, A, 1), t("r2", 9, R, B, 1)] },
      [A]: { txs: [t("r1", 10, R, A, 1), t("a1", 8, X, A, 1)] },
      [B]: { txs: [t("r2", 9, R, B, 1), t("b1", 7, B, X, 1)] },
    });
    const r = await run(p, { limits: { maxHops: 2 } });
    const s = r.edges.find((e) => e.type === "shared_counterparty" && e.from === (A < B ? A : B) && e.to === (A < B ? B : A))!;
    expect(s).toBeTruthy();
    expect(s.basis).toBe("inference");
    expect(s.directed).toBe(false);
    expect(new Set(s.evidence.map((e) => e.direction))).toEqual(new Set(["from_leg", "to_leg"]));
    expect(s.evidence.every((e) => e.note === X)).toBe(true); // linked via the independent third party, not via the root R
    expect(s.caveat).toMatch(/not proof/i);
    const t1 = r.edges.find((e) => e.type === "transfer" && e.from === R && e.to === A)!;
    expect(s.confidence).toBeLessThan(t1.confidence + 0.5);
  });

  it("a shared exchange/router never produces a shared-counterparty edge", async () => {
    const ent = buildEntityIndex([{ chain: "solana", address: X, kind: "router", label: "Router", source: "manual" }]);
    const p = new FakeProvider({
      [R]: { txs: [t("r1", 10, R, A, 1), t("r2", 9, R, B, 1)] },
      [A]: { txs: [t("r1", 10, R, A, 1), t("a1", 8, X, A, 1)] },
      [B]: { txs: [t("r2", 9, R, B, 1), t("b1", 7, B, X, 1)] },
    });
    const r = await run(p, { limits: { maxHops: 2 }, entities: ent });
    expect(r.edges.some((e) => e.type === "shared_counterparty")).toBe(false);
  });

  it("detects hubs (seen by many traced wallets), does not expand them and does not link through them", async () => {
    const D = addr("D");
    const p = new FakeProvider({
      [R]: { txs: [t("r1", 10, R, A, 1), t("r2", 10, R, B, 1), t("r3", 10, R, C, 1)] },
      [A]: { txs: [t("r1", 10, R, A, 1), t("ax", 8, A, X, 1)] },
      [B]: { txs: [t("r2", 10, R, B, 1), t("bx", 8, B, X, 1)] },
      [C]: { txs: [t("r3", 10, R, C, 1), t("cx", 8, C, X, 1), t("cd", 8, C, D, 1)] },
    });
    const r = await run(p, { limits: { maxHops: 3, allowDepth3: true, hubThreshold: 3, maxBranch: 10 } });
    expect(r.hubs).toContain(X);
    expect(p.calls.has(X)).toBe(false);
    expect(r.edges.some((e) => e.type === "shared_counterparty")).toBe(false);
    expect(r.edges.filter((e) => e.to === X || e.from === X).every((e) => e.viaInfrastructure)).toBe(true);
  });
});

describe("traceRelationships — provider failures are visible", () => {
  it("a failing neighbour yields a partial result with the error listed", async () => {
    const p = new FakeProvider({ [R]: { txs: [t("r1", 10, R, A, 1)] }, [A]: { txs: [], fail: "Helius returned HTTP 500." } });
    const r = await run(p, { limits: { maxHops: 2 } });
    expect(r.status).toBe("partial");
    expect(r.errors.join(" ")).toMatch(/HTTP 500/);
    expect(r.coverage.find((c) => c.address === A)!.fetched).toBe(false);
  });
  it("a failing root yields status failed", async () => {
    const p = new FakeProvider({ [R]: { txs: [], fail: "Helius rejected the API key (check HELIUS_API_KEY)." } });
    const r = await run(p);
    expect(r.status).toBe("failed");
    expect(r.edges).toHaveLength(0);
  });
  it("rate limiting is reported and history is marked incomplete", async () => {
    const p = new FakeProvider({ [R]: { txs: [t("r1", 10, R, A, 1)], rateLimited: true, reachedEnd: false } });
    const r = await run(p, { limits: { maxHops: 1 } });
    expect(r.status).toBe("partial");
    expect(r.partialReasons.join(" ")).toMatch(/rate-limited/);
    expect(r.coverage[0]!.historyComplete).toBe(false);
  });
});

describe("sharedTokenEdges", () => {
  const tr = (sig: string, mint: string, day: number): Trade => ({
    signature: sig, blockTime: `2026-11-${String(day).padStart(2, "0")}T00:00:00.000Z`, source: "JUPITER", side: "buy",
    tokenMint: mint, tokenAmount: 10, quoteMint: "So11111111111111111111111111111111111111112", quoteAmount: 1, quoteKind: "SOL",
  });
  it("needs at least two shared tokens and is labelled inference with evidence from both wallets", () => {
    const m = new Map<string, Trade[]>([
      [A, [tr("a1", "M1", 3), tr("a2", "M2", 4), tr("a3", "M3", 5)]],
      [B, [tr("b1", "M1", 6), tr("b2", "M2", 7)]],
      [C, [tr("c1", "M1", 6)]],
    ]);
    const edges = sharedTokenEdges("solana", m);
    expect(edges).toHaveLength(1); // A~B only; C shares just one token
    const e = edges[0]!;
    expect(e.type).toBe("shared_token");
    expect(e.basis).toBe("inference");
    expect(e.evidenceCount).toBe(4);
    expect(e.confidence).toBeLessThanOrEqual(0.3);
  });
});
