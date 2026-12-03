import { describe, expect, it } from "vitest";
import { MemoryWalletRepository } from "../src/memory-repository";
import { TRACE_COOLDOWN_MS, TraceRefusedError, runTrace } from "../src/trace-service";
import { EdgeWithoutEvidenceError, finalizeEdge } from "../src/relationships";
import { SOL_MINT } from "../src/analytics";
import { FakeProvider, NOW, addr, nativeTx } from "./helpers-trace";

const R = addr("R"), F = addr("F"), A = addr("A"), EXC = addr("Q");
const t = (sig: string, daysAgo: number, from: string, to: string, sol: number) => nativeTx({ sig, daysAgo, from, to, sol });
const history = () => ({ [R]: { txs: [t("f1", 60, F, R, 2), t("o1", 20, R, A, 1), t("o2", 10, R, A, 1)] }, [A]: { txs: [t("o1", 20, R, A, 1)] } });

async function setup() {
  const repo = new MemoryWalletRepository();
  const { walletId } = await repo.ingestDiscovery({ chain: "solana", address: R, source: "manual", reason: "test" });
  const wallet = (await repo.getWallet(walletId))!;
  return { repo, wallet };
}
const limits = { minEdgeCount: 1, minEdgeSol: 0.01 };

describe("runTrace (guards, persistence, audit)", () => {
  it("persists edges + evidence, records usage and an audit run", async () => {
    const { repo, wallet } = await setup();
    const p = new FakeProvider(history());
    const s = await runTrace(repo, p, wallet, { dailyCap: 100, limits, now: () => NOW });
    expect(s.edgesSaved).toBeGreaterThan(0);
    expect(s.evidenceAdded).toBeGreaterThan(0);
    const stored = await repo.listRelationships({ chain: "solana", address: R });
    expect(stored.length).toBe(s.result.edges.filter((e) => e.from === R || e.to === R).length);
    expect(stored.every((e) => e.evidence.length > 0)).toBe(true);
    expect(await repo.getProviderUsage("fake", "2026-11-29")).toBe(s.result.apiCalls);
    const runs = await repo.listTraceRuns({ walletId: wallet.id });
    expect(runs).toHaveLength(1);
    expect(runs[0]!.status).toBe("complete");
    expect(repo.audit.some((a) => a.action === "trace.run")).toBe(true);
  });

  it("is idempotent: a repeated scan adds no duplicate edges or evidence", async () => {
    const { repo, wallet } = await setup();
    await runTrace(repo, new FakeProvider(history()), wallet, { dailyCap: 100, limits, now: () => NOW });
    const before = await repo.listRelationships({ chain: "solana" });
    const later = () => new Date(NOW.getTime() + TRACE_COOLDOWN_MS + 1000);
    const again = await runTrace(repo, new FakeProvider(history()), wallet, { dailyCap: 100, limits, now: later });
    expect(again.evidenceAdded).toBe(0);
    const after = await repo.listRelationships({ chain: "solana" });
    expect(after.length).toBe(before.length);
    expect(after.map((e) => e.evidenceCount)).toEqual(before.map((e) => e.evidenceCount));
  });

  it("refuses a second trace inside the cooldown", async () => {
    const { repo, wallet } = await setup();
    const p = new FakeProvider(history());
    await runTrace(repo, p, wallet, { dailyCap: 100, limits, now: () => NOW });
    const fetches = p.totalFetches;
    await expect(runTrace(repo, p, wallet, { dailyCap: 100, limits, now: () => new Date(NOW.getTime() + 60_000) })).rejects.toBeInstanceOf(TraceRefusedError);
    expect(p.totalFetches).toBe(fetches); // no provider calls were made
  });

  it("refuses when the daily API budget is spent, before calling the provider", async () => {
    const { repo, wallet } = await setup();
    await repo.addProviderUsage("fake", "2026-11-29", 50);
    const p = new FakeProvider(history());
    await expect(runTrace(repo, p, wallet, { dailyCap: 50, limits, now: () => NOW })).rejects.toThrow(/Daily API budget/);
    expect(p.totalFetches).toBe(0);
  });

  it("never lets one run exceed what is left of the daily budget", async () => {
    const { repo, wallet } = await setup();
    await repo.addProviderUsage("fake", "2026-11-29", 9);
    const p = new FakeProvider(history());
    const s = await runTrace(repo, p, wallet, { dailyCap: 10, limits, now: () => NOW });
    expect(s.result.apiCalls).toBeLessThanOrEqual(1);
    expect(s.dailyUsed).toBeLessThanOrEqual(10);
    expect(s.result.status).toBe("partial");
  });

  it("refuses excluded wallets and chains the provider does not serve", async () => {
    const { repo, wallet } = await setup();
    await expect(runTrace(repo, new FakeProvider({}), { ...wallet, status: "excluded" }, { dailyCap: 10, now: () => NOW })).rejects.toThrow(/Excluded/);
    await expect(runTrace(repo, new FakeProvider({}), { ...wallet, chain: "base" }, { dailyCap: 10, now: () => NOW })).rejects.toThrow(/not available from this provider/);
  });

  it("skips excluded neighbours (stored status) during traversal", async () => {
    const { repo, wallet } = await setup();
    const { walletId } = await repo.ingestDiscovery({ chain: "solana", address: A, source: "manual", reason: "x" });
    await repo.setStatus(walletId, "excluded", "exchange-like");
    const p = new FakeProvider(history());
    const s = await runTrace(repo, p, wallet, { dailyCap: 100, limits, now: () => NOW });
    expect(p.calls.has(A)).toBe(false);
    expect(s.result.skipped.excluded).toBe(1);
  });

  it("uses user-added known entities (and audits the change)", async () => {
    const { repo, wallet } = await setup();
    await repo.upsertKnownEntity({ chain: "solana", address: A, kind: "exchange", label: "Test CEX", source: "manual" }, "tester");
    expect(repo.audit.some((a) => a.action === "entity.upsert" && a.actor === "tester")).toBe(true);
    const p = new FakeProvider(history());
    const s = await runTrace(repo, p, wallet, { dailyCap: 100, limits, now: () => NOW });
    expect(p.calls.has(A)).toBe(false);
    expect(s.result.edges.find((e) => e.to === A)!.viaInfrastructure).toBe(true);
  });

  it("a provider failure is recorded as a failed run, not thrown at the user", async () => {
    const { repo, wallet } = await setup();
    const s = await runTrace(repo, new FakeProvider({ [R]: { txs: [], fail: "Helius returned HTTP 500." } }), wallet, { dailyCap: 100, now: () => NOW });
    expect(s.result.status).toBe("failed");
    const [run] = await repo.listTraceRuns({ walletId: wallet.id });
    expect(run!.status).toBe("failed");
    expect(run!.errors.join(" ")).toMatch(/HTTP 500/);
    expect(await repo.getProviderUsage("fake", "2026-11-29")).toBeGreaterThan(0); // the attempt still counts against the budget
  });
});

describe("repository relationship rules", () => {
  it("rejects an edge without evidence", async () => {
    const repo = new MemoryWalletRepository();
    const e = { ...finalizeEdge({ chain: "solana", from: R, to: A, type: "transfer" }, [{ signature: "s", blockTime: "2026-11-01T00:00:00.000Z", asset: SOL_MINT, amount: 1, direction: "forward", note: "" }]), evidence: [] };
    await expect(repo.upsertRelationships([e])).rejects.toBeInstanceOf(EdgeWithoutEvidenceError);
  });
  it("infrastructure flag sticks once set, and built-in entities cannot be removed", async () => {
    const repo = new MemoryWalletRepository();
    const ev = [{ signature: "s", blockTime: "2026-11-01T00:00:00.000Z", asset: SOL_MINT, amount: 1, direction: "forward" as const, note: "" }];
    await repo.upsertRelationships([finalizeEdge({ chain: "solana", from: R, to: A, type: "transfer" }, ev, { viaInfrastructure: true })]);
    await repo.upsertRelationships([finalizeEdge({ chain: "solana", from: R, to: A, type: "transfer" }, ev)]);
    expect((await repo.listRelationships({ chain: "solana" }))[0]!.viaInfrastructure).toBe(true);
    const before = (await repo.listKnownEntities("solana")).length;
    await repo.removeKnownEntity("solana", "11111111111111111111111111111111");
    expect((await repo.listKnownEntities("solana")).length).toBe(before);
    expect(EXC).toBeTruthy();
  });
});
