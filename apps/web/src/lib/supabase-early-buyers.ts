import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { mergeEarlyBuyer, planEarlyBuyerReconcile, type EarlyBuyerObservation, type EarlyBuyerRepository, type ReconcileOptions, type StoredEarlyBuyer } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

function toObs(r: Row): EarlyBuyerObservation {
  return {
    tokenId: r.token_id, chain: r.chain, mint: r.mint, walletAddress: r.wallet_address, rank: r.rank ?? null, excluded: r.excluded, tag: r.tag ?? null, tagLabel: r.tag_label ?? null,
    firstBuyAt: new Date(r.first_buy_at).toISOString(), signature: r.signature, side: r.side, tokenAmount: num(r.token_amount), quoteAmount: num(r.quote_amount), quoteKind: r.quote_kind ?? null, pricePerToken: num(r.price_per_token),
    dexSource: r.dex_source ?? null, provider: r.provider, launchReached: r.launch_reached, observedAt: new Date(r.observed_at).toISOString(),
  };
}
const toRow = (o: EarlyBuyerObservation): Row => ({
  token_id: o.tokenId, chain: o.chain, mint: o.mint, wallet_address: o.walletAddress, rank: o.rank, excluded: o.excluded, tag: o.tag, tag_label: o.tagLabel,
  first_buy_at: o.firstBuyAt, signature: o.signature, side: o.side, token_amount: o.tokenAmount, quote_amount: o.quoteAmount, quote_kind: o.quoteKind, price_per_token: o.pricePerToken,
  dex_source: o.dexSource, provider: o.provider, launch_reached: o.launchReached, observed_at: o.observedAt,
});

/** Supabase early-buyer store. Server-side service-role access only. Unverified against a live project (SQL is tested on PGlite). */
export class SupabaseEarlyBuyerRepository implements EarlyBuyerRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async upsertMany(rows: readonly EarlyBuyerObservation[]) {
    const out = { inserted: 0, updated: 0, unchanged: 0 };
    const byToken = new Map<string, EarlyBuyerObservation[]>();
    for (const r of rows) byToken.set(r.tokenId, [...(byToken.get(r.tokenId) ?? []), r]);
    for (const [tokenId, list] of byToken) {
      const { data, error } = await this.db.from("token_early_buyers").select("*").eq("token_id", tokenId).in("wallet_address", list.map((r) => r.walletAddress));
      fail(error, "read early buyers");
      const existing = new Map((data ?? []).map((d) => [(d as Row).wallet_address as string, toObs(d as Row)]));
      const write: Row[] = [];
      for (const r of list) {
        const { row, change } = mergeEarlyBuyer(existing.get(r.walletAddress) ?? null, r);
        out[change]++;
        if (change !== "unchanged") write.push(toRow(row));
      }
      if (write.length) {
        const { error: e2 } = await this.db.from("token_early_buyers").upsert(write, { onConflict: "token_id,wallet_address" });
        fail(e2, "upsert early buyers");
      }
    }
    return out;
  }

  async listForToken(tokenId: string, opts: { includeExcluded?: boolean; limit?: number } = {}): Promise<StoredEarlyBuyer[]> {
    let q = this.db.from("token_early_buyers").select("*").eq("token_id", tokenId);
    if (!opts.includeExcluded) q = q.eq("excluded", false);
    const { data, error } = await q.order("excluded", { ascending: true }).order("first_buy_at", { ascending: true }).limit(opts.limit ?? 100);
    fail(error, "list early buyers");
    return (data ?? []).map((r) => ({ ...toObs(r as Row), id: (r as Row).id }));
  }

  async countForToken(tokenId: string) {
    const count = async (excluded: boolean) => {
      const { count: c, error } = await this.db.from("token_early_buyers").select("id", { count: "exact", head: true }).eq("token_id", tokenId).eq("excluded", excluded);
      fail(error, "count early buyers");
      return c ?? 0;
    };
    return { ranked: await count(false), excluded: await count(true) };
  }

  /** Re-ranks all stored buyers of the token after a (possibly resumed) run; see `planEarlyBuyerReconcile`. */
  async reconcile(tokenId: string, opts: ReconcileOptions) {
    const { data, error } = await this.db.from("token_early_buyers").select("*").eq("token_id", tokenId);
    fail(error, "read early buyers for reconcile");
    const rows: StoredEarlyBuyer[] = (data ?? []).map((r) => ({ ...toObs(r as Row), id: (r as Row).id }));
    const plan = planEarlyBuyerReconcile(rows, opts);
    // Drop first so a changed rank never coexists with rows that are about to disappear.
    if (plan.dropIds.length) {
      const { error: e1 } = await this.db.from("token_early_buyers").delete().in("id", plan.dropIds);
      fail(e1, "drop out-of-bounds early buyers");
    }
    for (let i = 0; i < plan.ranks.length; i += 20) {
      const results = await Promise.all(plan.ranks.slice(i, i + 20).map((u) => this.db.from("token_early_buyers").update({ rank: u.rank }).eq("id", u.id)));
      for (const r of results) fail(r.error, "update early buyer rank");
    }
    if (plan.markLaunchReachedIds.length) {
      const { error: e3 } = await this.db.from("token_early_buyers").update({ launch_reached: true }).in("id", plan.markLaunchReachedIds);
      fail(e3, "mark launch reached");
    }
    return { ranked: plan.ranked, dropped: plan.dropped };
  }
}
