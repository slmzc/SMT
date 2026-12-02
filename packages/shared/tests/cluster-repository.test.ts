import { describe, expect, it } from "vitest";
import { buildClusters, CLUSTER_RUNS_KEPT, ClusterFeedbackRefusedError, DEFAULT_CLUSTER_PARAMS, MemoryClusterRepository } from "../src";

const params = DEFAULT_CLUSTER_PARAMS;
const edges = (...pairs: [string, string][]) => pairs.map(([from, to]) => ({ from, to, kind: "transfer", confidence: 0.8, evidenceCount: 2 }));
const build = (...pairs: [string, string][]) => buildClusters("solana", edges(...pairs));
const save = (repo: MemoryClusterRepository, clusters = build(["A", "B"], ["B", "C"], ["X", "Y"])) =>
  repo.saveRun({ chain: "solana", clusters, params, edgeCount: 3, walletCount: 5 });
const review = (repo: MemoryClusterRepository, key: string, members: string[], verdict: "confirmed" | "dismissed", note = "checked the transfers manually") =>
  repo.recordFeedback({ chain: "solana", clusterKey: key, members, verdict, actor: "user", note });

describe("SMR-M10 cluster runs (memory store)", () => {
  it("saves every rebuild as a new numbered run and keeps the earlier ones", async () => {
    const repo = new MemoryClusterRepository();
    const r1 = await save(repo);
    const r2 = await save(repo);
    expect([r1.run.version, r2.run.version]).toEqual([1, 2]);
    expect(r1.diff).toBeNull();
    expect(r2.diff).toMatchObject({ added: [], removed: [], changed: [] });
    expect(r2.diff!.unchanged).toHaveLength(2);
    const runs = await repo.listRuns("solana");
    expect(runs.map((r) => r.version)).toEqual([2, 1]);
    expect(runs[0]).toMatchObject({ algorithm: "cluster-2", params, edgeCount: 3, walletCount: 5, clusterCount: 2 });
  });

  it("lists only the newest run's clusters; the same edges give the same keys in every run", async () => {
    const repo = new MemoryClusterRepository();
    const r1 = await save(repo);
    const r2 = await save(repo, build(["X", "Y"], ["C", "B"], ["B", "A"]));
    expect(r2.clusters.map((c) => c.key)).toEqual(r1.clusters.map((c) => c.key));
    const list = await repo.listClusters("solana");
    expect(list).toHaveLength(2);
    expect(new Set(list.map((c) => c.runId))).toEqual(new Set([r2.run.id]));
  });

  it("reports what changed against the previous run", async () => {
    const repo = new MemoryClusterRepository();
    await save(repo);
    const r2 = await save(repo, build(["A", "B"], ["B", "C"], ["C", "D"], ["P", "Q"]));
    expect(r2.diff!.changed).toHaveLength(1);
    expect(r2.diff!.added).toHaveLength(1);
    expect(r2.diff!.removed).toHaveLength(1);
  });

  it("an empty rebuild is saved too (clusters that dissolved are information) and shows no clusters", async () => {
    const repo = new MemoryClusterRepository();
    await save(repo);
    const r2 = await save(repo, []);
    expect(r2.run.clusterCount).toBe(0);
    expect(r2.diff!.removed).toHaveLength(2);
    expect(await repo.listClusters("solana")).toEqual([]);
    expect((await repo.listRuns("solana")).map((r) => r.version)).toEqual([2, 1]);
  });

  it("keeps a bounded history", async () => {
    const repo = new MemoryClusterRepository();
    for (let i = 0; i < CLUSTER_RUNS_KEPT + 5; i++) await save(repo);
    const runs = await repo.listRuns("solana", 100);
    expect(runs).toHaveLength(CLUSTER_RUNS_KEPT);
    expect(runs[0]!.version).toBe(CLUSTER_RUNS_KEPT + 5);
  });

  it("keeps chains separate", async () => {
    const repo = new MemoryClusterRepository();
    await save(repo);
    await repo.saveRun({ chain: "base", clusters: buildClusters("base", edges(["0xa", "0xb"])), params, edgeCount: 1, walletCount: 2 });
    expect((await repo.latestRun("base"))!.version).toBe(1);
    expect((await repo.latestRun("solana"))!.version).toBe(1);
    expect(await repo.listClusters("base")).toHaveLength(1);
    expect(await repo.listClusters()).toHaveLength(3);
  });
});

describe("SMR-M10 cluster feedback (memory store)", () => {
  it("a dismissal survives a rebuild with the same members and hides the cluster when asked", async () => {
    const repo = new MemoryClusterRepository();
    const r1 = await save(repo);
    const target = r1.clusters.find((c) => c.size === 3)!;
    await review(repo, target.key, target.members, "dismissed");
    await save(repo);
    expect(await repo.listClusters("solana")).toHaveLength(2); // default: nothing is hidden
    const visible = await repo.listClusters("solana", { includeDismissed: false });
    expect(visible.map((c) => c.size)).toEqual([2]);
  });

  it("does not carry a dismissal over to a cluster whose members changed", async () => {
    const repo = new MemoryClusterRepository();
    const r1 = await save(repo);
    const target = r1.clusters.find((c) => c.size === 3)!;
    await review(repo, target.key, target.members, "dismissed");
    await save(repo, build(["A", "B"], ["B", "C"], ["C", "D"], ["X", "Y"]));
    const visible = await repo.listClusters("solana", { includeDismissed: false });
    expect(visible.map((c) => c.size).sort()).toEqual([2, 4]);
  });

  it("keeps the whole decision history, newest first; the latest decision wins", async () => {
    const repo = new MemoryClusterRepository();
    const r1 = await save(repo);
    const t = r1.clusters[0]!;
    await review(repo, t.key, t.members, "dismissed", "first look: shared exchange wallet");
    await review(repo, t.key, t.members, "confirmed", "second look: direct transfers both ways");
    const all = await repo.listFeedback("solana");
    expect(all.map((f) => f.verdict)).toEqual(["confirmed", "dismissed"]);
    const latest = await repo.listFeedback("solana", { latestPerCluster: true });
    expect(latest.map((f) => f.verdict)).toEqual(["confirmed"]);
    expect((await repo.listClusters("solana", { includeDismissed: false })).map((c) => c.key)).toContain(t.key);
  });

  it("decisions survive pruning of old runs", async () => {
    const repo = new MemoryClusterRepository();
    const r1 = await save(repo);
    const t = r1.clusters[0]!;
    await review(repo, t.key, t.members, "confirmed");
    for (let i = 0; i < CLUSTER_RUNS_KEPT + 2; i++) await save(repo);
    expect(await repo.listFeedback("solana")).toHaveLength(1);
  });

  it("refuses an invalid decision and stores nothing", async () => {
    const repo = new MemoryClusterRepository();
    const r1 = await save(repo);
    const t = r1.clusters[0]!;
    await expect(review(repo, t.key, t.members, "dismissed", "short")).rejects.toBeInstanceOf(ClusterFeedbackRefusedError);
    expect(await repo.listFeedback()).toEqual([]);
  });
});
