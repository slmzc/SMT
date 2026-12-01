import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { RecordTokenScanObservationInput, TokenObservationRepository, TokenScanObservation } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

function toRow(r: Row): TokenScanObservation {
  return { id: r.id, tokenId: r.token_id, queueItemId: r.queue_item_id ?? null, chain: r.chain, mint: r.mint, pagesFetched: Number(r.pages_fetched ?? 0), transactionsFetched: Number(r.transactions_fetched ?? 0), reachedEnd: Boolean(r.reached_end), launchReached: Boolean(r.launch_reached), rateLimited: Boolean(r.rate_limited), candidatesCreated: Number(r.candidates_created ?? 0), apiCalls: Number(r.api_calls ?? 0), sourceStats: r.source_stats ?? [], notes: r.notes ?? [], scannedAt: r.scanned_at };
}

export class SupabaseTokenObservationRepository implements TokenObservationRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async record(input: RecordTokenScanObservationInput): Promise<TokenScanObservation> {
    const { data, error } = await this.db.from("token_scan_observations").insert({
      token_id: input.tokenId, queue_item_id: input.queueItemId ?? null, chain: input.chain, mint: input.mint,
      pages_fetched: input.pagesFetched, transactions_fetched: input.transactionsFetched, reached_end: input.reachedEnd,
      launch_reached: input.launchReached, rate_limited: input.rateLimited, candidates_created: input.candidatesCreated,
      api_calls: input.apiCalls, source_stats: input.sourceStats, notes: input.notes, scanned_at: input.scannedAt ?? new Date().toISOString(),
    }).select("*").single();
    fail(error, "record token scan observation");
    return toRow(data as Row);
  }
  async listForToken(tokenId: string, limit = 20): Promise<TokenScanObservation[]> {
    const { data, error } = await this.db.from("token_scan_observations").select("*").eq("token_id", tokenId).order("scanned_at", { ascending: false }).limit(limit);
    fail(error, "list token scan observations");
    return ((data ?? []) as Row[]).map(toRow);
  }
}
