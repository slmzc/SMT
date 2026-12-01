import type { Chain } from "./types";
import type { ClusterRepository, StoredCluster, WalletCluster } from "./clusters";

/** Web-standard UUID (no node: import, so the shared index stays bundle-safe for client components). */
const randomUUID = (): string => globalThis.crypto.randomUUID();

export type { StoredCluster } from "./clusters";

export class MemoryClusterRepository implements ClusterRepository {
  private rows = new Map<string, StoredCluster>();

  async replaceClusters(chain: Chain, clusters: WalletCluster[], _walletIdByAddress?: Map<string, string>): Promise<StoredCluster[]> {
    for (const [id, row] of [...this.rows]) if (row.chain === chain) this.rows.delete(id);
    const out: StoredCluster[] = [];
    for (const c of clusters) {
      const row: StoredCluster = { id: randomUUID(), chain, label: c.label, size: c.size, members: c.members, evidence: c.evidence, createdAt: new Date().toISOString() };
      this.rows.set(row.id, row);
      out.push(row);
    }
    return out;
  }

  async listClusters(chain?: Chain): Promise<StoredCluster[]> {
    return [...this.rows.values()].filter((r) => !chain || r.chain === chain).sort((a, b) => b.size - a.size);
  }
}
