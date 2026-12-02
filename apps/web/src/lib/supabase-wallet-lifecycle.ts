import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { LifecycleHistoryEntry, LifecycleReasonCode, LifecycleState, WalletLifecycleRecord, WalletLifecycleRepository } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/**
 * Supabase adapter for the wallet lifecycle (migration 0020).
 * `save` writes the history row FIRST and the state row second, so a state change is never visible without its audit entry.
 * The two writes are separate requests (not one transaction); if the second fails the audit row remains and the next
 * evaluation re-applies the same decision. History is append-only (DB trigger).
 */
export class SupabaseWalletLifecycleRepository implements WalletLifecycleRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async get(walletId: string): Promise<WalletLifecycleRecord | null> {
    const { data, error } = await this.db.from("wallet_lifecycle").select("*").eq("wallet_id", walletId).maybeSingle();
    fail(error, "get wallet lifecycle");
    if (!data) return null;
    const r = data as Row;
    return { walletId: r.wallet_id, state: r.state as LifecycleState, pinned: Boolean(r.pinned), since: r.since, updatedAt: r.updated_at };
  }

  async save(record: WalletLifecycleRecord, entry: Omit<LifecycleHistoryEntry, "id" | "createdAt"> | null): Promise<void> {
    if (entry) {
      const { error } = await this.db.from("wallet_lifecycle_history").insert({
        wallet_id: entry.walletId,
        from_state: entry.fromState,
        to_state: entry.toState,
        actor: entry.actor,
        reason_code: entry.reasonCode,
        note: entry.note,
        score_version: entry.scoreVersion,
        score: entry.score,
        confidence: entry.confidence,
      });
      fail(error, "append lifecycle history");
    }
    const { error } = await this.db.from("wallet_lifecycle").upsert(
      { wallet_id: record.walletId, state: record.state, pinned: record.pinned, since: record.since, updated_at: record.updatedAt },
      { onConflict: "wallet_id" },
    );
    fail(error, "save wallet lifecycle");
  }

  async listByStates(states: readonly LifecycleState[], limit = 500): Promise<WalletLifecycleRecord[]> {
    if (states.length === 0) return [];
    const { data, error } = await this.db
      .from("wallet_lifecycle")
      .select("*")
      .in("state", [...states])
      .order("since", { ascending: true })
      .limit(Math.min(Math.max(1, limit), 1000));
    fail(error, "list lifecycle by states");
    return ((data ?? []) as Row[]).map((r) => ({ walletId: r.wallet_id, state: r.state as LifecycleState, pinned: Boolean(r.pinned), since: r.since, updatedAt: r.updated_at }));
  }

  async listHistory(walletId: string, limit = 50): Promise<LifecycleHistoryEntry[]> {
    const { data, error } = await this.db
      .from("wallet_lifecycle_history")
      .select("*")
      .eq("wallet_id", walletId)
      .order("created_at", { ascending: false })
      .limit(Math.min(Math.max(1, limit), 200));
    fail(error, "list lifecycle history");
    return ((data ?? []) as Row[]).map((r) => ({
      id: r.id,
      walletId: r.wallet_id,
      fromState: (r.from_state ?? null) as LifecycleState | null,
      toState: r.to_state as LifecycleState,
      actor: r.actor,
      reasonCode: r.reason_code as LifecycleReasonCode,
      note: r.note ?? null,
      scoreVersion: r.score_version ?? null,
      score: num(r.score),
      confidence: num(r.confidence),
      createdAt: r.created_at,
    }));
  }
}
