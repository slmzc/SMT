import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDiscoveryRepository, MemoryWalletRepository, parseWalletQuery, seedSynthetic } from "../src";

const A = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const B = "DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK";
const EVM = "0xAbCDEF0123456789abcdef0123456789ABCDEF01";

let repo: MemoryWalletRepository;
beforeEach(() => {
  repo = new MemoryWalletRepository();
});

describe("deduplication & provenance", () => {
  it("creates one canonical wallet per chain+address", async () => {
    const r1 = await repo.ingestDiscovery({ chain: "solana", address: A, source: "s1", reason: "r1" });
    const r2 = await repo.ingestDiscovery({ chain: "solana", address: ` ${A} `, source: "s2", reason: "r2" });
    expect(r1.walletCreated).toBe(true);
    expect(r2.walletCreated).toBe(false);
    expect(r2.walletId).toBe(r1.walletId);
    expect((await repo.listWallets({ status: "all" })).total).toBe(1);
  });

  it("treats EVM casing variants as the same wallet", async () => {
    const a = await repo.ingestDiscovery({ chain: "base", address: EVM, source: "s", reason: "r" });
    const b = await repo.ingestDiscovery({ chain: "base", address: EVM.toLowerCase(), source: "s2", reason: "r" });
    expect(b.walletId).toBe(a.walletId);
  });

  it("same address on different chains are different wallets (chain context)", async () => {
    const a = await repo.ingestDiscovery({ chain: "base", address: EVM, source: "s", reason: "r" });
    const b = await repo.ingestDiscovery({ chain: "ethereum", address: EVM, source: "s", reason: "r" });
    expect(b.walletId).not.toBe(a.walletId);
  });

  it("merges provenance from multiple sources", async () => {
    const { walletId } = await repo.ingestDiscovery({ chain: "solana", address: A, source: "early-buyers", reason: "bought early" });
    await repo.ingestDiscovery({ chain: "solana", address: A, source: "top-traders", reason: "top 10" });
    const w = await repo.getWallet(walletId);
    expect(w?.provenance.map((p) => p.source).sort()).toEqual(["early-buyers", "top-traders"]);
    expect(w?.discoveryCount).toBe(2);
  });

  it("is idempotent: repeated identical event is recorded once", async () => {
    const input = { chain: "solana" as const, address: A, source: "poll", reason: "buy", dedupeKey: "sig123" };
    const r1 = await repo.ingestDiscovery(input);
    const r2 = await repo.ingestDiscovery(input);
    const r3 = await repo.ingestDiscovery(input);
    expect([r1.eventAdded, r2.eventAdded, r3.eventAdded]).toEqual([true, false, false]);
    expect((await repo.getWallet(r1.walletId))?.provenance).toHaveLength(1);
  });

  it("keeps first/last seen as min/max regardless of arrival order", async () => {
    const { walletId } = await repo.ingestDiscovery({ chain: "solana", address: A, source: "s", reason: "r", dedupeKey: "1", seenAt: "2026-11-10T00:00:00.000Z" });
    await repo.ingestDiscovery({ chain: "solana", address: A, source: "s", reason: "r", dedupeKey: "2", seenAt: "2026-11-01T00:00:00.000Z" });
    await repo.ingestDiscovery({ chain: "solana", address: A, source: "s", reason: "r", dedupeKey: "3", seenAt: "2026-11-20T00:00:00.000Z" });
    const w = await repo.getWallet(walletId);
    expect(w?.firstSeenAt).toBe("2026-11-01T00:00:00.000Z");
    expect(w?.lastSeenAt).toBe("2026-11-20T00:00:00.000Z");
  });

  it("rejects invalid addresses", async () => {
    await expect(repo.ingestDiscovery({ chain: "solana", address: "nope", source: "s", reason: "r" })).rejects.toThrow();
  });
});

describe("archive / exclude never auto-reactivate", () => {
  for (const status of ["archived", "excluded"] as const) {
    it(`${status} wallet stays ${status} when rediscovered`, async () => {
      const { walletId } = await repo.ingestDiscovery({ chain: "solana", address: A, source: "s", reason: "r" });
      await repo.setStatus(walletId, status, "test");
      const again = await repo.ingestDiscovery({ chain: "solana", address: A, source: "manual", reason: "added again", dedupeKey: "x" });
      expect(again.status).toBe(status);
      const w = await repo.getWallet(walletId);
      expect(w?.status).toBe(status);
      expect(w?.provenance).toHaveLength(2); // provenance still recorded
    });
  }
  it("explicit user action can reactivate, and is audited", async () => {
    const { walletId } = await repo.ingestDiscovery({ chain: "solana", address: A, source: "s", reason: "r" });
    await repo.setStatus(walletId, "excluded", "exchange");
    await repo.setStatus(walletId, "active");
    expect((await repo.getWallet(walletId))?.status).toBe("active");
    expect(repo.audit.map((a) => a.action)).toEqual(["wallet.status", "wallet.status"]);
  });
  it("default listing hides archived/excluded; status=all shows them", async () => {
    const a = await repo.ingestDiscovery({ chain: "solana", address: A, source: "s", reason: "r" });
    await repo.ingestDiscovery({ chain: "solana", address: B, source: "s", reason: "r" });
    await repo.setStatus(a.walletId, "archived");
    expect((await repo.listWallets()).total).toBe(1);
    expect((await repo.listWallets({ status: "all" })).total).toBe(2);
    expect((await repo.listWallets({ status: "archived" })).total).toBe(1);
  });
});

describe("score & metrics history", () => {
  it("stores history, latest score wins, version preserved, confidence separate", async () => {
    const { walletId } = await repo.ingestDiscovery({ chain: "solana", address: A, source: "s", reason: "r" });
    await repo.recordScore(walletId, { scoreVersion: "v1", score: 50, confidence: 0.4, risk: 30, components: {}, explanation: "a", calculatedAt: "2026-11-01T00:00:00Z" });
    await repo.recordScore(walletId, { scoreVersion: "v2", score: 70, confidence: 0.8, risk: 20, components: {}, explanation: "b", calculatedAt: "2026-11-10T00:00:00Z" });
    await repo.recordMetricsSnapshot(walletId, { capturedAt: "2026-11-10T00:00:00Z", source: "t", metrics: { trades: 3 }, coverage: {} });
    const w = await repo.getWallet(walletId);
    expect(w?.scoreHistory.map((s) => s.scoreVersion)).toEqual(["v2", "v1"]);
    expect(w?.latestScore).toMatchObject({ scoreVersion: "v2", score: 70, confidence: 0.8, risk: 20 });
    expect(w?.metricsSnapshots).toHaveLength(1);
  });
});

describe("search, filter, sort, pagination", () => {
  beforeEach(async () => {
    await seedSynthetic(repo, 48);
  });

  it("paginates with stable totals and clamps page size", async () => {
    const p1 = await repo.listWallets({ status: "all", pageSize: 10, page: 1 });
    const p2 = await repo.listWallets({ status: "all", pageSize: 10, page: 2 });
    expect(p1.total).toBe(48);
    expect(p1.pageCount).toBe(5);
    expect(p1.items).toHaveLength(10);
    expect(new Set([...p1.items, ...p2.items].map((w) => w.id)).size).toBe(20);
    expect((await repo.listWallets({ pageSize: 9999 })).pageSize).toBe(100);
    expect((await repo.listWallets({ page: 999, pageSize: 10 })).page).toBe((await repo.listWallets({ pageSize: 10 })).pageCount);
  });

  it("sorts by score desc/asc with unscored wallets last when desc", async () => {
    const desc = (await repo.listWallets({ status: "all", sort: "score", dir: "desc", pageSize: 100 })).items;
    const scores = desc.map((w) => w.latestScore?.score ?? -1);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    const asc = (await repo.listWallets({ status: "all", sort: "score", dir: "asc", pageSize: 100 })).items.map((w) => w.latestScore?.score ?? -1);
    expect(asc).toEqual([...asc].sort((a, b) => a - b));
  });

  it("filters by chain, tag, flags, min score and text", async () => {
    const base = await repo.listWallets({ chain: "base", status: "all", pageSize: 100 });
    expect(base.items.length).toBeGreaterThan(0);
    expect(base.items.every((w) => w.chain === "base")).toBe(true);
    const tagged = await repo.listWallets({ tag: "synthetic", status: "all", pageSize: 100 });
    expect(tagged.total).toBe(48);
    const watch = await repo.listWallets({ watchlisted: true, status: "all", pageSize: 100 });
    expect(watch.items.every((w) => w.isWatchlisted)).toBe(true);
    const hi = await repo.listWallets({ minScore: 80, status: "all", pageSize: 100 });
    expect(hi.items.every((w) => (w.latestScore?.score ?? 0) >= 80)).toBe(true);
    const one = (await repo.listWallets({ status: "all", pageSize: 1 })).items[0]!;
    const byAddr = await repo.listWallets({ q: one.address.slice(3, 12).toUpperCase(), status: "all" });
    expect(byAddr.items.map((w) => w.id)).toContain(one.id);
  });

  it("marks all demo wallets synthetic", async () => {
    const all = await repo.listWallets({ status: "all", pageSize: 100 });
    expect(all.items.every((w) => w.isSynthetic)).toBe(true);
  });
});

describe("tags, notes, flags", () => {
  it("manages user tags and notes", async () => {
    const { walletId } = await repo.ingestDiscovery({ chain: "solana", address: A, source: "s", reason: "r" });
    await repo.addTag(walletId, "watch-me");
    await repo.addTag(walletId, "watch-me");
    await repo.addNote(walletId, "first note");
    await repo.setFlags(walletId, { isWatchlisted: true, isMonitored: true });
    const w = await repo.getWallet(walletId);
    expect(w?.tags).toEqual([{ tag: "watch-me", origin: "user" }]);
    expect(w?.notes[0]?.body).toBe("first note");
    expect(w).toMatchObject({ isWatchlisted: true, isMonitored: true });
    await repo.removeTag(walletId, "watch-me");
    expect((await repo.getWallet(walletId))?.tags).toEqual([]);
  });
});

describe("trades storage", () => {
  it("is idempotent per (signature, token, side) and lists newest first", async () => {
    const { walletId } = await repo.ingestDiscovery({ chain: "solana", address: A, source: "s", reason: "r" });
    const t = { signature: "s1", blockTime: "2026-11-01T00:00:00.000Z", source: "J", side: "buy" as const, tokenMint: "M", tokenAmount: 1, quoteMint: "Q", quoteAmount: 2, quoteKind: "SOL" as const };
    expect((await repo.upsertTrades(walletId, [t, { ...t, signature: "s2", blockTime: "2026-11-02T00:00:00.000Z" }])).inserted).toBe(2);
    expect((await repo.upsertTrades(walletId, [t])).inserted).toBe(0);
    expect((await repo.listTrades(walletId)).map((x) => x.signature)).toEqual(["s2", "s1"]);
  });
});

describe("parseWalletQuery", () => {
  it("drops invalid params but keeps valid ones", () => {
    const q = parseWalletQuery({ chain: "dogecoin", sort: "score", page: "abc", minScore: "50", watchlisted: "1", q: "x" });
    expect(q).toEqual({ sort: "score", minScore: 50, watchlisted: true, q: "x" });
  });
});

describe("M4.9f: candidate status filter and D8", () => {
  const C = "5ZWj7a1f8tWkjBESHKgrLmXshuXxqeY9SYcfbshpAqPG";
  async function setup() {
    const wallets = new MemoryWalletRepository();
    const disc = new MemoryDiscoveryRepository({ wallets });
    const ids: Record<string, string> = {};
    for (const [k, addr] of [["rej", A], ["que", B], ["none", C]] as const) {
      ids[k] = (await wallets.ingestDiscovery({ chain: "solana", address: addr, source: "t", reason: "r" })).walletId;
    }
    for (const k of ["rej", "que"]) await disc.createCandidate({ walletId: ids[k]!, reasonCode: "seed_list", reason: "r", priority: 10, priorityVersion: "prio-1", priorityComponents: {}, actor: "system" });
    const rej = (await disc.getCandidateByWallet(ids.rej!))!;
    await disc.transitionCandidate(rej.id, "rejected", { actor: "user", reasonCode: "manual", reason: "no" });
    const que = (await disc.getCandidateByWallet(ids.que!))!;
    await disc.transitionCandidate(que.id, "queued", { actor: "user" });
    return { wallets, ids };
  }
  const idsOf = async (w: MemoryWalletRepository, q: Parameters<MemoryWalletRepository["listWallets"]>[0]) => (await w.listWallets({ status: "all", ...q })).items.map((x) => x.id).sort();

  it("parseWalletQuery accepts the six statuses and none, drops anything else", () => {
    expect(parseWalletQuery({ candidateStatus: "rejected" }).candidateStatus).toBe("rejected");
    expect(parseWalletQuery({ candidateStatus: "none" }).candidateStatus).toBe("none");
    expect(parseWalletQuery({ candidateStatus: "bogus", status: "all" })).toEqual({ status: "all" });
    expect(parseWalletQuery({ candidateStatus: ["queued", "x"] }).candidateStatus).toBe("queued");
    expect(parseWalletQuery({}).candidateStatus).toBeUndefined();
  });
  it("D8: the flag hides rejected candidates only; wallets without a candidate stay", async () => {
    const { wallets, ids } = await setup();
    expect(await idsOf(wallets, { hideRejectedCandidates: true })).toEqual([ids.que!, ids.none!].sort());
    expect(await idsOf(wallets, {})).toEqual([ids.rej!, ids.que!, ids.none!].sort()); // off by default: other callers unaffected
  });
  it("candidateStatus filters; rejected shows them again; none = no candidate; the flag is ignored when a status is chosen", async () => {
    const { wallets, ids } = await setup();
    expect(await idsOf(wallets, { candidateStatus: "rejected", hideRejectedCandidates: true })).toEqual([ids.rej!]);
    expect(await idsOf(wallets, { candidateStatus: "queued" })).toEqual([ids.que!]);
    expect(await idsOf(wallets, { candidateStatus: "none" })).toEqual([ids.none!]);
    expect((await wallets.listWallets({ status: "all" })).items.find((w) => w.id === ids.rej)?.candidateStatus).toBe("rejected");
  });
});
