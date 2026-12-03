import "server-only";
import { EVM_CHAINS, buildClusters, resolveClusterParams, CLUSTER_ALGORITHM_VERSION, type BuildClustersOptions, type Chain, type ClusterDiff, type ClusterEdge, type ClusterRun } from "@smia/shared";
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
  const byChain = new Map<Chain, ClusterEdge[]>();
  for (const wallet of page.items) {
    const rels = await repo.listRelationships({ chain: wallet.chain, address: wallet.address, limit: 50 });
    for (const edge of rels) {
      const list = byChain.get(edge.chain) ?? [];
      list.push({ from: edge.from, to: edge.to, kind: edge.type, confidence: edge.confidence, evidenceCount: edge.evidenceCount, viaInfrastructure: edge.viaInfrastructure });
      byChain.set(edge.chain, list);
    }
  }
  // Addresses are only ever grouped within one chain; each chain keeps its own numbered runs.
  const build = async (chain: Chain) => {
    const edges = byChain.get(chain) ?? [];
    const clusters = buildClusters(chain, edges, params);
    // Edges that passed the evidence filters (counted once per pair + type) = what the clusters were actually built from.
    const used = clusters.reduce((n, c) => n + Number(c.evidence.edgeCount ?? 0), 0);
    const walletCount = page.items.filter((w) => w.chain === chain).length;
    return clustersRepo.saveRun({ chain, clusters, params, edgeCount: used, walletCount, algorithm: CLUSTER_ALGORITHM_VERSION, walletIdByAddress: addressToId });
  };
  const solana = await build("solana");
  let total = solana.clusters.length;
  const had = new Set((await clustersRepo.listClusters()).map((c) => c.chain));
  for (const chain of EVM_CHAINS) {
    // A chain with no stored links and no earlier clusters gets no empty run.
    if (byChain.has(chain) || had.has(chain)) total += (await build(chain)).clusters.length;
  }
  return { run: solana.run, clusters: total, wallets: page.items.length, diff: solana.diff };
}
