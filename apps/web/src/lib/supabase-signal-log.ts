import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Heartbeat, NewRadarSignal, RadarSignal, SignalLogRepository } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const read = (r: Row): RadarSignal => ({
  id: r.id, key: r.dedupe_key, kind: r.kind, mint: r.mint, createdAt: new Date(r.created_at).toISOString(), independent: r.independent, wallets: r.wallets,
  priceUsd: r.price_usd === null ? null : Number(r.price_usd), marketCapUsd: r.market_cap_usd === null ? null : Number(r.market_cap_usd),
  outcomes: r.outcomes ?? {}, notifiedAt: r.notified_at, isSynthetic: r.is_synthetic,
});

/** Supabase adapter for migration 0030. Unverified against a live project (SQL is tested on PGlite). */
export class SupabaseSignalLogRepository implements SignalLogRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async list(limit = 1000) {
    const { data, error } = await this.db.from("radar_signals").select("*").order("created_at", { ascending: false }).limit(limit);
    if (error) throw new Error(`read radar_signals: ${error.message}`);
    return (data ?? []).map(read);
  }
  async add(s: NewRadarSignal) {
    const { data, error } = await this.db.from("radar_signals").upsert({
      dedupe_key: s.key, kind: s.kind, mint: s.mint, created_at: s.createdAt, independent: s.independent, wallets: s.wallets,
      price_usd: s.priceUsd, market_cap_usd: s.marketCapUsd, outcomes: s.outcomes, notified_at: s.notifiedAt, is_synthetic: s.isSynthetic,
    }, { onConflict: "dedupe_key", ignoreDuplicates: true }).select("*");
    if (error) throw new Error(`save radar_signals: ${error.message}`);
    return data?.[0] ? read(data[0]) : null;
  }
  async saveOutcomes(id: string, outcomes: RadarSignal["outcomes"]) {
    const { error } = await this.db.from("radar_signals").update({ outcomes }).eq("id", id);
    if (error) throw new Error(`save outcome: ${error.message}`);
  }
  async markNotified(id: string, at: string) {
    const { error } = await this.db.from("radar_signals").update({ notified_at: at }).eq("id", id);
    if (error) throw new Error(`mark notified: ${error.message}`);
  }
  async beat(name: string, at: string, note: string | null = null) {
    const { error } = await this.db.from("app_heartbeats").upsert({ name, at, note: note?.slice(0, 300) ?? null });
    if (error) throw new Error(`save heartbeat: ${error.message}`);
  }
  async beats(): Promise<Heartbeat[]> {
    const { data, error } = await this.db.from("app_heartbeats").select("*");
    if (error) throw new Error(`read heartbeats: ${error.message}`);
    return (data ?? []).map((r: Row) => ({ name: r.name, at: new Date(r.at).toISOString(), note: r.note }));
  }
}
