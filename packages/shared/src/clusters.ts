import type { Chain } from "./types";

/**
 * SMR-M10 wallet clusters.
 *
 * A cluster is an INFERENCE from stored relationship edges: a lead for investigation, never proof of common ownership.
 * - Clusters are REPRODUCIBLE: the same edges + the same params always give the same clusters, the same member order and the same keys.
 * - Clusters are VERSIONED: every rebuild is saved as a numbered run (algorithm + params + counts) and older runs are kept (bounded).
 * - A cluster is identified by its KEY (a hash of chain + sorted members), so a person's confirm/dismiss decision follows the
 *   cluster across rebuilds as long as its member set is unchanged. If the member set changes the decision is NOT applied
 *   silently: the cluster is shown as "changed since review" and needs a new decision.
 */

/** Algorithm version written to every run. Bump it when buildClusters changes how clusters are formed. cluster-1 = pre-versioning rows. */
export const CLUSTER_ALGORITHM_VERSION = "cluster-2";
/** Runs kept per chain; older runs are pruned. Feedback is never pruned. */
export const CLUSTER_RUNS_KEPT = 20;
/** A previously reviewed member set that overlaps a new cluster by at least this Jaccard share is reported as "changed", below it as unrelated. */
export const CLUSTER_OVERLAP_MIN = 0.5;
export const CLUSTER_NOTE_MIN = 10;
export const CLUSTER_NOTE_MAX = 500;

export interface ClusterEdge {
  from: string;
  to: string;
  /** Relationship type (e.g. direct_transfer, shared_funder). */
  kind?: string;
  /** Evidence strength 0..1. Edges below `minConfidence` never join a cluster. */
  confidence?: number;
  evidenceCount?: number;
  /** An endpoint is a known entity / hub (exchange, router…). Such an edge must never seed a cluster. */
  viaInfrastructure?: boolean;
}

export interface BuildClustersOptions {
  /** Minimum edge confidence (default 0.3). Edges without a confidence value are accepted. */
  minConfidence?: number;
  /** Minimum evidence records per edge (default 1). */
  minEvidence?: number;
}

/** The resolved, validated parameters of a build. Stored with every run so the run can be reproduced. */
export interface ClusterParams {
  minConfidence: number;
  minEvidence: number;
}

export const DEFAULT_CLUSTER_PARAMS: ClusterParams = { minConfidence: 0.3, minEvidence: 1 };

/** Invalid values fall back to the defaults (never throws), so a bad setting cannot stop a rebuild. */
export function resolveClusterParams(opts: BuildClustersOptions = {}): ClusterParams {
  const c = opts.minConfidence;
  const e = opts.minEvidence;
  return {
    minConfidence: typeof c === "number" && Number.isFinite(c) && c >= 0 && c <= 1 ? c : DEFAULT_CLUSTER_PARAMS.minConfidence,
    minEvidence: typeof e === "number" && Number.isInteger(e) && e >= 1 && e <= 100 ? e : DEFAULT_CLUSTER_PARAMS.minEvidence,
  };
}

export interface WalletCluster {
  /** Same as `key`. */
  id: string;
  /** Stable identity of the member set (see clusterKey). */
  key: string;
  chain: Chain;
  label: string | null;
  size: number;
  /** Sorted wallet addresses. */
  members: string[];
  evidence: Record<string, unknown>;
}

export interface StoredCluster {
  id: string;
  key: string;
  runId: string;
  chain: Chain;
  label: string | null;
  size: number;
  members: string[];
  evidence: Record<string, unknown>;
  createdAt: string;
}

export interface ClusterRun {
  id: string;
  chain: Chain;
  /** 1, 2, 3 … per chain. 0 = clusters stored before versioning (migration 0024). */
  version: number;
  algorithm: string;
  params: ClusterParams | Record<string, unknown>;
  /** Edges that passed the evidence filters. */
  edgeCount: number;
  /** Wallets whose relationships were read for this run. */
  walletCount: number;
  clusterCount: number;
  createdAt: string;
}

export interface SaveClusterRunInput {
  chain: Chain;
  clusters: WalletCluster[];
  params: ClusterParams;
  edgeCount: number;
  walletCount: number;
  algorithm?: string;
  walletIdByAddress?: Map<string, string>;
}

export interface SaveClusterRunResult {
  run: ClusterRun;
  clusters: StoredCluster[];
  /** Change against the previous run of the chain; null when there is none. */
  diff: ClusterDiff | null;
}

export interface ListClustersOptions {
  /** Default true. false hides clusters whose CURRENT member set a person dismissed (changed clusters stay visible). */
  includeDismissed?: boolean;
}

export interface ListFeedbackOptions {
  limit?: number;
  /** Only the newest decision per cluster key (what review status needs). Default false = full history. */
  latestPerCluster?: boolean;
}

export interface ClusterRepository {
  /** Saves a rebuild as a NEW numbered run. Earlier runs are kept (CLUSTER_RUNS_KEPT per chain); nothing is deleted or rewritten. */
  saveRun(input: SaveClusterRunInput): Promise<SaveClusterRunResult>;
  /** Clusters of the newest complete run (of `chain`, or of every chain). */
  listClusters(chain?: Chain, opts?: ListClustersOptions): Promise<StoredCluster[]>;
  latestRun(chain: Chain): Promise<ClusterRun | null>;
  /** Newest first. */
  listRuns(chain?: Chain, limit?: number): Promise<ClusterRun[]>;
  /** Appends a decision. Validated with validateClusterFeedback. History is never edited. */
  recordFeedback(input: NewClusterFeedback): Promise<ClusterFeedback>;
  /** Newest first. */
  listFeedback(chain?: Chain, opts?: ListFeedbackOptions): Promise<ClusterFeedback[]>;
}

// ---------------------------------------------------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------------------------------------------------

function fnv1a(text: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
const hex8 = (n: number): string => n.toString(16).padStart(8, "0");

/** Canonical member list: de-duplicated and sorted (so the key does not depend on discovery order). */
export function canonicalMembers(members: readonly string[]): string[] {
  return [...new Set(members)].sort();
}

/** Stable identity of a cluster: `cl-` + 64 bits of two FNV-1a passes over `chain|sorted,members`. Pure, no randomness. */
export function clusterKey(chain: Chain, members: readonly string[]): string {
  const canon = `${chain}|${canonicalMembers(members).join(",")}`;
  return `cl-${hex8(fnv1a(canon, 0x811c9dc5))}${hex8(fnv1a(canon, 0x9747b28c))}`;
}

export function jaccard(a: readonly string[], b: readonly string[]): number {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size === 0 && sb.size === 0) return 0;
  let inter = 0;
  for (const x of sa) if (sb.has(x)) inter++;
  return inter / (sa.size + sb.size - inter);
}

// ---------------------------------------------------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------------------------------------------------

/** Connected-component clustering over relationship edges. Inference only; never proof of common ownership. */
export function buildClusters(chain: Chain, allEdges: readonly ClusterEdge[], opts: BuildClustersOptions = {}): WalletCluster[] {
  const { minConfidence, minEvidence } = resolveClusterParams(opts);
  // Evidence rules (SMR spec M10): infrastructure/hub edges and weak edges never form a cluster.
  const passing = allEdges.filter((e) => !e.viaInfrastructure && (e.confidence === undefined || e.confidence >= minConfidence) && (e.evidenceCount === undefined || e.evidenceCount >= minEvidence));
  // The same edge is returned from both endpoints' relationship lists: count it once.
  const seen = new Set<string>();
  const edges: ClusterEdge[] = [];
  for (const e of passing) {
    if (!e.from || !e.to || e.from === e.to) continue;
    const [a, b] = e.from < e.to ? [e.from, e.to] : [e.to, e.from];
    const id = `${a}\u0000${b}\u0000${e.kind ?? ""}`;
    if (seen.has(id)) continue;
    seen.add(id);
    edges.push(e);
  }
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let cur = x;
    while (parent.get(cur) !== root) {
      const next = parent.get(cur)!;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  const union = (a: string, b: string) => {
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const e of edges) union(e.from, e.to);

  const groups = new Map<string, string[]>();
  for (const node of parent.keys()) {
    const root = find(node);
    const list = groups.get(root) ?? [];
    list.push(node);
    groups.set(root, list);
  }
  // Per-component evidence summary (one pass over the de-duplicated edges).
  const stats = new Map<string, { edgeCount: number; evidenceCount: number; kinds: Record<string, number>; min: number | null; sum: number; withConfidence: number }>();
  for (const e of edges) {
    const root = find(e.from);
    const s = stats.get(root) ?? { edgeCount: 0, evidenceCount: 0, kinds: {}, min: null, sum: 0, withConfidence: 0 };
    s.edgeCount += 1;
    s.evidenceCount += e.evidenceCount ?? 0;
    const kind = e.kind ?? "unknown";
    s.kinds[kind] = (s.kinds[kind] ?? 0) + 1;
    if (e.confidence !== undefined) {
      s.min = s.min === null ? e.confidence : Math.min(s.min, e.confidence);
      s.sum += e.confidence;
      s.withConfidence += 1;
    }
    stats.set(root, s);
  }
  const round3 = (n: number) => Math.round(n * 1000) / 1000;
  return [...groups.entries()]
    .filter(([, members]) => members.length > 1)
    .map(([root, raw]) => {
      const members = canonicalMembers(raw);
      const key = clusterKey(chain, members);
      const s = stats.get(root);
      const kinds = Object.fromEntries(Object.entries(s?.kinds ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
      const cluster: WalletCluster = {
        id: key,
        key,
        chain,
        label: `Cluster ${key.slice(3, 9)}`,
        size: members.length,
        members,
        evidence: {
          method: "connected-components",
          algorithm: CLUSTER_ALGORITHM_VERSION,
          edgeCount: s?.edgeCount ?? 0,
          evidenceCount: s?.evidenceCount ?? 0,
          kinds,
          minConfidence: s && s.min !== null ? round3(s.min) : null,
          avgConfidence: s && s.withConfidence > 0 ? round3(s.sum / s.withConfidence) : null,
        },
      };
      return cluster;
    })
    .sort((a, b) => b.size - a.size || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

// ---------------------------------------------------------------------------------------------------------------------
// Run-to-run change
// ---------------------------------------------------------------------------------------------------------------------

export interface ClusterDiff {
  /** Keys present in the new run only. */
  added: string[];
  /** Keys present in the previous run only. */
  removed: string[];
  /** Same key (identical member set) in both runs. */
  unchanged: string[];
  /** A cluster whose member set changed but still overlaps (>= CLUSTER_OVERLAP_MIN) with exactly one previous cluster. */
  changed: { from: string; to: string; overlap: number }[];
}

/** Compares two runs by key; remaining clusters are paired one-to-one by member overlap (highest first, ties by key). Pure and deterministic. */
export function diffClusters(prev: readonly { key: string; members: readonly string[] }[], next: readonly { key: string; members: readonly string[] }[]): ClusterDiff {
  const prevKeys = new Set(prev.map((c) => c.key));
  const nextKeys = new Set(next.map((c) => c.key));
  const unchanged = [...nextKeys].filter((k) => prevKeys.has(k)).sort();
  const prevLeft = prev.filter((c) => !nextKeys.has(c.key));
  const nextLeft = next.filter((c) => !prevKeys.has(c.key));
  const pairs: { from: string; to: string; overlap: number }[] = [];
  for (const p of prevLeft) for (const n of nextLeft) {
    const overlap = jaccard(p.members, n.members);
    if (overlap >= CLUSTER_OVERLAP_MIN) pairs.push({ from: p.key, to: n.key, overlap: Math.round(overlap * 1000) / 1000 });
  }
  pairs.sort((a, b) => b.overlap - a.overlap || (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
  const usedFrom = new Set<string>();
  const usedTo = new Set<string>();
  const changed: ClusterDiff["changed"] = [];
  for (const p of pairs) {
    if (usedFrom.has(p.from) || usedTo.has(p.to)) continue;
    usedFrom.add(p.from);
    usedTo.add(p.to);
    changed.push(p);
  }
  return {
    added: nextLeft.map((c) => c.key).filter((k) => !usedTo.has(k)).sort(),
    removed: prevLeft.map((c) => c.key).filter((k) => !usedFrom.has(k)).sort(),
    unchanged,
    changed,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Reviewer feedback (confirm / dismiss)
// ---------------------------------------------------------------------------------------------------------------------

export const CLUSTER_VERDICTS = ["confirmed", "dismissed"] as const;
export type ClusterVerdict = (typeof CLUSTER_VERDICTS)[number];

/** A person's decision about one member set. "Confirmed" means "worth treating as one group in this app", not proven ownership. */
export interface ClusterFeedback {
  id: string;
  chain: Chain;
  clusterKey: string;
  /** The reviewed member set, stored with the decision so it survives pruning of old runs. */
  members: string[];
  verdict: ClusterVerdict;
  actor: string;
  note: string;
  createdAt: string;
}

export interface NewClusterFeedback {
  chain: Chain;
  clusterKey: string;
  members: string[];
  verdict: ClusterVerdict;
  actor: string;
  note: string;
}

export class ClusterFeedbackRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClusterFeedbackRefusedError";
  }
}

/** Trims and checks a decision. Throws ClusterFeedbackRefusedError with a readable message. The key must match the members (no forged keys). */
export function validateClusterFeedback(input: NewClusterFeedback): NewClusterFeedback {
  if (!(CLUSTER_VERDICTS as readonly string[]).includes(input.verdict)) throw new ClusterFeedbackRefusedError("Verdict must be confirmed or dismissed.");
  const actor = String(input.actor ?? "").trim();
  if (actor.length < 1 || actor.length > 60) throw new ClusterFeedbackRefusedError("A decision needs an actor name (1-60 characters).");
  const note = String(input.note ?? "").trim();
  if (note.length < CLUSTER_NOTE_MIN) throw new ClusterFeedbackRefusedError(`The audit note must be at least ${CLUSTER_NOTE_MIN} characters.`);
  if (note.length > CLUSTER_NOTE_MAX) throw new ClusterFeedbackRefusedError(`The audit note must be at most ${CLUSTER_NOTE_MAX} characters.`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(note)) throw new ClusterFeedbackRefusedError("The audit note contains control characters.");
  const members = canonicalMembers(input.members ?? []);
  if (members.length < 2) throw new ClusterFeedbackRefusedError("A cluster has at least two wallets.");
  if (clusterKey(input.chain, members) !== input.clusterKey) throw new ClusterFeedbackRefusedError("The cluster key does not match its members.");
  return { chain: input.chain, clusterKey: input.clusterKey, members, verdict: input.verdict, actor, note };
}

export type ClusterReviewStatus = "unreviewed" | "confirmed" | "dismissed" | "changed";

export interface ClusterReview {
  status: ClusterReviewStatus;
  /** The decision that applies (exact key), or for "changed" the most recent decision about an overlapping member set. */
  feedback: ClusterFeedback | null;
  /** Jaccard overlap with the reviewed member set; only for "changed". */
  overlap: number | null;
}

function newest(list: readonly ClusterFeedback[]): ClusterFeedback | null {
  let best: ClusterFeedback | null = null;
  for (const f of list) if (!best || f.createdAt >= best.createdAt) best = f;
  return best;
}

/**
 * The review state of one cluster. An exact key match applies the newest decision for that member set.
 * Otherwise a decision about an overlapping member set (>= CLUSTER_OVERLAP_MIN) is reported as "changed": it is NOT applied,
 * because a different member set is a different claim. No match = "unreviewed".
 */
export function reviewCluster(cluster: { chain: Chain; key: string; members: readonly string[] }, feedback: readonly ClusterFeedback[]): ClusterReview {
  const sameChain = feedback.filter((f) => f.chain === cluster.chain);
  const exact = newest(sameChain.filter((f) => f.clusterKey === cluster.key));
  if (exact) return { status: exact.verdict, feedback: exact, overlap: null };
  let best: { f: ClusterFeedback; overlap: number } | null = null;
  for (const f of sameChain) {
    const overlap = jaccard(f.members, cluster.members);
    if (overlap < CLUSTER_OVERLAP_MIN) continue;
    if (!best || overlap > best.overlap || (overlap === best.overlap && f.createdAt >= best.f.createdAt)) best = { f, overlap };
  }
  if (best) return { status: "changed", feedback: best.f, overlap: Math.round(best.overlap * 1000) / 1000 };
  return { status: "unreviewed", feedback: null, overlap: null };
}

/** Clusters a person has NOT dismissed (as their current member set). Changed and unreviewed clusters stay in. */
export function withoutDismissed<T extends { chain: Chain; key: string; members: readonly string[] }>(clusters: readonly T[], feedback: readonly ClusterFeedback[]): T[] {
  return clusters.filter((c) => reviewCluster(c, feedback).status !== "dismissed");
}
