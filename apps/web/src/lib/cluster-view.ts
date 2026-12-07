import type { ClusterDiff, ClusterFeedback, ClusterReview, ClusterReviewStatus, StoredCluster } from "@smia/shared";
import { reviewCluster } from "@smia/shared";

/** One line for the person: what a rebuild changed. */
export function describeClusterDiff(version: number, clusters: number, diff: ClusterDiff | null): string {
  if (!diff) return `Run ${version} saved: ${clusters} cluster(s). This is the first run, so there is nothing to compare with.`;
  const parts = [`${diff.unchanged.length} unchanged`, `${diff.changed.length} changed`, `${diff.added.length} new`, `${diff.removed.length} gone`];
  return `Run ${version} saved: ${clusters} cluster(s) — ${parts.join(", ")} compared with the previous run.`;
}

type Tone = "neutral" | "good" | "warn" | "bad" | "info" | "accent";

export const REVIEW_BADGE: Record<ClusterReviewStatus, { tone: Tone; text: string; hint: string }> = {
  unreviewed: { tone: "neutral", text: "Not reviewed", hint: "No decision has been recorded for this exact member set." },
  confirmed: { tone: "good", text: "Confirmed by you", hint: "You judged this group worth treating as related. This is a judgement, not proof of common ownership." },
  dismissed: { tone: "bad", text: "Dismissed by you", hint: "You judged this group as not meaningfully related." },
  changed: { tone: "warn", text: "Changed since review", hint: "The member set differs from the one you reviewed, so the old decision is not applied. Review it again." },
};

export interface ClusterRowView {
  cluster: StoredCluster;
  review: ClusterReview;
  evidenceLine: string;
}

/** Parsed evidence for display. */
export interface ParsedEvidence {
  edges: number | null;
  items: number | null;
  kinds: Array<[string, number]>;
  minConfidence: number | null;
  avgConfidence: number | null;
}

/** Parse a stored evidence object (JSON from the database) into structured data. */
export function parseEvidence(evidence: Record<string, unknown>): ParsedEvidence {
  const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    edges: num(evidence.edgeCount),
    items: num(evidence.evidenceCount),
    kinds: evidence.kinds && typeof evidence.kinds === "object" ? Object.entries(evidence.kinds as Record<string, unknown>).filter(([, n]) => typeof n === "number") as Array<[string, number]> : [],
    minConfidence: num(evidence.minConfidence),
    avgConfidence: num(evidence.avgConfidence),
  };
}

/** A short, defensive summary of a stored evidence object (it is JSON from the database). */
export function evidenceLine(evidence: Record<string, unknown>): string {
  const p = parseEvidence(evidence);
  const bits: string[] = [];
  if (p.edges !== null) bits.push(`${p.edges} edge${p.edges === 1 ? "" : "s"}${p.items ? ` (${p.items} evidence records)` : ""}`);
  if (p.kinds.length) bits.push(p.kinds.map(([k, n]) => `${n} ${k}`).join(", "));
  if (p.minConfidence !== null && p.avgConfidence !== null) bits.push(`edge confidence min ${p.minConfidence} / avg ${p.avgConfidence}`);
  return bits.length ? bits.join(" · ") : "No evidence summary stored (cluster built before versioning).";
}

/** Cluster strength: strong / moderate / weak based on size, evidence and confidence. */
export type ClusterStrength = "strong" | "moderate" | "weak";
export function clusterStrength(size: number, evidence: Record<string, unknown>): { level: ClusterStrength; score: number } {
  const p = parseEvidence(evidence);
  let score = 0;
  // Size factor (max 30)
  score += Math.min(30, size * 6);
  // Edge density (max 30)
  if (p.edges !== null && size > 1) score += Math.min(30, (p.edges / ((size * (size - 1)) / 2)) * 30);
  // Confidence factor (max 25)
  if (p.avgConfidence !== null) score += Math.min(25, p.avgConfidence * 25);
  // Evidence variety (max 15)
  score += Math.min(15, p.kinds.length * 5);
  const level: ClusterStrength = score >= 55 ? "strong" : score >= 30 ? "moderate" : "weak";
  return { level, score: Math.min(100, Math.round(score)) };
}

/** Rows for the page. Dismissed clusters are hidden unless asked for; clusters that need a decision come first, then by size. */
export function buildClusterRows(clusters: readonly StoredCluster[], feedback: readonly ClusterFeedback[], opts: { showDismissed: boolean }): { rows: ClusterRowView[]; hiddenDismissed: number } {
  const all = clusters.map((cluster) => ({ cluster, review: reviewCluster(cluster, feedback), evidenceLine: evidenceLine(cluster.evidence) }));
  const rows = opts.showDismissed ? all : all.filter((r) => r.review.status !== "dismissed");
  const rank: Record<ClusterReviewStatus, number> = { changed: 0, unreviewed: 1, confirmed: 2, dismissed: 3 };
  rows.sort((a, b) => rank[a.review.status] - rank[b.review.status] || b.cluster.size - a.cluster.size || (a.cluster.key < b.cluster.key ? -1 : 1));
  return { rows, hiddenDismissed: all.length - rows.length };
}
