import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { SignalRepository, TokenSignal } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}
const columns = (s: TokenSignal) => ({ id: s.id, mint: s.mint, status: s.status, level: s.level, confidence: s.confidence, data: s, created_at: s.createdAt, updated_at: s.updatedAt });
const read = (rows: Row[] | null) => (rows ?? []).map((r) => r.data as TokenSignal);

/** Supabase adapter for migration 0027. Server-side service-role access only. Unverified against a live project (SQL is tested on PGlite). */
export class SupabaseSignalRepository implements SignalRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async listActive() {
    const { data, error } = await this.db.from("token_signals").select("data").eq("status", "active").limit(500);
    fail(error, "list active signals");
    return read(data);
  }
  async list(limit = 50) {
    const { data, error } = await this.db.from("token_signals").select("data").order("updated_at", { ascending: false }).limit(limit);
    fail(error, "list signals");
    return read(data);
  }
  async latestForMint(mint: string) {
    const { data, error } = await this.db.from("token_signals").select("data").eq("mint", mint).order("created_at", { ascending: false }).limit(1);
    fail(error, "latest signal");
    return read(data)[0] ?? null;
  }
  async insert(signal: TokenSignal) {
    const { error } = await this.db.from("token_signals").insert(columns(signal));
    if (error?.code === "23505") return false;
    fail(error, "insert signal");
    return true;
  }
  async update(signal: TokenSignal) {
    // Only a still-active row changes: a closed signal is never reopened by a late writer.
    const { error } = await this.db.from("token_signals").update(columns(signal)).eq("id", signal.id).eq("status", "active");
    fail(error, "update signal");
  }
}
