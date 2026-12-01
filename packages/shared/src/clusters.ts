import type { Chain } from "./types";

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

export interface StoredCluster {
  id: string;
  chain: Chain;
  label: string | null;
  size: number;
  /** Wallet addresses. */
  members: string[];
  evidence: Record<string, unknown>;
  createdAt: string;
}

export interface ClusterRepository {
  /** Replaces all clusters of a chain with the supplied set (idempotent rebuild; no duplicates). */
  replaceClusters(chain: Chain, clusters: WalletCluster[], walletIdByAddress?: Map<string, string>): Promise<StoredCluster[]>;
  listClusters(chain?: Chain): Promise<StoredCluster[]>;
}

export interface WalletCluster {
  id: string;
  chain: Chain;
  label: string | null;
  size: number;
  members: string[];
  evidence: Record<string, unknown>;
}

/** Connected-component clustering over relationship edges. Inference only; never proof of common ownership. */
export function buildClusters(chain: Chain, allEdges: readonly ClusterEdge[], opts: BuildClustersOptions = {}): WalletCluster[] {
  const minConfidence = opts.minConfidence ?? 0.3;
  const minEvidence = opts.minEvidence ?? 1;
  // Evidence rules (SMR spec M10): infrastructure/hub edges and weak edges never form a cluster.
  const edges = allEdges.filter((e) => !e.viaInfrastructure && (e.confidence === undefined || e.confidence >= minConfidence) && (e.evidenceCount === undefined || e.evidenceCount >= minEvidence));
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
  for (const e of edges) {
    if (!e.from || !e.to || e.from === e.to) continue;
    union(e.from, e.to);
  }
  const groups = new Map<string, string[]>();
  for (const node of parent.keys()) {
    const root = find(node);
    const list = groups.get(root) ?? [];
    list.push(node);
    groups.set(root, list);
  }
  return [...groups.values()]
    .filter((members) => members.length > 1)
    .sort((a, b) => b.length - a.length)
    .map((members, i) => ({
      id: `cluster-${i + 1}`,
      chain,
      label: `Cluster ${i + 1}`,
      size: members.length,
      members,
      evidence: { edgeCount: edges.filter((e) => members.includes(e.from) && members.includes(e.to)).length, method: "connected-components" },
    }));
}
