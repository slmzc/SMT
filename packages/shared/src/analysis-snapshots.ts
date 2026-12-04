/**
 * The last result of an on-demand chain read (early buyers, money trail, contract checks), kept so a page does not read
 * the chain again each time it is opened. A copy of third-party data as it was at `observedAt`; safe to delete.
 */
export const SNAPSHOT_KINDS = ["evm_launch", "evm_money", "evm_risk", "goplus", "links", "trades", "sol_buyers", "momentum", "holders", "cross_chain", "sol_risk"] as const;
export type SnapshotKind = (typeof SNAPSHOT_KINDS)[number];

export interface AnalysisSnapshot {
  kind: SnapshotKind;
  chain: string;
  address: string;
  data: unknown;
  observedAt: string;
}

export interface AnalysisSnapshotRepository {
  get(kind: SnapshotKind, chain: string, address: string): Promise<AnalysisSnapshot | null>;
  /** One snapshot per (kind, chain, address): a newer read replaces the older one. */
  save(snapshot: AnalysisSnapshot): Promise<void>;
}

export class MemoryAnalysisSnapshotRepository implements AnalysisSnapshotRepository {
  private items = new Map<string, AnalysisSnapshot>();
  async get(kind: SnapshotKind, chain: string, address: string) {
    const hit = this.items.get(`${kind}|${chain}|${address}`);
    return hit ? structuredClone(hit) : null;
  }
  async save(s: AnalysisSnapshot) {
    this.items.set(`${s.kind}|${s.chain}|${s.address}`, structuredClone(s));
  }
}
