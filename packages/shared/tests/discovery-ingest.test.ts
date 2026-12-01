import { beforeEach, describe, expect, it } from "vitest";
import {
  MemoryDiscoveryRepository,
  MemoryWalletRepository,
  hasUsableEvidence,
  ingestCandidates,
  type IngestContext,
  type RawCandidate,
} from "../src";

// Valid base58, 44 chars, deterministic per n (0..624).
const LETTERS = "abcdefghijkmnopqrstuvwxyz";
const addr = (n: number) => `Ab${LETTERS[Math.floor(n / 25)]}${LETTERS[n % 25]}${"x".repeat(40)}`;
const SYSTEM_PROGRAM = "11111111111111111111111111111111";

let clock = new Date("2026-11-29T00:00:00Z");
let wallets: MemoryWalletRepository;
let disc: MemoryDiscoveryRepository;

const raw = (n: number, over: Partial<RawCandidate> = {}): RawCandidate => ({
  chain: "solana",
  address: addr(n),
  source: "early-buyers",
  reasonCode: "early_buyer",
  reason: "Early buyer of token X",
  dedupeKey: `mintX:sig${n}`,
  seenAt: "2026-11-28T10:00:00Z",
  evidence: [{ signature: `sig${n}`, mint: "MintX", time: "2026-11-28T10:00:00Z" }],
  ...over,
});
const ctx = (over: Partial<IngestContext> = {}): IngestContext => ({ dataMode: "live", now: () => clock, ...over });
const run = (items: RawCandidate[], over: Partial<IngestContext> = {}) => ingestCandidates(wallets, disc, items, ctx(over));

beforeEach(() => {
  clock = new Date("2026-11-29T00:00:00Z");
  wallets = new MemoryWalletRepository(() => clock);
  disc = new MemoryDiscoveryRepository({ now: () => clock, wallets });
});

describe("ingestCandidates: dedupe and provenance", () => {
  it("creates one wallet + one candidate per new address, with reason code and evidence stored", async () => {
    const s = await run([raw(1), raw(2)]);
    expect(s).toMatchObject({ received: 2, created: 2, alreadyKnown: 0, invalid: 0 });
    const w = await wallets.findWallet("solana", addr(1));
    expect(w?.provenance).toHaveLength(1);
    expect(w?.provenance[0]!.metadata).toMatchObject({ reasonCode: "early_buyer", evidence: [{ signature: "sig1", mint: "MintX" }] });
    expect((await disc.listCandidates()).total).toBe(2);
    const cand = await disc.getCandidateByWallet(w!.id);
    expect(cand?.status).toBe("queued"); // M4.6: new -> queued on ingest
    expect(cand?.priorityVersion).toBe("prio-1");
    expect(cand!.priority).toBeGreaterThan(0);
    expect(cand!.priorityComponents).toMatchObject({ source_weight: 24 });
  });

  it("the same address from several sources/events -> ONE wallet, ONE candidate, provenance merged", async () => {
    const s = await run([
      raw(1),
      raw(1, { source: "top-traders", reasonCode: "top_trader", dedupeKey: "mintX:vol", reason: "Top trader" }),
      raw(1, { source: "early-buyers", dedupeKey: "mintY:sigY", evidence: [{ signature: "sigY", mint: "MintY", time: "2026-11-27T00:00:00Z" }] }),
    ]);
    expect(s.created).toBe(1);
    expect(s.alreadyKnown).toBe(2);
    expect(s.provenanceAdded).toBe(2);
    expect((await wallets.listWallets({ status: "all" })).total).toBe(1);
    expect((await disc.listCandidates()).total).toBe(1);
    expect((await wallets.findWallet("solana", addr(1)))?.provenance).toHaveLength(3);
  });

  it("exact repeats inside one batch are counted as duplicates and not re-recorded", async () => {
    const s = await run([raw(1), raw(1), raw(1)]);
    expect(s).toMatchObject({ received: 3, duplicates: 2, created: 1 });
  });

  it("is idempotent: running the same input again adds no wallet, candidate or event", async () => {
    const batch = [raw(1), raw(2), raw(2, { source: "top-traders", dedupeKey: "k2", reasonCode: "top_trader" })];
    await run(batch);
    const before = { w: (await wallets.listWallets({ status: "all" })).total, c: (await disc.listCandidates()).total, e: (await wallets.findWallet("solana", addr(2)))!.provenance.length };
    const s = await run(batch);
    expect(s).toMatchObject({ created: 0, provenanceAdded: 0, dropped: 0, cooldownSkipped: 0 });
    expect(s.alreadyKnown).toBe(3);
    expect({ w: (await wallets.listWallets({ status: "all" })).total, c: (await disc.listCandidates()).total, e: (await wallets.findWallet("solana", addr(2)))!.provenance.length }).toEqual(before);
    const c = (await disc.listCandidates()).items[0]!;
    expect(await disc.listStatusHistory(c.id)).toHaveLength(2); // creation (new) + enqueue (queued), not repeated
  });

  it("normalizes EVM-style casing so differently-cased input is the same wallet", async () => {
    const lower = "0xabcdef0123456789abcdef0123456789abcdef01";
    const upper = "0xABCDEF0123456789ABCDEF0123456789ABCDEF01";
    const s = await run([raw(1, { chain: "base", address: lower }), raw(1, { chain: "base", address: upper, dedupeKey: "other" })]);
    expect(s.created).toBe(1);
    expect((await wallets.listWallets({ status: "all" })).total).toBe(1);
  });
});

describe("ingestCandidates: rejections are logged with a reason code (D3)", () => {
  it("invalid addresses are logged and create nothing", async () => {
    const s = await run([raw(1, { address: "not-an-address" }), raw(2, { address: "" })]);
    expect(s).toMatchObject({ invalid: 2, created: 0 });
    const log = await disc.listRejections({ reasonCode: "invalid_address" });
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({ source: "early-buyers", chain: "solana" });
    expect((await wallets.listWallets({ status: "all" })).total).toBe(0);
  });

  it("known entities / built-in programs are logged and never become candidates", async () => {
    const jupiter = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
    const s = await run([raw(1, { address: SYSTEM_PROGRAM }), raw(2, { address: jupiter }), raw(3)]);
    expect(s).toMatchObject({ knownEntity: 2, created: 1 });
    expect((await disc.listRejections({ reasonCode: "known_entity" })).map((r) => r.rawAddress).sort()).toEqual([SYSTEM_PROGRAM, jupiter].sort());
  });

  it("user-added known entities and detected hubs are excluded too", async () => {
    await wallets.upsertKnownEntity({ chain: "solana", address: addr(5), kind: "exchange", label: "Some CEX", source: "manual" });
    const s = await run([raw(5), raw(6)], { hubAddresses: new Set([addr(6)]), });
    expect(s.knownEntity).toBe(2);
    expect(await disc.listRejections({ reasonCode: "hub_infrastructure" })).toHaveLength(1);
    expect(await disc.listRejections({ reasonCode: "known_entity" })).toHaveLength(1);
  });

  it("a discovery without evidence is rejected and logged; a seed list is exempt", async () => {
    const noEv = raw(1, { evidence: [] });
    const badTime = raw(2, { evidence: [{ signature: "s", time: "yesterday" }] });
    const empty = raw(3, { evidence: [{ time: "2026-11-28T00:00:00Z" }] }); // time alone proves nothing
    const seed = raw(4, { source: "seed:mine", reasonCode: "seed_list", evidence: [], dedupeKey: "seed:mine:x" });
    const s = await run([noEv, badTime, empty, seed]);
    expect(s).toMatchObject({ noEvidence: 3, created: 1 });
    expect(await disc.listRejections({ reasonCode: "missing_evidence" })).toHaveLength(3);
    const w = await wallets.findWallet("solana", addr(4));
    expect(w?.provenance[0]!.metadata.evidence).toEqual([{ time: "2026-11-28T10:00:00Z", note: "user seed list" }]);
    expect(hasUsableEvidence(seed)).toBe(true);
    expect(hasUsableEvidence(noEv)).toBe(false);
  });

  it("every logged rejection carries the run id", async () => {
    await run([raw(1, { address: "bad" })], { runId: "run-1" });
    expect((await disc.listRejections())[0]!.runId).toBe("run-1");
  });
});

describe("ingestCandidates: synthetic isolation", () => {
  it("live DB refuses synthetic input; demo DB refuses live input", async () => {
    const a = await run([raw(1)], { dataMode: "live", synthetic: true });
    expect(a).toMatchObject({ isolation: 1, created: 0 });
    const b = await run([raw(2)], { dataMode: "demo", synthetic: false });
    expect(b).toMatchObject({ isolation: 1, created: 0 });
    expect(await disc.listRejections({ reasonCode: "synthetic_isolation" })).toHaveLength(2);
    expect((await wallets.listWallets({ status: "all" })).total).toBe(0);
  });

  it("demo + synthetic is accepted and the wallet is flagged synthetic", async () => {
    const s = await run([raw(1)], { dataMode: "demo", synthetic: true });
    expect(s.created).toBe(1);
    expect((await wallets.findWallet("solana", addr(1)))?.isSynthetic).toBe(true);
  });

  it("an existing wallet of the other kind is never touched", async () => {
    await run([raw(1)], { dataMode: "live", synthetic: false });
    const s = await run([raw(1, { dedupeKey: "new" })], { dataMode: "live", synthetic: true });
    expect(s.isolation).toBe(1);
    expect((await wallets.findWallet("solana", addr(1)))?.provenance).toHaveLength(1);
  });
});

describe("ingestCandidates: archived / excluded wallets never reactivate", () => {
  it("excluded wallet: provenance recorded, candidate archived (wallet_excluded), wallet stays excluded", async () => {
    const { walletId } = await wallets.ingestDiscovery({ chain: "solana", address: addr(1), source: "manual", reason: "added" });
    await wallets.setStatus(walletId, "excluded", "not interested");
    const s = await run([raw(1)]);
    expect(s).toMatchObject({ archivedSkipped: 1, created: 0, alreadyKnown: 1, provenanceAdded: 1 });
    const c = await disc.getCandidateByWallet(walletId);
    expect(c).toMatchObject({ status: "archived", reasonCode: "wallet_excluded" });
    expect((await wallets.getWallet(walletId))?.status).toBe("excluded");
    expect((await wallets.getWallet(walletId))?.provenance).toHaveLength(2);
  });

  it("archived wallet with a queued candidate: candidate moves to archived (wallet_archived)", async () => {
    await run([raw(1)]);
    const w = (await wallets.findWallet("solana", addr(1)))!;
    const c = (await disc.getCandidateByWallet(w.id))!;
    await wallets.setStatus(w.id, "archived");
    await run([raw(1, { dedupeKey: "again" })]);
    expect(await disc.getCandidateByWallet(w.id)).toMatchObject({ status: "archived", reasonCode: "wallet_archived" });
    expect((await wallets.getWallet(w.id))?.status).toBe("archived");
  });

  it("a second run does not touch an already archived candidate", async () => {
    const { walletId } = await wallets.ingestDiscovery({ chain: "solana", address: addr(1), source: "manual", reason: "added" });
    await wallets.setStatus(walletId, "excluded");
    await run([raw(1)]);
    const c = (await disc.getCandidateByWallet(walletId))!;
    const h1 = (await disc.listStatusHistory(c.id)).length;
    await run([raw(1)]);
    expect((await disc.listStatusHistory(c.id)).length).toBe(h1);
  });

  it("an archived CANDIDATE on an active wallet is never restored by ingestion", async () => {
    await run([raw(1)]);
    const w = (await wallets.findWallet("solana", addr(1)))!;
    const c = (await disc.getCandidateByWallet(w.id))!;
    await disc.transitionCandidate(c.id, "archived", { actor: "user" });
    await run([raw(1, { source: "top-traders", dedupeKey: "k", reasonCode: "top_trader" })]);
    expect((await disc.getCandidate(c.id))?.status).toBe("archived");
  });
});

describe("ingestCandidates: rejected candidates (cooldown + distinct source)", () => {
  const rejectIt = async () => {
    await run([raw(1)]);
    const w = (await wallets.findWallet("solana", addr(1)))!;
    const c = (await disc.getCandidateByWallet(w.id))!;
    await disc.transitionCandidate(c.id, "investigating", { actor: "system:x" });
    await disc.transitionCandidate(c.id, "rejected", { actor: "system:x", reasonCode: "insufficient_activity" });
    return c.id;
  };
  const other = (over: Partial<RawCandidate> = {}) => raw(1, { source: "top-traders", reasonCode: "top_trader", dedupeKey: "kk", ...over });

  it("inside the 30-day cooldown: provenance only, status unchanged", async () => {
    const id = await rejectIt();
    clock = new Date("2026-12-10T00:00:00Z"); // 11 days
    const s = await run([other()]);
    expect(s).toMatchObject({ cooldownSkipped: 1, created: 0, provenanceAdded: 1 });
    expect((await disc.getCandidate(id))?.status).toBe("rejected");
  });

  it("after the cooldown but from the SAME source: still not requeued", async () => {
    const id = await rejectIt();
    clock = new Date("2027-01-15T00:00:00Z");
    const s = await run([raw(1, { dedupeKey: "later" })]);
    expect(s.cooldownSkipped).toBe(1);
    expect((await disc.getCandidate(id))?.status).toBe("rejected");
  });

  it("after the cooldown AND a new distinct source: requeued with code re_discovered", async () => {
    const id = await rejectIt();
    clock = new Date("2027-01-15T00:00:00Z");
    const s = await run([other()]);
    expect(s.created).toBe(1);
    expect(await disc.getCandidate(id)).toMatchObject({ status: "queued", reasonCode: "re_discovered" });
    const again = await run([other()]); // idempotent
    expect(again).toMatchObject({ created: 0, cooldownSkipped: 0 });
  });
});

describe("ingestCandidates: queue cap", () => {
  it("does not create wallets or candidates beyond the cap and counts dropped", async () => {
    const s = await run([raw(1), raw(2), raw(3), raw(4)], { queueCap: 2 });
    expect(s).toMatchObject({ created: 2, dropped: 2 });
    expect((await disc.listCandidates()).total).toBe(2);
    expect((await wallets.listWallets({ status: "all" })).total).toBe(2); // dropped ones left no wallet behind
  });

  it("counts existing new + queued candidates against the cap; other statuses do not count", async () => {
    await run([raw(1), raw(2)], { queueCap: 3 });
    const c = (await disc.getCandidateByWallet((await wallets.findWallet("solana", addr(2)))!.id))!;
    await disc.transitionCandidate(c.id, "archived", { actor: "user" }); // frees a slot
    const s = await run([raw(3), raw(4)], { queueCap: 2 });
    expect(s).toMatchObject({ created: 1, dropped: 1 });
  });

  it("an existing wallet with no candidate also respects the cap but keeps its provenance", async () => {
    await run([raw(1)], { queueCap: 1 });
    await wallets.ingestDiscovery({ chain: "solana", address: addr(2), source: "manual", reason: "added by hand" });
    const s = await run([raw(2)], { queueCap: 1 });
    expect(s).toMatchObject({ dropped: 1, created: 0, provenanceAdded: 1 });
  });
});

describe("ingestCandidates: no scoring side effects", () => {
  it("never writes scores or changes wallet status", async () => {
    await run([raw(1), raw(2)]);
    const page = await wallets.listWallets({ status: "all" });
    for (const w of page.items) {
      expect(w.latestScore).toBeNull();
      expect(w.status).toBe("active");
    }
  });
});
