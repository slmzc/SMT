import { beforeEach, describe, expect, it } from "vitest";
import {
  CANDIDATE_STATUSES,
  CandidateNotFoundError,
  CandidateTransitionError,
  CandidateWalletNotFoundError,
  InvalidAddressError,
  SOL_MINT,
  TargetMintRefusedError,
  TargetNotFoundError,
  USDC_MINT,
  USDT_MINT,
  type DiscoveryRepository,
} from "../src";

/**
 * Behaviour every DiscoveryRepository implementation must share (Memory now; Supabase against a live project).
 * `makeWalletId` must return the id of a wallet that exists in the implementation under test.
 */
export function runDiscoveryRepositoryContract(
  name: string,
  setup: () => Promise<{
    repo: DiscoveryRepository;
    /** `prov` (optional) gives the wallet one provenance event with that source and, if set, a mint as evidence. */
    makeWalletId: (n: number, prov?: { source: string; mint?: string }) => Promise<string>;
  }>,
) {
  describe(`DiscoveryRepository contract: ${name}`, () => {
    let repo: DiscoveryRepository;
    let wallet: (n: number, prov?: { source: string; mint?: string }) => Promise<string>;
    const mk = async (n = 1) =>
      (await repo.createCandidate({ walletId: await wallet(n), reasonCode: "seed_list", reason: "user list", actor: "user" })).candidate;

    beforeEach(async () => {
      ({ repo, makeWalletId: wallet } = await setup());
    });

    it("creates a candidate as 'new' with a creation history row (from = null)", async () => {
      const { candidate, created } = await repo.createCandidate({ walletId: await wallet(1), reasonCode: "early_buyer", reason: "r", actor: "system:scan", priority: 42, priorityVersion: "prio-1", priorityComponents: { source: 30 } });
      expect(created).toBe(true);
      expect(candidate).toMatchObject({ status: "new", reasonCode: "early_buyer", priority: 42, priorityVersion: "prio-1", attempts: 0, leaseUntil: null });
      const h = await repo.listStatusHistory(candidate.id);
      expect(h).toHaveLength(1);
      expect(h[0]).toMatchObject({ from: null, to: "new", actor: "system:scan" });
    });

    it("D1: one candidate per wallet — a second create returns the same row and changes nothing", async () => {
      const w = await wallet(1);
      const a = await repo.createCandidate({ walletId: w, reasonCode: "seed_list", reason: "first", actor: "user" });
      const b = await repo.createCandidate({ walletId: w, reasonCode: "top_trader", reason: "second", actor: "system:scan", priority: 90 });
      expect(a.created).toBe(true);
      expect(b.created).toBe(false);
      expect(b.candidate.id).toBe(a.candidate.id);
      expect(b.candidate.reason).toBe("first");
      expect(b.candidate.priority).toBe(0);
      expect((await repo.listCandidates()).total).toBe(1);
      expect(await repo.listStatusHistory(a.candidate.id)).toHaveLength(1);
    });

    it("refuses a candidate for a wallet that does not exist", async () => {
      await expect(repo.createCandidate({ walletId: "00000000-0000-0000-0000-000000000000", reasonCode: "seed_list", reason: "x", actor: "user" })).rejects.toThrow(CandidateWalletNotFoundError);
    });

    it("finds a candidate by id and by wallet; unknown ids give null", async () => {
      const c = await mk(1);
      expect((await repo.getCandidate(c.id))?.id).toBe(c.id);
      expect((await repo.getCandidateByWallet(c.walletId))?.id).toBe(c.id);
      expect(await repo.getCandidate("00000000-0000-0000-0000-000000000000")).toBeNull();
    });

    it("every allowed transition updates the row and writes exactly one history row", async () => {
      const c = await mk(1);
      await repo.transitionCandidate(c.id, "queued", { actor: "system:ingest", reasonCode: "requeued" });
      await repo.transitionCandidate(c.id, "investigating", { actor: "system:worker" });
      const q = await repo.transitionCandidate(c.id, "qualified", { actor: "system:worker", reason: "passed screen" });
      expect(q.status).toBe("qualified");
      const h = await repo.listStatusHistory(c.id);
      expect(h.map((x) => `${x.from}>${x.to}`)).toEqual(["null>new", "new>queued", "queued>investigating", "investigating>qualified"]);
      expect(h[3]).toMatchObject({ actor: "system:worker", reason: "passed screen" });
    });

    it("rejects a disallowed transition and writes no history", async () => {
      const c = await mk(1);
      await expect(repo.transitionCandidate(c.id, "qualified", { actor: "system:w" })).rejects.toThrow(CandidateTransitionError);
      expect((await repo.getCandidate(c.id))?.status).toBe("new");
      expect(await repo.listStatusHistory(c.id)).toHaveLength(1);
    });

    it("rejected needs a reason code; the code and text are stored", async () => {
      const c = await mk(1);
      await expect(repo.transitionCandidate(c.id, "rejected", { actor: "user" })).rejects.toMatchObject({ code: "reason_code_required" });
      const r = await repo.transitionCandidate(c.id, "rejected", { actor: "user:me", reasonCode: "manual", reason: "looks like a bot" });
      expect(r).toMatchObject({ status: "rejected", reasonCode: "manual", reason: "looks like a bot" });
    });

    it("restore from archived is user-only; ingestion/automation can never do it", async () => {
      const c = await mk(1);
      await repo.transitionCandidate(c.id, "archived", { actor: "user" });
      await expect(repo.transitionCandidate(c.id, "new", { actor: "system:ingest" })).rejects.toMatchObject({ code: "user_action_required" });
      expect((await repo.getCandidate(c.id))?.status).toBe("archived");
      expect((await repo.transitionCandidate(c.id, "new", { actor: "user", reasonCode: "restored" })).status).toBe("new");
    });

    it("optimistic guard: a stale expectedFrom fails with status_conflict", async () => {
      const c = await mk(1);
      await repo.transitionCandidate(c.id, "queued", { actor: "system:x" });
      await expect(repo.transitionCandidate(c.id, "investigating", { actor: "system:x", expectedFrom: "new" })).rejects.toMatchObject({ code: "status_conflict" });
    });

    it("unknown candidate id gives CandidateNotFoundError", async () => {
      await expect(repo.transitionCandidate("00000000-0000-0000-0000-000000000000", "queued", { actor: "user" })).rejects.toThrow(CandidateNotFoundError);
    });

    it("leaving 'investigating' clears the lease", async () => {
      const c = await mk(1);
      await repo.transitionCandidate(c.id, "queued", { actor: "system:x" });
      const i = await repo.transitionCandidate(c.id, "investigating", { actor: "system:x" });
      expect(i.leaseUntil).toBeNull();
    });

    it("lists with status filter, priority order and paging; counts by status cover all six statuses", async () => {
      const a = (await repo.createCandidate({ walletId: await wallet(1), reasonCode: "seed_list", reason: "a", actor: "user", priority: 10 })).candidate;
      const b = (await repo.createCandidate({ walletId: await wallet(2), reasonCode: "seed_list", reason: "b", actor: "user", priority: 80 })).candidate;
      const c = (await repo.createCandidate({ walletId: await wallet(3), reasonCode: "seed_list", reason: "c", actor: "user", priority: 50 })).candidate;
      await repo.transitionCandidate(c.id, "queued", { actor: "system:x" });
      expect((await repo.listCandidates()).items.map((x) => x.id)).toEqual([b.id, c.id, a.id]);
      expect((await repo.listCandidates({ status: "queued" })).items.map((x) => x.id)).toEqual([c.id]);
      const p2 = await repo.listCandidates({ pageSize: 2, page: 2 });
      expect([p2.total, p2.items.length, p2.items[0]?.id]).toEqual([3, 1, a.id]);
      const counts = await repo.countByStatus();
      expect(Object.keys(counts).sort()).toEqual([...CANDIDATE_STATUSES].sort());
      expect(counts).toMatchObject({ new: 2, queued: 1, investigating: 0, qualified: 0, rejected: 0, archived: 0 });
    });

    it("M4.9a: filters by source and token (same event), sorts by discovery time, keeps old queries unchanged", async () => {
      const mintA = "So11111111111111111111111111111111111111112";
      const mintB = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
      const at = (n: number) => `2026-11-2${n}T00:00:00.000Z`;
      const mkAt = async (n: number, prov: { source: string; mint?: string }, priority: number) =>
        (await repo.createCandidate({ walletId: await wallet(n, prov), reasonCode: "early_buyer", reason: `r${n}`, actor: "system:x", priority, at: at(n) })).candidate;
      const a = await mkAt(1, { source: "early-buyers", mint: mintA }, 10);
      const b = await mkAt(2, { source: "top-traders", mint: mintA }, 90);
      const c = await mkAt(3, { source: "early-buyers", mint: mintB }, 50);

      const ids = async (q: Parameters<DiscoveryRepository["listCandidates"]>[0]) => (await repo.listCandidates(q)).items.map((x) => x.id);
      expect(await ids({ source: "early-buyers" })).toEqual([c.id, a.id]); // priority order
      expect(await ids({ source: "top-traders" })).toEqual([b.id]);
      expect(await ids({ token: mintA })).toEqual([b.id, a.id]);
      expect(await ids({ source: "early-buyers", token: mintA })).toEqual([a.id]); // both must hold on one event
      expect(await ids({ source: "nope" })).toEqual([]);
      const filtered = await repo.listCandidates({ source: "early-buyers", pageSize: 1 });
      expect([filtered.total, filtered.items.length]).toEqual([2, 1]); // total counts matches, not rows of the page
      expect(await ids({ sort: "discovered" })).toEqual([c.id, b.id, a.id]); // newest candidate first
      expect(await ids({ source: "early-buyers", sort: "discovered", status: "new" })).toEqual([c.id, a.id]);
      expect(await ids({})).toEqual([b.id, c.id, a.id]); // unchanged default: priority desc
    });

    it("D3: rejections before a wallet exists are logged with code and filterable; raw junk is truncated", async () => {
      await repo.recordRejection({ chain: "solana", rawAddress: "not-an-address", source: "seed:x", reasonCode: "invalid_address", reason: "bad base58", seenAt: "2026-11-20T00:00:00.000Z" });
      await repo.recordRejection({ chain: "solana", rawAddress: "x".repeat(500), source: "seed:x", reasonCode: "invalid_address", seenAt: "2026-11-21T00:00:00.000Z" });
      await repo.recordRejection({ chain: "solana", rawAddress: "11111111111111111111111111111111", source: "seed:x", reasonCode: "known_entity", seenAt: "2026-11-22T00:00:00.000Z" });
      const all = await repo.listRejections();
      expect(all.map((r) => r.reasonCode)).toEqual(["known_entity", "invalid_address", "invalid_address"]);
      expect(all[1]!.rawAddress.length).toBe(200);
      const only = await repo.listRejections({ reasonCode: "invalid_address" });
      expect(only).toHaveLength(2);
      expect(only[0]).toMatchObject({ source: "seed:x", runId: null });
    });

    it("M4 fix: the same pre-wallet rejection is logged once per 24h, but a different code/source or a later day is logged again", async () => {
      const base = { chain: "solana" as const, rawAddress: "11111111111111111111111111111111", source: "early-buyers", reasonCode: "known_entity" as const };
      await repo.recordRejection({ ...base, seenAt: "2026-11-20T00:00:00.000Z" });
      await repo.recordRejection({ ...base, seenAt: "2026-11-20T10:00:00.000Z" }); // same day: deduped
      await repo.recordRejection({ ...base, source: "top-traders", seenAt: "2026-11-20T10:00:00.000Z" }); // other source
      await repo.recordRejection({ ...base, seenAt: "2026-11-21T01:00:00.000Z" }); // > 24h later
      expect(await repo.listRejections()).toHaveLength(3);
    });

    it("M4.3: ensureSources registers sources idempotently and never overwrites an existing row", async () => {
      expect(await repo.listSources()).toEqual([]);
      await repo.ensureSources([{ id: "funders", label: "Funders" }, { id: "seed:a", label: "Seed list: a" }]);
      await repo.ensureSources([{ id: "funders", label: "Renamed by code" }]);
      const rows = await repo.listSources();
      expect(rows.map((r) => r.id)).toEqual(["funders", "seed:a"]);
      expect(rows[0]).toMatchObject({ label: "Funders", enabled: true, config: {} });
    });

    it("M4.7: setQualificationVersion records the rule-set without touching status", async () => {
      const c = await mk(1);
      const after = await repo.setQualificationVersion(c.id, "qual-1");
      expect(after).toMatchObject({ status: "new", qualificationVersion: "qual-1" });
      await expect(repo.setQualificationVersion("00000000-0000-0000-0000-000000000000", "qual-1")).rejects.toThrow(CandidateNotFoundError);
    });

    it("M4.7: deferCandidate returns an investigating candidate to the queue; refundAttempt gives the claimed attempt back", async () => {
      for (const [n, refund, expectedAttempts] of [[1, true, 0], [2, false, 1]] as const) {
        const c = await mk(n);
        await repo.transitionCandidate(c.id, "queued", { actor: "system:t" });
        const [claimed] = await repo.claimCandidates({ limit: 1 });
        expect(claimed).toMatchObject({ id: c.id, status: "investigating", attempts: 1 });
        const d = await repo.deferCandidate(c.id, { nextAttemptAt: "2099-01-01T00:00:00.000Z", reason: "budget", refundAttempt: refund, actor: "worker" });
        expect(d).toMatchObject({ status: "queued", attempts: expectedAttempts, nextAttemptAt: "2099-01-01T00:00:00.000Z", leaseUntil: null });
        expect(d.lastError).toContain("budget");
        const h = await repo.listStatusHistory(c.id);
        expect(h[h.length - 1]).toMatchObject({ from: "investigating", to: "queued", reasonCode: "retry_scheduled" });
      }
    });

    it("M4.7: deferCandidate only works from investigating", async () => {
      const c = await mk(1);
      await expect(repo.deferCandidate(c.id, { nextAttemptAt: null, reason: "x", refundAttempt: false, actor: "worker" })).rejects.toThrow(CandidateTransitionError);
    });

    it("M4.4: discovery_targets CRUD validates mints, refuses ignore-list mints and updates scan state", async () => {
      const MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
      for (const badMint of [SOL_MINT, USDC_MINT, USDT_MINT]) {
        await expect(repo.upsertTarget({ chain: "solana", mint: badMint })).rejects.toThrow(TargetMintRefusedError);
      }
      await expect(repo.upsertTarget({ chain: "solana", mint: "short" })).rejects.toThrow(InvalidAddressError);

      const t1 = await repo.upsertTarget({ chain: "solana", mint: MINT, label: "Jupiter" });
      expect(t1).toMatchObject({ chain: "solana", mint: MINT, label: "Jupiter", enabled: true, lastScannedAt: null });

      const scanned = await repo.markTargetScanned(t1.id, "2026-11-29T10:00:00.000Z");
      expect(scanned.lastScannedAt).toBe("2026-11-29T10:00:00.000Z");

      const updated = await repo.upsertTarget({ chain: "solana", mint: MINT, label: "JUP" });
      expect(updated.id).toBe(t1.id);
      expect(updated.label).toBe("JUP");
      expect(updated.lastScannedAt).toBe("2026-11-29T10:00:00.000Z");

      await repo.setTargetEnabled(t1.id, false);
      expect(await repo.listTargets({ enabledOnly: true })).toEqual([]);
      expect(await repo.listTargets()).toHaveLength(1);
      await expect(repo.setTargetEnabled("00000000-0000-0000-0000-000000000000", true)).rejects.toThrow(TargetNotFoundError);

      await repo.deleteTarget(t1.id);
      expect(await repo.getTarget(t1.id)).toBeNull();
    });
  });
}
