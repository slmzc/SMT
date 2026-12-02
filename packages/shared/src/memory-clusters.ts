import type { Chain } from "./types";
import {
  CLUSTER_ALGORITHM_VERSION,
  CLUSTER_RUNS_KEPT,
  diffClusters,
  validateClusterFeedback,
  withoutDismissed,
  type ClusterFeedback,
  type ClusterRepository,
  type ClusterRun,
  type ListClustersOptions,
  type ListFeedbackOptions,
  type NewClusterFeedback,
  type SaveClusterRunInput,
  type SaveClusterRunResult,
  type StoredCluster,
} from "./clusters";

/** Web-standard UUID (no node: import, so the shared index stays bundle-safe for client components). */
const randomUUID = (): string => globalThis.crypto.randomUUID();

export type { StoredCluster } from "./clusters";

/** In-memory store (demo mode and tests). Same rules as the Supabase store: runs are appended, never rewritten; feedback is append-only. */
export class MemoryClusterRepository implements ClusterRepository {
  private runs: ClusterRun[] = [];
  private clustersByRun = new Map<string, StoredCluster[]>();
  private feedback: ClusterFeedback[] = [];
  /** Injectable clock for tests. */
  constructor(private readonly now: () => Date = () => new Date()) {}

  async saveRun(input: SaveClusterRunInput): Promise<SaveClusterRunResult> {
    const prev = await this.latestRun(input.chain);
    const prevClusters = prev ? (this.clustersByRun.get(prev.id) ?? []) : null;
    const version = Math.max(0, ...this.runs.filter((r) => r.chain === input.chain).map((r) => r.version)) + 1;
    const createdAt = this.now().toISOString();
    const run: ClusterRun = {
      id: randomUUID(),
      chain: input.chain,
      version,
      algorithm: input.algorithm ?? CLUSTER_ALGORITHM_VERSION,
      params: { ...input.params },
      edgeCount: input.edgeCount,
      walletCount: input.walletCount,
      clusterCount: input.clusters.length,
      createdAt,
    };
    const stored: StoredCluster[] = input.clusters.map((c) => ({
      id: randomUUID(),
      key: c.key,
      runId: run.id,
      chain: input.chain,
      label: c.label,
      size: c.size,
      members: [...c.members],
      evidence: { ...c.evidence },
      createdAt,
    }));
    this.runs.push(run);
    this.clustersByRun.set(run.id, stored);
    // Bounded history: keep the newest CLUSTER_RUNS_KEPT runs of the chain.
    const mine = this.runs.filter((r) => r.chain === input.chain).sort((a, b) => b.version - a.version);
    for (const old of mine.slice(CLUSTER_RUNS_KEPT)) {
      this.runs = this.runs.filter((r) => r.id !== old.id);
      this.clustersByRun.delete(old.id);
    }
    return { run, clusters: stored, diff: prevClusters ? diffClusters(prevClusters, stored) : null };
  }

  async latestRun(chain: Chain): Promise<ClusterRun | null> {
    return this.runs.filter((r) => r.chain === chain).sort((a, b) => b.version - a.version)[0] ?? null;
  }

  async listRuns(chain?: Chain, limit = 20): Promise<ClusterRun[]> {
    return this.runs
      .filter((r) => !chain || r.chain === chain)
      .sort((a, b) => (a.chain === b.chain ? b.version - a.version : a.chain < b.chain ? -1 : 1))
      .slice(0, limit);
  }

  async listClusters(chain?: Chain, opts: ListClustersOptions = {}): Promise<StoredCluster[]> {
    const chains = chain ? [chain] : [...new Set(this.runs.map((r) => r.chain))];
    let out: StoredCluster[] = [];
    for (const c of chains) {
      const run = await this.latestRun(c);
      if (run) out = out.concat(this.clustersByRun.get(run.id) ?? []);
    }
    if (opts.includeDismissed === false) out = withoutDismissed(out, this.latestFeedback());
    return out.sort((a, b) => b.size - a.size || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }

  async recordFeedback(input: NewClusterFeedback): Promise<ClusterFeedback> {
    const valid = validateClusterFeedback(input);
    // Timestamps are strictly increasing so "newest decision wins" never depends on array order.
    const last = this.feedback[this.feedback.length - 1];
    let at = this.now().getTime();
    if (last && at <= Date.parse(last.createdAt)) at = Date.parse(last.createdAt) + 1;
    const row: ClusterFeedback = { id: randomUUID(), ...valid, createdAt: new Date(at).toISOString() };
    this.feedback.push(row);
    return row;
  }

  async listFeedback(chain?: Chain, opts: ListFeedbackOptions = {}): Promise<ClusterFeedback[]> {
    let rows = this.feedback.filter((f) => !chain || f.chain === chain);
    if (opts.latestPerCluster) rows = this.latestFeedback(chain);
    return [...rows].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0)).slice(0, opts.limit ?? 500);
  }

  private latestFeedback(chain?: Chain): ClusterFeedback[] {
    const latest = new Map<string, ClusterFeedback>();
    for (const f of this.feedback) {
      if (chain && f.chain !== chain) continue;
      latest.set(`${f.chain}|${f.clusterKey}`, f); // later insert wins
    }
    return [...latest.values()];
  }
}
