import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  CLUSTER_ALGORITHM_VERSION,
  CLUSTER_RUNS_KEPT,
  clusterKey,
  diffClusters,
  validateClusterFeedback,
  withoutDismissed,
  type Chain,
  type ClusterFeedback,
  type ClusterRepository,
  type ClusterRun,
  type ListClustersOptions,
  type ListFeedbackOptions,
  type NewClusterFeedback,
  type SaveClusterRunInput,
  type SaveClusterRunResult,
  type StoredCluster,
} from "@smia/shared";
import { logger } from "@/lib/logger";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string; code?: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

const CHUNK = 200;
const MAX_FEEDBACK = 5000;

function mapRun(row: Row): ClusterRun {
  return {
    id: row.id,
    chain: row.chain,
    version: Number(row.version),
    algorithm: String(row.algorithm),
    params: (row.params ?? {}) as Record<string, unknown>,
    edgeCount: Number(row.edge_count ?? 0),
    walletCount: Number(row.wallet_count ?? 0),
    clusterCount: Number(row.cluster_count ?? 0),
    createdAt: row.created_at,
  };
}

function mapFeedback(row: Row): ClusterFeedback {
  return { id: row.id, chain: row.chain, clusterKey: row.cluster_key, members: (row.members ?? []) as string[], verdict: row.verdict, actor: row.actor, note: row.note, createdAt: row.created_at };
}

/**
 * Supabase store for versioned wallet clusters (migrations 0017 + 0024).
 * Not transactional (PostgREST): a run is created as 'building', filled, and only then marked 'complete'. Readers only ever see the
 * newest COMPLETE run, so a rebuild that fails half-way never replaces the last good one (the half-built run is removed best-effort).
 */
export class SupabaseClusterRepository implements ClusterRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async latestRun(chain: Chain): Promise<ClusterRun | null> {
    const { data, error } = await this.db.from("wallet_cluster_runs").select("*").eq("chain", chain).eq("status", "complete").order("version", { ascending: false }).limit(1);
    fail(error, "read latest cluster run");
    const row = ((data ?? []) as Row[])[0];
    return row ? mapRun(row) : null;
  }

  async listRuns(chain?: Chain, limit = 20): Promise<ClusterRun[]> {
    let q = this.db.from("wallet_cluster_runs").select("*").eq("status", "complete");
    if (chain) q = q.eq("chain", chain).order("version", { ascending: false });
    else q = q.order("created_at", { ascending: false });
    const { data, error } = await q.limit(Math.max(1, Math.min(limit, 200)));
    fail(error, "list cluster runs");
    return ((data ?? []) as Row[]).map(mapRun);
  }

  async saveRun(input: SaveClusterRunInput): Promise<SaveClusterRunResult> {
    const { chain } = input;
    const prev = await this.latestRun(chain);
    const prevClusters = prev ? await this.loadClusters([prev.id]) : null;

    const run = await this.createRun(input);
    try {
      const rows = input.clusters.map((c) => ({ run_id: run.id, chain, cluster_key: c.key, label: c.label, size: c.size, evidence: c.evidence, member_addresses: c.members }));
      const inserted: Row[] = [];
      for (let i = 0; i < rows.length; i += CHUNK) {
        const { data, error } = await this.db.from("wallet_clusters").insert(rows.slice(i, i + CHUNK)).select("*");
        fail(error, "create clusters");
        inserted.push(...((data ?? []) as Row[]));
      }
      const idByKey = new Map(inserted.map((r) => [String(r.cluster_key), String(r.id)] as const));
      const walletIds = input.walletIdByAddress ?? new Map<string, string>();
      const memberRows: { cluster_id: string; wallet_id: string }[] = [];
      for (const c of input.clusters) {
        const clusterId = idByKey.get(c.key);
        if (!clusterId) continue;
        for (const address of c.members) {
          const walletId = walletIds.get(address);
          if (walletId) memberRows.push({ cluster_id: clusterId, wallet_id: walletId });
        }
      }
      for (let i = 0; i < memberRows.length; i += CHUNK * 2) {
        const { error } = await this.db.from("wallet_cluster_members").insert(memberRows.slice(i, i + CHUNK * 2));
        fail(error, "add cluster members");
      }
      const { error: doneError } = await this.db.from("wallet_cluster_runs").update({ status: "complete", cluster_count: input.clusters.length }).eq("id", run.id);
      fail(doneError, "complete cluster run");
    } catch (e) {
      await this.db.from("wallet_cluster_runs").delete().eq("id", run.id).then(undefined, () => undefined); // best effort; cascade removes its clusters
      throw e;
    }

    await this.prune(chain, run.version).catch((e) => logger.error("cluster run pruning failed", { error: e instanceof Error ? e.message : String(e) }));

    const clusters = await this.loadClusters([run.id]);
    return { run: { ...run, clusterCount: input.clusters.length }, clusters, diff: prevClusters ? diffClusters(prevClusters, clusters) : null };
  }

  async listClusters(chain?: Chain, opts: ListClustersOptions = {}): Promise<StoredCluster[]> {
    let runIds: string[];
    if (chain) {
      const run = await this.latestRun(chain);
      runIds = run ? [run.id] : [];
    } else {
      const { data, error } = await this.db.from("wallet_cluster_runs").select("id, chain, version").eq("status", "complete").order("version", { ascending: false }).limit(200);
      fail(error, "list cluster runs");
      const newest = new Map<string, string>();
      for (const r of (data ?? []) as Row[]) if (!newest.has(r.chain)) newest.set(r.chain, r.id);
      runIds = [...newest.values()];
    }
    let clusters = await this.loadClusters(runIds);
    if (opts.includeDismissed === false && clusters.length) {
      clusters = withoutDismissed(clusters, await this.listFeedback(chain, { latestPerCluster: true, limit: MAX_FEEDBACK }));
    }
    return clusters;
  }

  async recordFeedback(input: NewClusterFeedback): Promise<ClusterFeedback> {
    const v = validateClusterFeedback(input);
    const { data, error } = await this.db.from("wallet_cluster_feedback").insert({ chain: v.chain, cluster_key: v.clusterKey, members: v.members, verdict: v.verdict, actor: v.actor, note: v.note }).select("*").single();
    fail(error, "record cluster feedback");
    return mapFeedback(data as Row);
  }

  async listFeedback(chain?: Chain, opts: ListFeedbackOptions = {}): Promise<ClusterFeedback[]> {
    const table = opts.latestPerCluster ? "wallet_cluster_review_latest" : "wallet_cluster_feedback";
    let q = this.db.from(table).select("*");
    if (chain) q = q.eq("chain", chain);
    const { data, error } = await q.order("seq", { ascending: false }).limit(Math.max(1, Math.min(opts.limit ?? 500, MAX_FEEDBACK)));
    fail(error, "list cluster feedback");
    return ((data ?? []) as Row[]).map(mapFeedback);
  }

  private async createRun(input: SaveClusterRunInput): Promise<ClusterRun> {
    // Two rebuilds at once can pick the same number; the unique (chain, version) constraint refuses the second, which retries.
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data: top, error: topError } = await this.db.from("wallet_cluster_runs").select("version").eq("chain", input.chain).order("version", { ascending: false }).limit(1);
      fail(topError, "read cluster run version");
      const version = Number(((top ?? []) as Row[])[0]?.version ?? 0) + 1;
      const { data, error } = await this.db.from("wallet_cluster_runs").insert({
        chain: input.chain, version, algorithm: input.algorithm ?? CLUSTER_ALGORITHM_VERSION, params: input.params, status: "building",
        edge_count: input.edgeCount, wallet_count: input.walletCount, cluster_count: 0,
      }).select("*").single();
      if (!error) return mapRun(data as Row);
      if (error.code !== "23505") fail(error, "create cluster run");
    }
    throw new Error("create cluster run: could not reserve a version number (another rebuild is running). Try again.");
  }

  private async prune(chain: Chain, newest: number): Promise<void> {
    const { error } = await this.db.from("wallet_cluster_runs").delete().eq("chain", chain).lte("version", newest - CLUSTER_RUNS_KEPT);
    fail(error, "prune cluster runs");
  }

  private async loadClusters(runIds: string[]): Promise<StoredCluster[]> {
    if (runIds.length === 0) return [];
    const { data, error } = await this.db.from("wallet_clusters").select("*").in("run_id", runIds).order("size", { ascending: false }).limit(1000);
    fail(error, "list clusters");
    const rows = (data ?? []) as Row[];
    // Rows stored before 0024 have no member_addresses: read their wallet links instead.
    const legacyIds = rows.filter((r) => !r.member_addresses?.length).map((r) => r.id as string);
    const legacy = new Map<string, string[]>();
    if (legacyIds.length) {
      const { data: members, error: memberError } = await this.db.from("wallet_cluster_members").select("cluster_id, wallets(address)").in("cluster_id", legacyIds);
      fail(memberError, "list cluster members");
      for (const m of (members ?? []) as Row[]) {
        const w = Array.isArray(m.wallets) ? m.wallets[0] : m.wallets;
        if (!w?.address) continue;
        const list = legacy.get(m.cluster_id) ?? [];
        list.push(String(w.address));
        legacy.set(m.cluster_id, list);
      }
    }
    return rows
      .map((row): StoredCluster => {
        const members = (row.member_addresses?.length ? (row.member_addresses as string[]) : (legacy.get(row.id) ?? [])).slice().sort();
        return {
          id: row.id,
          key: row.cluster_key ?? clusterKey(row.chain, members),
          runId: row.run_id,
          chain: row.chain,
          label: row.label ?? null,
          size: Number(row.size ?? members.length),
          members,
          evidence: (row.evidence ?? {}) as Record<string, unknown>,
          createdAt: row.created_at,
        };
      })
      .sort((a, b) => b.size - a.size || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }
}
