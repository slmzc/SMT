import { describe, expect, it } from "vitest";
import {
  DEFAULT_RETRY_SCHEDULE,
  MAX_ATTEMPTS,
  MemoryDiscoveryRepository,
  MemoryWalletRepository,
  PRIORITY_VERSION,
  computePriority,
  scheduleRetry,
} from "../src";

const W1 = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const W2 = "DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK";
const W3 = "5ZWj7a1f8tWkjBESHKgrLmXshuXxqeY9SYcfbshpAqPG";

describe("computePriority (M4.6)", () => {
  it("is deterministic: identical input yields identical priority & components", () => {
    const input = {
      source: "early-buyers",
      reasonCode: "early_buyer",
      evidence: [{ time: "2026-11-29T11:00:00.000Z", amount: 12 }],
      corroboratorSources: ["top-traders"],
      distinctMints: 2,
      storedTrades: 15,
      now: "2026-11-29T12:00:00.000Z",
    };
    const a = computePriority(input);
    const b = computePriority(input);
    expect(a).toEqual(b);
    expect(a.version).toBe(PRIORITY_VERSION);
    expect(a.priority).toBeGreaterThan(0);
    expect(a.priority).toBeLessThanOrEqual(100);
  });

  it("ranks seed/recurrence > early-buyers > large-holders > funders and penalizes previouslyRejected", () => {
    const now = "2026-11-29T12:00:00.000Z";
    const ev = [{ time: "2026-11-29T11:30:00.000Z" }];
    const seed = computePriority({ source: "seed", reasonCode: "seed_list", evidence: ev, now });
    const eb = computePriority({ source: "early-buyers", reasonCode: "early_buyer", evidence: ev, now });
    const lh = computePriority({ source: "large-holders", reasonCode: "large_holder", evidence: ev, now });
    const fnd = computePriority({ source: "funders", reasonCode: "observed_funder", evidence: ev, now });
    const ebRejected = computePriority({ source: "early-buyers", reasonCode: "early_buyer", evidence: ev, previouslyRejected: true, now });

    expect(seed.priority).toBeGreaterThan(eb.priority);
    expect(eb.priority).toBeGreaterThan(lh.priority);
    expect(lh.priority).toBeGreaterThan(fnd.priority);
    expect(eb.priority - ebRejected.priority).toBe(10);
  });

  it("clamps priority to [0, 100]", () => {
    const max = computePriority({
      source: "seed",
      reasonCode: "seed_list",
      evidence: [{ time: "2026-11-29T12:00:00.000Z", amount: 1_000_000 }],
      corroboratorSources: ["a", "b", "c", "d", "e"],
      distinctMints: 10,
      storedTrades: 10_000,
      now: "2026-11-29T12:00:00.000Z",
    });
    expect(max.priority).toBe(100);

    const min = computePriority({
      source: "unknown",
      reasonCode: "other",
      evidence: [],
      previouslyRejected: true,
      now: "2026-11-29T12:00:00.000Z",
    });
    expect(min.priority).toBeGreaterThanOrEqual(0);
  });
});

describe("scheduleRetry & queue mechanics (M4.6)", () => {
  it("scheduleRetry follows 5m -> 30m -> 2h and returns null when exhausted", () => {
    const base = "2026-11-29T12:00:00.000Z";
    expect(DEFAULT_RETRY_SCHEDULE.delaysMinutes).toEqual([5, 30, 120]);
    expect(MAX_ATTEMPTS).toBe(3);

    expect(scheduleRetry(0, base)).toBe("2026-11-29T12:05:00.000Z");
    expect(scheduleRetry(1, base)).toBe("2026-11-29T12:30:00.000Z");
    expect(scheduleRetry(2, base)).toBe("2026-11-29T14:00:00.000Z");
    expect(scheduleRetry(3, base)).toBeNull();
  });

  it("claims highest priority first, never double-claims, releases expired leases, and exhausts retries", async () => {
    const wallets = new MemoryWalletRepository();
    const discovery = new MemoryDiscoveryRepository({ wallets });

    const w1 = (await wallets.ingestDiscovery({ chain: "solana", address: W1, source: "seed:a", dedupeKey: "1", reason: "r", seenAt: "2026-11-29T10:00:00Z" })).walletId;
    const w2 = (await wallets.ingestDiscovery({ chain: "solana", address: W2, source: "seed:a", dedupeKey: "2", reason: "r", seenAt: "2026-11-29T10:00:00Z" })).walletId;
    const w3 = (await wallets.ingestDiscovery({ chain: "solana", address: W3, source: "seed:a", dedupeKey: "3", reason: "r", seenAt: "2026-11-29T10:00:00Z" })).walletId;

    const c1 = (await discovery.createCandidate({ walletId: w1, reasonCode: "seed_list", reason: "r", priority: 20, actor: "seed" })).candidate;
    const c2 = (await discovery.createCandidate({ walletId: w2, reasonCode: "seed_list", reason: "r", priority: 80, actor: "seed" })).candidate;
    const c3 = (await discovery.createCandidate({ walletId: w3, reasonCode: "seed_list", reason: "r", priority: 50, actor: "seed" })).candidate;

    await discovery.transitionCandidate(c1.id, "queued", { actor: "worker" });
    await discovery.transitionCandidate(c2.id, "queued", { actor: "worker" });
    await discovery.transitionCandidate(c3.id, "queued", { actor: "worker" });

    // Claim limit 2: gets c2 (prio 80) then c3 (prio 50)
    const claimed = await discovery.claimCandidates({ limit: 2, leaseSeconds: 600, now: "2026-11-29T12:00:00Z" });
    expect(claimed.map((c) => c.id)).toEqual([c2.id, c3.id]);
    expect(claimed[0]!.attempts).toBe(1);

    // Second claim while c2/c3 leased: only c1 left
    const claimed2 = await discovery.claimCandidates({ limit: 2, leaseSeconds: 600, now: "2026-11-29T12:05:00Z" });
    expect(claimed2.map((c) => c.id)).toEqual([c1.id]);

    // Before lease expires: 0 released
    expect(await discovery.releaseExpiredLeases("2026-11-29T12:09:00Z")).toBe(0);
    // After 600s lease expires for c2 & c3 (12:10:01Z): 2 released
    expect(await discovery.releaseExpiredLeases("2026-11-29T12:10:01Z")).toBe(2);
    const c2After = await discovery.getCandidate(c2.id);
    expect(c2After?.status).toBe("queued");

    // Exhaust retries on c1 (currently investigating)
    const exhausted = await discovery.scheduleCandidateRetry(c1.id, {
      nextAttemptAt: null,
      lastError: "timeout",
      actor: "worker",
      now: "2026-11-29T12:11:00Z",
    });
    expect(exhausted.status).toBe("rejected");
    expect(exhausted.reasonCode).toBe("retry_exhausted");
  });
});
