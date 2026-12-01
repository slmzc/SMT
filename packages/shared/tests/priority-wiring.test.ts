import { beforeEach, describe, expect, it } from "vitest";
import {
  MemoryDiscoveryRepository,
  MemoryWalletRepository,
  computePriority,
  ingestCandidates,
  priorityInputFromRaw,
  sourceKindOf,
  type RawCandidate,
} from "../src";

const LETTERS = "abcdefghijkmnopqrstuvwxyz";
const addr = (n: number) => `Ab${LETTERS[Math.floor(n / 25)]}${LETTERS[n % 25]}${"x".repeat(40)}`;
let clock = new Date("2026-11-29T12:00:00Z");
let wallets: MemoryWalletRepository;
let disc: MemoryDiscoveryRepository;

const raw = (n: number, over: Partial<RawCandidate> = {}): RawCandidate => ({
  chain: "solana",
  address: addr(n),
  source: "early-buyers",
  reasonCode: "early_buyer",
  reason: "Early buyer of token X",
  dedupeKey: `mintX:sig${n}`,
  seenAt: "2026-11-29T11:00:00Z",
  evidence: [{ signature: `sig${n}`, mint: "MintX", time: "2026-11-29T11:00:00Z" }],
  ...over,
});
const run = (items: RawCandidate[]) => ingestCandidates(wallets, disc, items, { dataMode: "live", now: () => clock });

beforeEach(() => {
  clock = new Date("2026-11-29T12:00:00Z");
  wallets = new MemoryWalletRepository(() => clock);
  disc = new MemoryDiscoveryRepository({ now: () => clock, wallets });
});

describe("M4.6 wiring: priority + enqueue on ingest", () => {
  it("new candidates are created with a computed priority and enqueued (new -> queued) with history", async () => {
    await run([raw(1)]);
    const w = (await wallets.findWallet("solana", addr(1)))!;
    const c = (await disc.getCandidateByWallet(w.id))!;
    const expected = computePriority(priorityInputFromRaw(raw(1), { now: clock.toISOString() }));
    expect(c).toMatchObject({ status: "queued", priority: expected.priority, priorityVersion: "prio-1" });
    expect(c.priorityComponents).toEqual(expected.components);
    const h = await disc.listStatusHistory(c.id);
    expect(h.map((x) => `${x.from}>${x.to}`)).toEqual(["null>new", "new>queued"]);
  });

  it("seed list sources use the seed weight (seed:<slug> -> seed)", async () => {
    expect(sourceKindOf("seed:my-list")).toBe("seed");
    await run([raw(1, { source: "seed:my-list", reasonCode: "seed_list", dedupeKey: "seed:my-list:a", evidence: [] })]);
    const c = (await disc.getCandidateByWallet((await wallets.findWallet("solana", addr(1)))!.id))!;
    expect(c.priorityComponents.source_weight).toBe(30);
  });

  it("new provenance from another source recomputes (raises) the priority of a waiting candidate", async () => {
    await run([raw(1)]);
    const id = (await wallets.findWallet("solana", addr(1)))!.id;
    const before = (await disc.getCandidateByWallet(id))!.priority;
    await run([raw(1, { source: "top-traders", reasonCode: "top_trader", dedupeKey: "mintY:vol", evidence: [{ mint: "MintY", signature: "sigY", time: "2026-11-29T11:30:00Z" }] })]);
    const after = (await disc.getCandidateByWallet(id))!;
    expect(after.status).toBe("queued");
    expect(after.priority).toBeGreaterThan(before);
    expect(after.priorityComponents.corroboration).toBeGreaterThan(0);
  });

  it("re-running the same input leaves priority and history unchanged (idempotent)", async () => {
    await run([raw(1)]);
    const id = (await wallets.findWallet("solana", addr(1)))!.id;
    const c1 = (await disc.getCandidateByWallet(id))!;
    await run([raw(1)]);
    const c2 = (await disc.getCandidateByWallet(id))!;
    expect(c2.priority).toBe(c1.priority);
    expect(await disc.listStatusHistory(c2.id)).toHaveLength(2);
  });

  it("a rejected candidate re-discovered from a NEW source after the cooldown is requeued with the rejected penalty", async () => {
    await run([raw(1)]);
    const id = (await wallets.findWallet("solana", addr(1)))!.id;
    const c = (await disc.getCandidateByWallet(id))!;
    await disc.transitionCandidate(c.id, "investigating", { actor: "worker" });
    await disc.transitionCandidate(c.id, "rejected", { actor: "worker", reasonCode: "insufficient_activity" });
    clock = new Date(clock.getTime() + 31 * 86_400_000);
    await run([raw(1, { source: "top-traders", reasonCode: "top_trader", dedupeKey: "k2", evidence: [{ mint: "MintY", signature: "s2", time: clock.toISOString() }] })]);
    const after = (await disc.getCandidateByWallet(id))!;
    expect(after).toMatchObject({ status: "queued", reasonCode: "re_discovered" });
    expect(after.priorityComponents.penalty_prev_rejected).toBe(-10);
  });

  it("the queue cap still counts new + queued together", async () => {
    const s = await ingestCandidates(wallets, disc, [raw(1), raw(2), raw(3)], { dataMode: "live", now: () => clock, queueCap: 2 });
    expect(s).toMatchObject({ created: 2, dropped: 1 });
    expect((await disc.countByStatus()).queued).toBe(2);
  });
});
