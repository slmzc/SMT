import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const A = "0x" + "a".repeat(40), B = "0x" + "b".repeat(40);
const saved: { chain: string; clusters: { members: string[] }[]; walletCount: number }[] = [];
vi.mock("../src/lib/repository", () => ({
  getRepository: async () => ({
    listWallets: async () => ({ items: [{ id: "1", chain: "base", address: A }, { id: "2", chain: "base", address: B }] }),
    listRelationships: async () => [{ chain: "base", from: A, to: B, type: "transfer", confidence: 0.7, evidenceCount: 8, viaInfrastructure: false }],
  }),
  getClusterRepository: async () => ({
    listClusters: async () => [],
    saveRun: async (r: (typeof saved)[number]) => { saved.push(r); return { run: { version: 1 }, clusters: r.clusters, diff: null }; },
  }),
}));

const { rebuildClusters } = await import("../src/lib/clusters");

describe("clusters on EVM chains", () => {
  it("saves a run per chain that has links and keeps chains apart", async () => {
    const r = await rebuildClusters();
    expect(saved.map((s) => [s.chain, s.clusters.length, s.walletCount])).toEqual([["solana", 0, 0], ["base", 1, 2]]);
    expect(r.clusters).toBe(1);
  });
});
