import { describe, expect, it } from "vitest";
import {
  MemoryDiscoveryRepository,
  MemoryWalletRepository,
  computePriority,
  holderMintCounts,
  scanAndIngestHolders,
  scanToken,
  type LargeHolderProvider,
} from "../src";

const NOW = "2026-11-29T12:00:00.000Z";
const W1 = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const mints = ["A", "B", "C", "D"].map((x) => `TokenMint${x}${"1".repeat(33)}`);

describe("M4 review fixes (v0.4.1)", () => {
  it("priority: recency never exceeds its documented maximum of 15, even for future-dated evidence", () => {
    const p = computePriority({ source: "seed", reasonCode: "seed_list", evidence: [{ time: "2026-12-05T00:00:00Z", signature: "s" }], now: NOW });
    expect(p.components.recency).toBe(15);
    expect(p.priority).toBeLessThanOrEqual(100);
  });

  it("holders: infra suppression works in the real pipeline (counts come from stored events, not a test-only argument)", async () => {
    const wallets = new MemoryWalletRepository();
    const discovery = new MemoryDiscoveryRepository({ wallets });
    const prov: LargeHolderProvider = { id: "helius", async fetchTopHolders() { return { holders: [{ address: "ta", owner: W1, amount: "1000000000", decimals: 6 }], complete: true, rateLimited: false }; } };
    const ingest = { dataMode: "demo" as const, synthetic: true, actor: "system:test", now: () => new Date(NOW) };
    // wallet is a top holder of 3 different mints -> the 4th scan must treat it as infrastructure
    for (const [i, mint] of mints.slice(0, 3).entries()) {
      const r = await scanAndIngestHolders(wallets, discovery, prov, { mint, dailyCap: 100, seenAt: `2026-11-2${i}T12:00:00.000Z`, ingest });
      expect(r.suppressedInfra).toBe(0);
    }
    expect((await holderMintCounts(wallets, true)).get(W1)).toBe(3);
    const r4 = await scanAndIngestHolders(wallets, discovery, prov, { mint: mints[3]!, dailyCap: 100, seenAt: NOW, ingest });
    expect(r4.suppressedInfra).toBe(1);
    expect(r4.candidates).toHaveLength(0);
  });

  it("holders: a partial provider list is labelled in the stored reason (never plain 'Large holder')", async () => {
    const wallets = new MemoryWalletRepository();
    const discovery = new MemoryDiscoveryRepository({ wallets });
    const prov: LargeHolderProvider = { id: "helius", async fetchTopHolders() { return { holders: [{ address: "ta", owner: W1, amount: "1000000000", decimals: 6 }], complete: false, rateLimited: false }; } };
    const r = await scanAndIngestHolders(wallets, discovery, prov, { mint: mints[0]!, dailyCap: 100, seenAt: NOW, ingest: { dataMode: "demo", synthetic: true, now: () => new Date(NOW) } });
    expect(r.partial).toBe(true);
    expect(r.candidates[0]!.reason).toContain("partial list");
    expect(r.candidates[0]!.reason).toContain("may not be among the very largest");
  });
});

describe("M4 hardening (v0.4.2)", () => {
  it("holder scan rotation uses its own timestamp and never touches the token-scan timestamp", async () => {
    const discovery = new MemoryDiscoveryRepository({ wallets: new MemoryWalletRepository() });
    const t = await discovery.upsertTarget({ chain: "solana", mint: mints[0]! });
    expect(t.holdersScannedAt).toBeNull();
    const after = await discovery.markTargetHoldersScanned(t.id, NOW);
    expect(after).toMatchObject({ holdersScannedAt: NOW, lastScannedAt: null });
  });

  it("target changes are audited when an actor is given (added, disabled, deleted)", async () => {
    const discovery = new MemoryDiscoveryRepository({ wallets: new MemoryWalletRepository() });
    const t = await discovery.upsertTarget({ chain: "solana", mint: mints[1]!, label: "x" }, "user:radar");
    await discovery.setTargetEnabled(t.id, false, "user:radar");
    await discovery.deleteTarget(t.id, "user:radar");
    const actions = (await discovery.listAudit()).map((a) => a.action).reverse();
    expect(actions).toEqual(["discovery.target.added", "discovery.target.enabled", "discovery.target.deleted"]);
  });

  it("token scan: a failed provider request still counts one call against the daily budget", async () => {
    const wallets = new MemoryWalletRepository();
    const discovery = new MemoryDiscoveryRepository({ wallets });
    const provider = { id: "helius", async fetchTokenSwapHistory() { throw new Error("fetch failed"); } } as unknown as Parameters<typeof scanToken>[2];
    await expect(scanToken(wallets, discovery, provider, { mint: mints[2]!, dailyCap: 10, ingest: { dataMode: "demo", synthetic: true, now: () => new Date(NOW) } })).rejects.toThrow("fetch failed");
    expect(await wallets.getProviderUsage("helius", "2026-11-29")).toBe(1);
  });
});
