import { beforeEach, describe, expect, it } from "vitest";
import {
  INTERNAL_SOURCE_DEFS,
  MemoryDiscoveryRepository,
  MemoryWalletRepository,
  SOL_MINT,
  clusterMemberCandidates,
  finalizeEdge,
  funderCandidates,
  monitoredCounterpartyCandidates,
  runInternalSources,
  type EvidenceRecord,
  type RelationshipType,
} from "../src";
import { addr } from "./helpers-trace";

const clock = new Date("2026-11-29T00:00:00Z");
const ROOT = addr("Root");
const ROOT2 = addr("Rootb");
const CP = (i: string) => addr(`Cp${i}`);
const day = (d: number) => `2026-11-${String(d).padStart(2, "0")}T00:00:00Z`;
const ev = (sig: string, d: number): EvidenceRecord => ({ signature: sig, blockTime: day(d), asset: SOL_MINT, amount: 1.5, direction: "forward", note: "" });
/** n evidence records on n distinct days (confidence for a transfer: n=4,days=4 -> 0.46; n=3,days=3 -> 0.39; see edgeConfidence). */
const evs = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => ev(`${prefix}${i + 1}`, 10 + i));

let wallets: MemoryWalletRepository;
let disc: MemoryDiscoveryRepository;

async function wallet(address: string, flags: { isMonitored?: boolean; isWatchlisted?: boolean } = {}, synthetic = false) {
  const { walletId } = await wallets.ingestDiscovery({ chain: "solana", address, source: "manual", reason: "test", isSynthetic: synthetic });
  if (flags.isMonitored || flags.isWatchlisted) await wallets.setFlags(walletId, flags);
  return walletId;
}
async function edge(type: RelationshipType, from: string, to: string, evidence: EvidenceRecord[], opts: { viaInfrastructure?: boolean; synthetic?: boolean } = {}) {
  await wallets.upsertRelationships([finalizeEdge({ chain: "solana", from, to, type, isSynthetic: opts.synthetic }, evidence, { viaInfrastructure: opts.viaInfrastructure })]);
}
const live = { synthetic: false, now: () => clock };

beforeEach(() => {
  wallets = new MemoryWalletRepository(() => clock);
  disc = new MemoryDiscoveryRepository({ now: () => clock, wallets });
});

describe("monitored-counterparties", () => {
  it("offers an observed transfer counterparty that meets the thresholds, with the first 3 signatures as evidence", async () => {
    await wallet(ROOT, { isMonitored: true });
    await edge("transfer", ROOT, CP("a"), evs("s", 5));
    const r = await monitoredCounterpartyCandidates(wallets, live);
    expect(r.raws).toHaveLength(1);
    const c = r.raws[0]!;
    expect(c).toMatchObject({ address: CP("a"), source: "monitored-counterparties", reasonCode: "monitored_counterparty", dedupeKey: `cp:${ROOT}:${CP("a")}` });
    expect(c.evidence.map((e) => e.signature)).toEqual(["s1", "s2", "s3"]);
    expect(c.evidence[0]).toMatchObject({ mint: SOL_MINT, time: day(10), amount: 1.5 });
    expect(c.reason).toMatch(/not proof of common ownership/);
    expect(c.reason).not.toMatch(/smart money|profitable/i);
  });

  it("works for an incoming transfer too and for watchlisted (not monitored) wallets", async () => {
    await wallet(ROOT, { isWatchlisted: true });
    await edge("transfer", CP("a"), ROOT, evs("s", 5));
    expect((await monitoredCounterpartyCandidates(wallets, live)).raws.map((r) => r.address)).toEqual([CP("a")]);
  });

  it("thresholds: fewer than 3 evidence records or confidence below 0.4 is skipped and counted", async () => {
    await wallet(ROOT, { isMonitored: true });
    await edge("transfer", ROOT, CP("a"), evs("a", 2)); // evidence count < 3
    await edge("transfer", ROOT, CP("b"), evs("b", 3)); // 3 records but confidence 0.39 < 0.4
    await edge("transfer", ROOT, CP("c"), evs("c", 4)); // passes (0.46)
    const r = await monitoredCounterpartyCandidates(wallets, live);
    expect(r.raws.map((x) => x.address)).toEqual([CP("c")]);
    expect(r.skippedBelowThreshold).toBe(2);
  });

  it("thresholds are configurable (and validated by sourceConfigSchema)", async () => {
    await wallet(ROOT, { isMonitored: true });
    await edge("transfer", ROOT, CP("a"), evs("a", 2));
    const r = await monitoredCounterpartyCandidates(wallets, { ...live, config: { minEvidenceCount: 2, minConfidence: 0.1 } });
    expect(r.raws).toHaveLength(1);
    await expect(monitoredCounterpartyCandidates(wallets, { ...live, config: { minConfidence: 2 } })).rejects.toThrow(/Invalid config/);
  });

  it("never offers a counterparty reached through infrastructure (known entity or hub-flagged edge)", async () => {
    await wallet(ROOT, { isMonitored: true });
    await wallets.upsertKnownEntity({ chain: "solana", address: CP("x"), kind: "exchange", label: "CEX", source: "manual" });
    await edge("transfer", ROOT, CP("x"), evs("x", 6)); // registry entity
    await edge("transfer", ROOT, CP("h"), evs("h", 6), { viaInfrastructure: true }); // detected hub
    await edge("transfer", ROOT, "11111111111111111111111111111111", evs("p", 6)); // built-in program
    const r = await monitoredCounterpartyCandidates(wallets, live);
    expect(r.raws).toHaveLength(0);
    expect(r.skippedInfrastructure).toBe(3);
  });

  it("D7: inference edges (shared_counterparty / shared_token) are never a source, even with includeInference", async () => {
    await wallet(ROOT, { isMonitored: true });
    await edge("shared_counterparty", ROOT, CP("a"), evs("a", 10));
    await edge("shared_token", ROOT, CP("b"), evs("b", 10));
    const r = await monitoredCounterpartyCandidates(wallets, { ...live, config: { includeInference: true } });
    expect(r.raws).toHaveLength(0);
  });

  it("ignores edges that touch no monitored/watchlisted wallet and counterparties that are already monitored", async () => {
    await wallet(ROOT, { isMonitored: true });
    await wallet(ROOT2, { isMonitored: true });
    await wallet(CP("z")); // not monitored
    await edge("transfer", CP("z"), CP("y"), evs("z", 6));
    await edge("transfer", ROOT, ROOT2, evs("m", 6));
    expect((await monitoredCounterpartyCandidates(wallets, live)).raws).toHaveLength(0);
  });

  it("keeps the strongest edge when two monitored wallets share a counterparty, and applies the per-run cap", async () => {
    await wallet(ROOT, { isMonitored: true });
    await wallet(ROOT2, { isMonitored: true });
    await edge("transfer", ROOT, CP("a"), evs("a", 4));
    await edge("transfer", ROOT2, CP("a"), evs("b", 8));
    await edge("transfer", ROOT, CP("b"), evs("c", 4));
    await edge("transfer", ROOT, CP("c"), evs("d", 4));
    const r = await monitoredCounterpartyCandidates(wallets, { ...live, config: { maxCandidatesPerRun: 2 } });
    expect(r.raws).toHaveLength(2);
    expect(r.capped).toBe(1);
    expect(r.raws[0]!.address).toBe(CP("a")); // strongest first
    expect(r.raws[0]!.hints).toMatchObject({ rootWallet: ROOT2 });
  });

  it("synthetic isolation: a live database never uses synthetic roots/edges and a demo one never uses live ones", async () => {
    await wallet(ROOT, { isMonitored: true }, true);
    await edge("transfer", ROOT, CP("a"), evs("a", 5), { synthetic: true });
    expect((await monitoredCounterpartyCandidates(wallets, { synthetic: false, now: () => clock })).raws).toHaveLength(0);
    expect((await monitoredCounterpartyCandidates(wallets, { synthetic: true, now: () => clock })).raws).toHaveLength(1);
  });
});

describe("funders", () => {
  it("offers the observed funder of a monitored wallet with 'earliest observed' wording; funding is not control", async () => {
    await wallet(ROOT, { isMonitored: true });
    await edge("funding", CP("f"), ROOT, [ev("fund1", 3)]);
    const r = await funderCandidates(wallets, disc, live);
    expect(r.raws).toHaveLength(1);
    expect(r.raws[0]).toMatchObject({ address: CP("f"), source: "funders", reasonCode: "funder" });
    expect(r.raws[0]!.reason).toMatch(/Earliest observed funding/);
    expect(r.raws[0]!.reason).toMatch(/not proof of control/);
    expect(r.raws[0]!.evidence).toEqual([{ signature: "fund1", mint: SOL_MINT, time: day(3), amount: 1.5 }]);
  });

  it("only the funder side: a wallet funded BY the monitored wallet is not a candidate", async () => {
    await wallet(ROOT, { isMonitored: true });
    await edge("funding", ROOT, CP("child"), [ev("f1", 3)]);
    expect((await funderCandidates(wallets, disc, live)).raws).toHaveLength(0);
  });

  it("qualified candidates count as roots (preliminary screen passed, not a score)", async () => {
    const q = await wallet(ROOT); // neither monitored nor watchlisted
    await edge("funding", CP("f"), ROOT, [ev("f1", 3)]);
    expect((await funderCandidates(wallets, disc, live)).raws).toHaveLength(0);
    const { candidate } = await disc.createCandidate({ walletId: q, reasonCode: "seed_list", reason: "x", actor: "system:test" });
    await disc.transitionCandidate(candidate.id, "queued", { actor: "system:test" });
    await disc.transitionCandidate(candidate.id, "investigating", { actor: "system:test" });
    await disc.transitionCandidate(candidate.id, "qualified", { actor: "system:test" });
    expect((await funderCandidates(wallets, disc, live)).raws.map((r) => r.address)).toEqual([CP("f")]);
  });

  it("an exchange / hub funder never becomes a candidate", async () => {
    await wallet(ROOT, { isMonitored: true });
    await wallets.upsertKnownEntity({ chain: "solana", address: CP("x"), kind: "exchange", label: "CEX", source: "manual" });
    await edge("funding", CP("x"), ROOT, [ev("f1", 3)]);
    await edge("funding", CP("h"), ROOT, [ev("f2", 4)], { viaInfrastructure: true });
    const r = await funderCandidates(wallets, disc, live);
    expect(r.raws).toHaveLength(0);
    expect(r.skippedInfrastructure).toBe(2);
  });
});

describe("cluster-members (stub until M6)", () => {
  it("produces nothing and says it is unavailable", () => {
    const r = clusterMemberCandidates();
    expect(r.raws).toEqual([]);
    expect(r.unavailable).toMatch(/M6/);
  });
  it("is registered as unavailable with 0 API calls", () => {
    const d = INTERNAL_SOURCE_DEFS.find((x) => x.kind === "cluster-members")!;
    expect(d).toMatchObject({ available: false, apiCalls: 0 });
  });
});

describe("runInternalSources", () => {
  it("ingests through the one pipeline: candidates, provenance, source rows; provider usage stays 0", async () => {
    await wallet(ROOT, { isMonitored: true });
    await edge("transfer", ROOT, CP("a"), evs("a", 5));
    await edge("funding", CP("f"), ROOT, [ev("f1", 2)]);
    await edge("transfer", ROOT, CP("x"), evs("x", 6), { viaInfrastructure: true });
    const { reports, apiCalls } = await runInternalSources(wallets, disc, { ingest: { dataMode: "live", now: () => clock } });
    expect(apiCalls).toBe(0);
    const by = Object.fromEntries(reports.map((r) => [r.kind, r]));
    expect(by["monitored-counterparties"]!.stats.created).toBe(1);
    expect(by["funders"]!.stats.created).toBe(1);
    expect(by["cluster-members"]).toMatchObject({ available: false, candidates: 0 });
    expect(by["cluster-members"]!.unavailable).toMatch(/M6/);
    // exchange/hub counterparty never became a wallet or a candidate
    expect(await wallets.findWallet("solana", CP("x"))).toBeNull();
    const w = await wallets.findWallet("solana", CP("a"));
    expect(w!.provenance[0]).toMatchObject({ source: "monitored-counterparties" });
    expect(w!.provenance[0]!.metadata).toMatchObject({ reasonCode: "monitored_counterparty", evidence: [{ signature: "a1" }, { signature: "a2" }, { signature: "a3" }] });
    expect((await disc.getCandidateByWallet(w!.id))?.status).toBe("queued");
    expect((await disc.listSources()).map((s) => s.id).sort()).toEqual(["cluster-members", "funders", "monitored-counterparties"]);
    expect(await wallets.getProviderUsage("helius", "2026-11-29")).toBe(0);
  });

  it("is idempotent: a second run creates no wallet, candidate or event", async () => {
    await wallet(ROOT, { isMonitored: true });
    await edge("transfer", ROOT, CP("a"), evs("a", 5));
    await edge("funding", CP("f"), ROOT, [ev("f1", 2)]);
    const o = { ingest: { dataMode: "live" as const, now: () => clock } };
    await runInternalSources(wallets, disc, o);
    const before = { w: (await wallets.listWallets({ status: "all" })).total, c: (await disc.listCandidates()).total };
    const second = await runInternalSources(wallets, disc, o);
    expect(second.reports.reduce((n, r) => n + r.stats.created + r.stats.provenanceAdded, 0)).toBe(0);
    expect({ w: (await wallets.listWallets({ status: "all" })).total, c: (await disc.listCandidates()).total }).toEqual(before);
    expect((await wallets.findWallet("solana", CP("a")))!.provenance).toHaveLength(1);
  });

  it("an archived counterparty is archived-skipped, never reactivated", async () => {
    await wallet(ROOT, { isMonitored: true });
    const id = await wallet(CP("a"));
    await wallets.setStatus(id, "excluded", "known bot");
    await edge("transfer", ROOT, CP("a"), evs("a", 5));
    const { reports } = await runInternalSources(wallets, disc, { kinds: ["monitored-counterparties"], ingest: { dataMode: "live", now: () => clock } });
    expect(reports[0]!.stats.archivedSkipped).toBe(1);
    expect((await wallets.getWallet(id))!.status).toBe("excluded");
    expect((await disc.getCandidateByWallet(id))?.status).toBe("archived");
  });

  it("the queue cap is respected (dropped, nothing created)", async () => {
    await wallet(ROOT, { isMonitored: true });
    for (const i of ["a", "b", "c"]) await edge("transfer", ROOT, CP(i), evs(i, 5));
    const { reports } = await runInternalSources(wallets, disc, { kinds: ["monitored-counterparties"], ingest: { dataMode: "live", now: () => clock, queueCap: 2 } });
    expect(reports[0]!.stats).toMatchObject({ created: 2, dropped: 1 });
  });

  it("demo mode uses only synthetic data", async () => {
    await wallet(ROOT, { isMonitored: true }); // live wallet in a "demo" run
    await edge("transfer", ROOT, CP("a"), evs("a", 5));
    const { reports } = await runInternalSources(wallets, disc, { kinds: ["monitored-counterparties"], ingest: { dataMode: "demo", now: () => clock } });
    expect(reports[0]!.candidates).toBe(0);
    expect((await disc.listCandidates()).total).toBe(0);
  });
});
