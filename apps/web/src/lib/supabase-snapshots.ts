import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { AnalysisSnapshot, AnalysisSnapshotRepository, SnapshotKind } from "@smia/shared";

/** Supabase adapter for migration 0033. Unverified against a live project (SQL is tested on PGlite). */
export class SupabaseAnalysisSnapshotRepository implements AnalysisSnapshotRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async get(kind: SnapshotKind, chain: string, address: string) {
    const { data, error } = await this.db.from("analysis_snapshots").select("*").eq("kind", kind).eq("chain", chain).eq("address", address).maybeSingle();
    if (error) throw new Error(`read analysis_snapshots: ${error.message}`);
    return data ? { kind, chain, address, data: data.data as unknown, observedAt: String(data.observed_at) } : null;
  }
  async save(s: AnalysisSnapshot) {
    const { error } = await this.db.from("analysis_snapshots").upsert({ kind: s.kind, chain: s.chain, address: s.address, data: s.data, observed_at: s.observedAt });
    if (error) throw new Error(`save analysis_snapshots: ${error.message}`);
  }
}
