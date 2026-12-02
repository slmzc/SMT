import { mergeEarlyBuyer, planEarlyBuyerReconcile, type EarlyBuyerObservation, type EarlyBuyerRepository, type ReconcileOptions, type StoredEarlyBuyer } from "./early-buyers";

const randomUUID = (): string => globalThis.crypto.randomUUID();

export class MemoryEarlyBuyerRepository implements EarlyBuyerRepository {
  private rows = new Map<string, StoredEarlyBuyer>();
  private key = (r: Pick<EarlyBuyerObservation, "tokenId" | "walletAddress">) => `${r.tokenId}|${r.walletAddress}`;

  async upsertMany(rows: readonly EarlyBuyerObservation[]) {
    let inserted = 0, updated = 0, unchanged = 0;
    for (const r of rows) {
      const k = this.key(r);
      const cur = this.rows.get(k) ?? null;
      const { row, change } = mergeEarlyBuyer(cur, r);
      this.rows.set(k, { ...row, id: cur?.id ?? randomUUID() });
      if (change === "inserted") inserted++; else if (change === "updated") updated++; else unchanged++;
    }
    return { inserted, updated, unchanged };
  }

  async listForToken(tokenId: string, opts: { includeExcluded?: boolean; limit?: number } = {}) {
    return [...this.rows.values()]
      .filter((r) => r.tokenId === tokenId && (opts.includeExcluded || !r.excluded))
      .sort((a, b) => (a.excluded === b.excluded ? a.firstBuyAt.localeCompare(b.firstBuyAt) || a.signature.localeCompare(b.signature) : a.excluded ? 1 : -1))
      .slice(0, opts.limit ?? 100);
  }

  async countForToken(tokenId: string) {
    const all = [...this.rows.values()].filter((r) => r.tokenId === tokenId);
    return { ranked: all.filter((r) => !r.excluded).length, excluded: all.filter((r) => r.excluded).length };
  }

  async reconcile(tokenId: string, opts: ReconcileOptions) {
    const mine = [...this.rows.entries()].filter(([, r]) => r.tokenId === tokenId);
    const plan = planEarlyBuyerReconcile(mine.map(([, r]) => r), opts);
    const byId = new Map(mine.map(([k, r]) => [r.id, [k, r] as const]));
    for (const { id, rank } of plan.ranks) { const e = byId.get(id); if (e) this.rows.set(e[0], { ...e[1], rank }); }
    for (const id of plan.markLaunchReachedIds) { const e = byId.get(id); if (e) this.rows.set(e[0], { ...(this.rows.get(e[0]) ?? e[1]), launchReached: true }); }
    for (const id of plan.dropIds) { const e = byId.get(id); if (e) this.rows.delete(e[0]); }
    return { ranked: plan.ranked, dropped: plan.dropped };
  }
}
