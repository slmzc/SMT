import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { BtcBalancePoint, BtcCategory, BtcRepository, BtcStoredTx, BtcWallet } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const n = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const wallet = (r: Row): BtcWallet => ({ address: r.address, label: r.label, category: r.category, active: r.active, addedAt: r.added_at, lastCheckedAt: r.last_checked_at, lastError: r.last_error, balanceSats: n(r.balance_sats), txCount: n(r.tx_count), baselineDone: r.baseline_done });
const tx = (r: Row): BtcStoredTx => ({
  address: r.address, txid: r.txid, confirmed: r.confirmed, blockHeight: n(r.block_height), blockTime: n(r.block_time), inSats: Number(r.in_sats), outSats: Number(r.out_sats), netSats: Number(r.net_sats),
  direction: r.direction, feeSats: n(r.fee_sats), counterparties: r.counterparties ?? [], counterpartyCount: r.counterparty_count, batch: r.batch, firstSeenAt: r.first_seen_at, btcUsd: n(r.btc_usd), isNew: r.is_new, notifiedAt: r.notified_at,
});

/** Supabase adapter for migration 0041. Unverified against a live project (the SQL is tested on PGlite). */
export class SupabaseBtcRepository implements BtcRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  private check(what: string, error: { message: string } | null) {
    if (error) throw new Error(`${what}: ${error.message}`);
  }
  async listWallets() {
    const { data, error } = await this.db.from("btc_wallets").select("*").order("added_at").limit(1000);
    this.check("read btc_wallets", error);
    return (data as Row[]).map(wallet);
  }
  async upsertWallet(w: { address: string; label: string; category: BtcCategory }, now: string) {
    const { data, error } = await this.db.from("btc_wallets").select("address").eq("address", w.address).maybeSingle();
    this.check("read btc_wallets", error);
    if (data) this.check("update btc_wallets", (await this.db.from("btc_wallets").update({ label: w.label, category: w.category, active: true }).eq("address", w.address)).error);
    else this.check("save btc_wallets", (await this.db.from("btc_wallets").insert({ address: w.address, label: w.label, category: w.category, added_at: now })).error);
    return { existed: !!data };
  }
  async setActive(address: string, active: boolean) {
    this.check("update btc_wallets", (await this.db.from("btc_wallets").update({ active }).eq("address", address)).error);
  }
  async removeWallet(address: string) {
    this.check("delete btc_wallets", (await this.db.from("btc_wallets").delete().eq("address", address)).error);
  }
  async markChecked(address: string, o: { at: string; error: string | null; baselineDone: boolean; balanceSats?: number | null; txCount?: number | null }) {
    const patch: Row = { last_checked_at: o.at, last_error: o.error };
    if (o.baselineDone) patch.baseline_done = true;
    if (o.balanceSats !== undefined && o.balanceSats !== null) patch.balance_sats = o.balanceSats;
    if (o.txCount !== undefined && o.txCount !== null) patch.tx_count = o.txCount;
    this.check("update btc_wallets", (await this.db.from("btc_wallets").update(patch).eq("address", address)).error);
  }
  async saveTxs(txs: readonly BtcStoredTx[]) {
    if (!txs.length) return [];
    const address = txs[0]!.address;
    const { data: have, error } = await this.db.from("btc_txs").select("txid").eq("address", address).in("txid", txs.map((t) => t.txid));
    this.check("read btc_txs", error);
    const seen = new Set((have as Row[]).map((r) => r.txid as string));
    const fresh = txs.filter((t) => !seen.has(t.txid));
    if (fresh.length) {
      const rows = fresh.map((t) => ({
        address: t.address, txid: t.txid, confirmed: t.confirmed, block_height: t.blockHeight, block_time: t.blockTime, in_sats: t.inSats, out_sats: t.outSats, net_sats: t.netSats, direction: t.direction,
        fee_sats: t.feeSats, counterparties: t.counterparties, counterparty_count: t.counterpartyCount, batch: t.batch, first_seen_at: t.firstSeenAt, btc_usd: t.btcUsd, is_new: t.isNew,
      }));
      this.check("save btc_txs", (await this.db.from("btc_txs").insert(rows)).error);
    }
    for (const t of txs.filter((x) => seen.has(x.txid))) {
      this.check("update btc_txs", (await this.db.from("btc_txs").update({ confirmed: t.confirmed, block_height: t.blockHeight, block_time: t.blockTime, fee_sats: t.feeSats }).eq("address", t.address).eq("txid", t.txid)).error);
    }
    return fresh;
  }
  async listTxs(o: { address?: string; sinceIso?: string; limit?: number; minAbsSats?: number } = {}) {
    let q = this.db.from("btc_txs").select("*").order("block_time", { ascending: false, nullsFirst: true }).order("first_seen_at", { ascending: false });
    if (o.address) q = q.eq("address", o.address);
    if (o.sinceIso) q = q.gte("first_seen_at", o.sinceIso);
    const { data, error } = await q.limit(o.minAbsSats ? 5000 : (o.limit ?? 200));
    this.check("read btc_txs", error);
    const all = (data as Row[]).map(tx);
    return (o.minAbsSats ? all.filter((t) => Math.abs(t.netSats) >= o.minAbsSats!) : all).slice(0, o.limit ?? 200);
  }
  async markNotified(keys: readonly { address: string; txid: string }[], at: string) {
    for (const k of keys) this.check("update btc_txs", (await this.db.from("btc_txs").update({ notified_at: at }).eq("address", k.address).eq("txid", k.txid)).error);
  }
  async addBalance(p: BtcBalancePoint) {
    this.check("save btc_balances", (await this.db.from("btc_balances").upsert({ address: p.address, observed_at: p.observedAt, balance_sats: p.balanceSats, btc_usd: p.btcUsd }, { onConflict: "address,observed_at" })).error);
  }
  async listBalances(address: string, limit = 200) {
    const { data, error } = await this.db.from("btc_balances").select("*").eq("address", address).order("observed_at", { ascending: false }).limit(limit);
    this.check("read btc_balances", error);
    return (data as Row[]).map((r): BtcBalancePoint => ({ address: r.address, observedAt: r.observed_at, balanceSats: Number(r.balance_sats), btcUsd: n(r.btc_usd) }));
  }
}
