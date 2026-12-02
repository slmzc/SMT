import "server-only";
import { buildClusters, resolveClusterParams, CLUSTER_ALGORITHM_VERSION, type BuildClustersOptions, type ClusterDiff, type ClusterEdge, type ClusterRun } from "@smia/shared";
import { getRepository, getClusterRepository } from "./repository";

export interface RebuildClustersResult {
  run: ClusterRun;
  clusters: number;
  wallets: number;
  /** Change against the previous run; null for the first run. */
  diff: ClusterDiff | null;
}

/**
 * Rebuilds clusters from stored relationship edges of active wallets and saves them as a NEW numbered run (earlier runs stay).
 * Inference only. Bounded: at most 200 wallets x 50 relationships each, as before. Throws when the run could not be saved.
 */
export async function rebuildClusters(opts: BuildClustersOptions = {}): Promise<RebuildClustersResult> {
  const params = resolveClusterParams(opts);
  const repo = await getRepository();
  const clustersRepo = await getClusterRepository();
  const page = await repo.listWallets({ status: "active", pageSize: 200, page: 1 });
  const addressToId = new Map(page.items.map((w) => [w.address, w.id] as const));
  const edges: ClusterEdge[] = [];
  for (const wallet of page.items) {
    const rels = await repo.listRelationships({ chain: wallet.chain, address: wallet.address, limit: 50 });
    for (const edge of rels) {
      if (edge.chain !== "solana") continue;
      edges.push({ from: edge.from, to: edge.to, kind: edge.type, confidence: edge.confidence, evidenceCount: edge.evidenceCount, viaInfrastructure: edge.viaInfrastructure });
    }
  }
  const clusters = buildClusters("solana", edges, params);
  // Edges that passed the evidence filters (counted once per pair + type) = what the clusters were actually built from.
  const used = clusters.reduce((n, c) => n + Number(c.evidence.edgeCount ?? 0), 0);
  const saved = await clustersRepo.saveRun({ chain: "solana", clusters, params, edgeCount: used, walletCount: page.items.length, algorithm: CLUSTER_ALGORITHM_VERSION, walletIdByAddress: addressToId });
  return { run: saved.run, clusters: saved.clusters.length, wallets: page.items.length, diff: saved.diff };
}
