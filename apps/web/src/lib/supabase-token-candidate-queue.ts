import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { EnqueueQualifiedTokenInput, TokenQueueItem, TokenQueueRepository, TokenQueueStatus } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

function toItem(r: Row): TokenQueueItem {
  return { id: r.id, tokenId: r.token_id, chain: r.chain, address: r.address, status: r.status, attempts: Number(r.attempts ?? 0), priority: Number(r.priority ?? 1), lastError: r.last_error ?? null, queuedAt: r.queued_at, processedAt: r.processed_at ?? null };
}

/** Supabase qualified-token queue. Server-side service-role access only. */
export class SupabaseTokenCandidateQueueRepository implements TokenQueueRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async enqueueQualifiedToken(input: EnqueueQualifiedTokenInput): Promise<{ queued: boolean }> {
    const { data, error } = await this.db.rpc("enqueue_qualified_token", {
      p_token_id: input.tokenId, p_chain: input.chain, p_address: input.address, p_priority: Math.max(0, Math.min(10, Math.floor(input.priority ?? 1))),
    });
    if (error && (error as { code?: string }).code !== "42883") fail(error, "enqueue qualified token");
    if (!error) return { queued: Boolean((data as Row[] | null)?.[0]?.queued ?? true) };
    // Fallback if the SQL function is unavailable: idempotent insert.
    const { error: insertError } = await this.db.from("token_candidate_queue").upsert(
      { token_id: input.tokenId, status: "queued", priority: Math.max(0, Math.min(10, Math.floor(input.priority ?? 1))) },
      { onConflict: "token_id", ignoreDuplicates: true },
    );
    fail(insertError, "enqueue qualified token fallback");
    return { queued: true };
  }
  async claimNext(): Promise<TokenQueueItem | null> {
    const { data, error } = await this.db.rpc("claim_next_token_queue_item");
    if (error) fail(error, "claim token queue item");
    const row = (data as Row[] | null)?.[0];
    return row ? toItem(row) : null;
  }
  async complete(id: string): Promise<void> {
    const { error } = await this.db.from("token_candidate_queue").update({ status: "done", processed_at: new Date().toISOString() }).eq("id", id);
    fail(error, "complete token queue item");
  }
  async fail(id: string, errorMessage: string): Promise<void> {
    const { error } = await this.db.from("token_candidate_queue").update({ status: "failed", last_error: errorMessage.slice(0, 500), processed_at: new Date().toISOString() }).eq("id", id);
    fail(error, "fail token queue item");
  }
  async list(limit = 50): Promise<TokenQueueItem[]> {
    const { data, error } = await this.db.from("token_candidate_queue").select("*").order("priority", { ascending: false }).order("queued_at", { ascending: false }).limit(limit);
    fail(error, "list token queue");
    return ((data ?? []) as Row[]).map(toItem);
  }
  async countByStatus(): Promise<Record<TokenQueueStatus, number>> {
    const out = { queued: 0, processing: 0, done: 0, failed: 0 };
    for (const status of ["queued", "processing", "done", "failed"] as const) {
      const { count, error } = await this.db.from("token_candidate_queue").select("id", { count: "exact", head: true }).eq("status", status);
      fail(error, `count ${status}`);
      out[status] = count ?? 0;
    }
    return out;
  }
}
