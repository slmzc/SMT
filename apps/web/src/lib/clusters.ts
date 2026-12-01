import "server-only";
import { buildClusters, type ClusterEdge, type WalletCluster } from "@smia/shared";
import { getRepository, getClusterRepository } from "./repository";
import { logger } from "@/lib/logger";

/** Rebuilds clusters from stored relationship edges for active wallets. Inference only. */
export async function rebuildClusters(): Promise<{ clusters: number; wallets: number }> {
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
  const clusters = buildClusters("solana", edges);
  const stored = await clustersRepo.replaceClusters("solana", clusters, addressToId).catch((e) => {
    logger.error("cluster persistence failed", { error: e instanceof Error ? e.message : String(e) });
    return [] as WalletCluster[];
  });
  return { clusters: stored.length, wallets: page.items.length };
}
