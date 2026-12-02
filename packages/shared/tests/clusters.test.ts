import { describe, expect, it } from "vitest";
import {
  buildClusters,
  CLUSTER_ALGORITHM_VERSION,
  ClusterFeedbackRefusedError,
  clusterKey,
  DEFAULT_CLUSTER_PARAMS,
  diffClusters,
  jaccard,
  resolveClusterParams,
  reviewCluster,
  validateClusterFeedback,
  withoutDismissed,
  type ClusterFeedback,
} from "../src/clusters";

describe("SMR-M10 clusters", () => {
  it("groups connected wallets into one cluster", () => {
    const clusters = buildClusters("solana", [
      { from: "A", to: "B" },
      { from: "B", to: "C" },
    ]);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.size).toBe(3);
  });
  it("separates disconnected components", () => {
    const clusters = buildClusters("solana", [
      { from: "A", to: "B" },
      { from: "C", to: "D" },
    ]);
    expect(clusters).toHaveLength(2);
  });
  it("never clusters through infrastructure or weak edges", () => {
    const clusters = buildClusters("solana", [
      { from: "A", to: "EXCHANGE", viaInfrastructure: true },
      { from: "B", to: "EXCHANGE", viaInfrastructure: true },
      { from: "C", to: "D", confidence: 0.1 },
    ]);
    expect(clusters).toHaveLength(0);
  });
  it("ignores self edges and singleton nodes", () => {
    const clusters = buildClusters("solana", [{ from: "A", to: "A" }, { from: "B", to: "B" }]);
    expect(clusters).toHaveLength(0);
  });
});

const fb = (over: Partial<ClusterFeedback> & Pick<ClusterFeedback, "clusterKey" | "members" | "verdict">): ClusterFeedback => ({
  id: over.id ?? "f",
  chain: over.chain ?? "solana",
  actor: "user",
  note: "reviewed the transfers by hand",
  createdAt: over.createdAt ?? "2026-12-02T10:00:00.000Z",
  ...over,
});

describe("SMR-M10 cluster identity and reproducibility", () => {
  const edges = [
    { from: "C", to: "B", kind: "transfer", confidence: 0.8, evidenceCount: 3 },
    { from: "A", to: "B", kind: "funding", confidence: 0.6, evidenceCount: 1 },
    { from: "X", to: "Y", kind: "transfer", confidence: 0.5, evidenceCount: 2 },
  ];

  it("gives the same clusters, member order and keys for the same edges in any order", () => {
    const a = buildClusters("solana", edges);
    const b = buildClusters("solana", [...edges].reverse().map((e) => ({ ...e, from: e.to, to: e.from })));
    expect(b.map((c) => c.key)).toEqual(a.map((c) => c.key));
    expect(a[0]!.members).toEqual(["A", "B", "C"]);
    expect(a[0]!.id).toBe(a[0]!.key);
  });

  it("keys depend on chain and members only, and change when a member is added", () => {
    expect(clusterKey("solana", ["B", "A"])).toBe(clusterKey("solana", ["A", "B", "A"]));
    expect(clusterKey("solana", ["A", "B"])).not.toBe(clusterKey("base", ["A", "B"]));
    expect(clusterKey("solana", ["A", "B"])).not.toBe(clusterKey("solana", ["A", "B", "C"]));
    expect(clusterKey("solana", ["A", "B"])).toMatch(/^cl-[0-9a-f]{16}$/);
  });

  it("counts an edge once when both endpoints report it, and summarises the evidence", () => {
    const [c] = buildClusters("solana", [
      { from: "A", to: "B", kind: "transfer", confidence: 0.8, evidenceCount: 2 },
      { from: "B", to: "A", kind: "transfer", confidence: 0.8, evidenceCount: 2 },
      { from: "B", to: "C", kind: "funding", confidence: 0.4, evidenceCount: 1 },
    ]);
    expect(c!.evidence).toMatchObject({ method: "connected-components", algorithm: CLUSTER_ALGORITHM_VERSION, edgeCount: 2, evidenceCount: 3, kinds: { funding: 1, transfer: 1 }, minConfidence: 0.4, avgConfidence: 0.6 });
  });

  it("orders clusters by size, then key", () => {
    const out = buildClusters("solana", edges);
    expect(out.map((c) => c.size)).toEqual([3, 2]);
  });

  it("falls back to defaults for invalid parameters instead of throwing", () => {
    expect(resolveClusterParams()).toEqual(DEFAULT_CLUSTER_PARAMS);
    expect(resolveClusterParams({ minConfidence: 2, minEvidence: 0 })).toEqual(DEFAULT_CLUSTER_PARAMS);
    expect(resolveClusterParams({ minConfidence: Number.NaN, minEvidence: 1.5 })).toEqual(DEFAULT_CLUSTER_PARAMS);
    expect(resolveClusterParams({ minConfidence: 0.7, minEvidence: 3 })).toEqual({ minConfidence: 0.7, minEvidence: 3 });
  });

  it("applies the evidence-count threshold", () => {
    expect(buildClusters("solana", [{ from: "A", to: "B", evidenceCount: 1 }], { minEvidence: 2 })).toHaveLength(0);
    expect(buildClusters("solana", [{ from: "A", to: "B", evidenceCount: 2 }], { minEvidence: 2 })).toHaveLength(1);
  });
});

describe("SMR-M10 run-to-run diff", () => {
  const c = (...m: string[]) => ({ key: clusterKey("solana", m), members: m });
  it("separates unchanged, added, removed and changed clusters", () => {
    const prev = [c("A", "B", "C"), c("D", "E"), c("P", "Q")];
    const next = [c("A", "B", "C"), c("D", "E", "F"), c("X", "Y")];
    const d = diffClusters(prev, next);
    expect(d.unchanged).toEqual([prev[0]!.key]);
    expect(d.changed).toEqual([{ from: prev[1]!.key, to: next[1]!.key, overlap: 0.667 }]);
    expect(d.added).toEqual([next[2]!.key]);
    expect(d.removed).toEqual([prev[2]!.key]);
  });
  it("pairs a changed cluster with one previous cluster only", () => {
    const prev = [c("A", "B", "C", "D")];
    const next = [c("A", "B", "C"), c("A", "B", "D")];
    const d = diffClusters(prev, next);
    expect(d.changed).toHaveLength(1);
    expect(d.added).toHaveLength(1);
    expect(d.removed).toHaveLength(0);
  });
  it("jaccard of disjoint and identical sets", () => {
    expect(jaccard(["A"], ["B"])).toBe(0);
    expect(jaccard(["A", "B"], ["B", "A"])).toBe(1);
    expect(jaccard([], [])).toBe(0);
  });
});

describe("SMR-M10 feedback validation and review state", () => {
  const members = ["A", "B", "C"];
  const key = clusterKey("solana", members);
  const ok = { chain: "solana" as const, clusterKey: key, members, verdict: "dismissed" as const, actor: " user ", note: "  shared exchange deposit, not one owner  " };

  it("accepts a valid decision and trims it", () => {
    expect(validateClusterFeedback(ok)).toMatchObject({ actor: "user", note: "shared exchange deposit, not one owner", members: ["A", "B", "C"] });
  });
  it.each([
    ["short note", { note: "too short" }],
    ["blank note", { note: "          " }],
    ["long note", { note: "x".repeat(501) }],
    ["control characters", { note: "valid length\u0000 with a nul byte" }],
    ["no actor", { actor: "  " }],
    ["bad verdict", { verdict: "maybe" as never }],
    ["one wallet", { members: ["A"], clusterKey: clusterKey("solana", ["A"]) }],
    ["forged key", { clusterKey: "cl-0000000000000000" }],
  ])("refuses %s", (_name, patch) => {
    expect(() => validateClusterFeedback({ ...ok, ...patch })).toThrow(ClusterFeedbackRefusedError);
  });

  const cluster = { chain: "solana" as const, key, members };
  it("is unreviewed without a decision", () => {
    expect(reviewCluster(cluster, [])).toEqual({ status: "unreviewed", feedback: null, overlap: null });
  });
  it("applies the newest decision for the exact member set", () => {
    const a = fb({ id: "1", clusterKey: key, members, verdict: "dismissed", createdAt: "2026-12-01T00:00:00.000Z" });
    const b = fb({ id: "2", clusterKey: key, members, verdict: "confirmed", createdAt: "2026-12-02T00:00:00.000Z" });
    expect(reviewCluster(cluster, [a, b]).status).toBe("confirmed");
    expect(reviewCluster(cluster, [b, a]).status).toBe("confirmed");
  });
  it("does NOT apply a decision to a changed member set, but reports it", () => {
    const old = fb({ clusterKey: key, members, verdict: "dismissed" });
    const grown = { chain: "solana" as const, key: clusterKey("solana", [...members, "D"]), members: [...members, "D"] };
    const r = reviewCluster(grown, [old]);
    expect(r.status).toBe("changed");
    expect(r.feedback?.verdict).toBe("dismissed");
    expect(r.overlap).toBe(0.75);
  });
  it("ignores unrelated and other-chain decisions", () => {
    const other = fb({ clusterKey: clusterKey("solana", ["X", "Y"]), members: ["X", "Y"], verdict: "dismissed" });
    const otherChain = fb({ chain: "base", clusterKey: key, members, verdict: "dismissed" });
    expect(reviewCluster(cluster, [other, otherChain]).status).toBe("unreviewed");
  });
  it("withoutDismissed hides only exact dismissed clusters", () => {
    const dismissed = fb({ clusterKey: key, members, verdict: "dismissed" });
    const grown = { chain: "solana" as const, key: clusterKey("solana", [...members, "D"]), members: [...members, "D"] };
    expect(withoutDismissed([cluster, grown], [dismissed])).toEqual([grown]);
    expect(withoutDismissed([cluster], [{ ...dismissed, verdict: "confirmed" }])).toEqual([cluster]);
  });
});
