import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { ExtractionProgress, ExtractionProgressRepository } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

function toProgress(r: Row): ExtractionProgress {
  return {
    tokenId: r.token_id, chain: r.chain, mint: r.mint, status: r.status, cursor: r.cursor ?? null,
    pagesFetchedTotal: r.pages_fetched_total, transactionsTotal: r.transactions_total, runs: r.runs, consecutiveFailures: r.consecutive_failures,
    firstActivityAt: iso(r.first_activity_at), launchReached: r.launch_reached, lastError: r.last_error ?? null, stopReason: r.stop_reason ?? null,
    startedAt: iso(r.started_at)!, updatedAt: iso(r.updated_at)!,
  };
}

const toRow = (p: ExtractionProgress): Row => ({
  token_id: p.tokenId, chain: p.chain, mint: p.mint, status: p.status, cursor: p.cursor,
  pages_fetched_total: p.pagesFetchedTotal, transactions_total: p.transactionsTotal, runs: p.runs, consecutive_failures: p.consecutiveFailures,
  first_activity_at: p.firstActivityAt, launch_reached: p.launchReached, last_error: p.lastError, stop_reason: p.stopReason,
  started_at: p.startedAt, updated_at: p.updatedAt,
});

/** Supabase store of resumable extraction progress. Server-side service-role access only. Unverified against a live project (SQL is tested on PGlite). */
export class SupabaseExtractionProgressRepository implements ExtractionProgressRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async get(tokenId: string) {
    const { data, error } = await this.db.from("token_extraction_progress").select("*").eq("token_id", tokenId).maybeSingle();
    fail(error, "read extraction progress");
    return data ? toProgress(data as Row) : null;
  }

  async save(progress: ExtractionProgress) {
    const { error } = await this.db.from("token_extraction_progress").upsert(toRow(progress), { onConflict: "token_id" });
    fail(error, "save extraction progress");
  }

  async listResumable(limit = 1) {
    const { data, error } = await this.db.from("token_extraction_progress").select("*").eq("status", "in_progress").order("updated_at", { ascending: true }).limit(limit);
    fail(error, "list resumable extractions");
    return (data ?? []).map((r) => toProgress(r as Row));
  }
}
