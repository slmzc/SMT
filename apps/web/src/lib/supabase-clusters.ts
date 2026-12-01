import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Chain, ClusterRepository, StoredCluster, WalletCluster } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

export class SupabaseClusterRepository implements ClusterRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  /** Rebuild semantics: old clusters of the chain are removed first so repeated rebuilds never duplicate. */
  async replaceClusters(chain: Chain, clusters: WalletCluster[], walletIdByAddress: Map<string, string> = new Map()): Promise<StoredCluster[]> {
    const { error: delError } = await this.db.from("wallet_clusters").delete().eq("chain", chain);
    fail(delError, "clear old clusters");
    const out: StoredCluster[] = [];
    for (const cluster of clusters) {
      const { data, error } = await this.db.from("wallet_clusters").insert({
        chain, label: cluster.label, size: cluster.size, evidence: cluster.evidence,
      }).select("*").single();
      fail(error, "create cluster");
      const row = data as Row;
      const memberIds = cluster.members.map((address) => walletIdByAddress.get(address)).filter(Boolean) as string[];
      if (memberIds.length) {
        const { error: memberError } = await this.db.from("wallet_cluster_members").insert(memberIds.map((walletId) => ({ cluster_id: row.id, wallet_id: walletId })));
        fail(memberError, "add cluster members");
      }
      out.push({ id: row.id, chain: row.chain, label: row.label ?? null, size: Number(row.size ?? cluster.size), members: cluster.members, evidence: row.evidence ?? {}, createdAt: row.created_at });
    }
    return out;
  }

  async listClusters(chain?: Chain): Promise<StoredCluster[]> {
    let q = this.db.from("wallet_clusters").select("*").order("size", { ascending: false }).limit(50);
    if (chain) q = q.eq("chain", chain);
    const { data, error } = await q;
    fail(error, "list clusters");
    const rows = (data ?? []) as Row[];
    if (rows.length === 0) return [];
    const { data: members, error: memberError } = await this.db
      .from("wallet_cluster_members")
      .select("cluster_id, wallets(address)")
      .in("cluster_id", rows.map((r) => r.id));
    fail(memberError, "list cluster members");
    const byCluster = new Map<string, string[]>();
    for (const m of (members ?? []) as Row[]) {
      const w = Array.isArray(m.wallets) ? m.wallets[0] : m.wallets;
      if (!w?.address) continue;
      const list = byCluster.get(m.cluster_id) ?? [];
      list.push(String(w.address));
      byCluster.set(m.cluster_id, list);
    }
    return rows.map((row) => {
      const addrs = byCluster.get(row.id) ?? [];
      return { id: row.id, chain: row.chain, label: row.label ?? null, size: Number(row.size ?? addrs.length), members: addrs, evidence: row.evidence ?? {}, createdAt: row.created_at };
    });
  }
}
