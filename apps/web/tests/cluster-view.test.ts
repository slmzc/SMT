import { describe, expect, it } from "vitest";
import { clusterKey, type ClusterFeedback, type StoredCluster } from "@smia/shared";
import { buildClusterRows, describeClusterDiff, evidenceLine, REVIEW_BADGE } from "../src/lib/cluster-view";

const mk = (members: string[], evidence: Record<string, unknown> = {}): StoredCluster => ({
  id: `id-${members.join("")}`, key: clusterKey("solana", members), runId: "run", chain: "solana", label: "Cluster", size: members.length, members, evidence, createdAt: "2026-12-02T10:00:00.000Z",
});
const decision = (c: StoredCluster, verdict: "confirmed" | "dismissed"): ClusterFeedback => ({ id: "f", chain: "solana", clusterKey: c.key, members: c.members, verdict, actor: "user", note: "reviewed the transfers by hand", createdAt: "2026-12-02T11:00:00.000Z" });

describe("cluster view helpers", () => {
  const a = mk(["A", "B", "C"]);
  const b = mk(["X", "Y"]);
  const grown = mk(["X", "Y", "Z"]);

  it("hides dismissed clusters unless asked, and counts them", () => {
    const hidden = buildClusterRows([a, b], [decision(a, "dismissed")], { showDismissed: false });
    expect(hidden.rows.map((r) => r.cluster.key)).toEqual([b.key]);
    expect(hidden.hiddenDismissed).toBe(1);
    const shown = buildClusterRows([a, b], [decision(a, "dismissed")], { showDismissed: true });
    expect(shown.rows).toHaveLength(2);
    expect(shown.hiddenDismissed).toBe(0);
  });

  it("puts changed and unreviewed clusters before decided ones", () => {
    const rows = buildClusterRows([a, grown], [decision(a, "confirmed"), decision(b, "dismissed")], { showDismissed: true }).rows;
    expect(rows.map((r) => r.review.status)).toEqual(["changed", "confirmed"]);
  });

  it("every status has a badge and the changed hint says the old decision is not applied", () => {
    for (const s of ["unreviewed", "confirmed", "dismissed", "changed"] as const) expect(REVIEW_BADGE[s].text).toBeTruthy();
    expect(REVIEW_BADGE.changed.hint).toMatch(/not applied/);
    expect(REVIEW_BADGE.confirmed.hint).toMatch(/not proof/);
  });

  it("summarises stored evidence and tolerates old or odd JSON", () => {
    expect(evidenceLine({ edgeCount: 2, evidenceCount: 3, kinds: { funding: 1, transfer: 1 }, minConfidence: 0.4, avgConfidence: 0.6 })).toBe("2 edges (3 evidence records) · 1 funding, 1 transfer · edge confidence min 0.4 / avg 0.6");
    expect(evidenceLine({})).toMatch(/built before versioning/);
    expect(evidenceLine({ edgeCount: "many", kinds: "x" })).toMatch(/built before versioning/);
  });

  it("describes a rebuild for the person", () => {
    expect(describeClusterDiff(1, 3, null)).toMatch(/first run/);
    expect(describeClusterDiff(4, 5, { unchanged: ["a", "b"], changed: ["c"] as never, added: [], removed: ["d"] as never })).toBe("Run 4 saved: 5 cluster(s) — 2 unchanged, 1 changed, 0 new, 1 gone compared with the previous run.");
  });
});
