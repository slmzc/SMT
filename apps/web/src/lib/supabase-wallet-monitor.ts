import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type {
  MonitorControl, MonitorRunRecord, MonitorRunStatus, MonitorRunSummary, MonitorState, MonitorTier, NewActivityEvent, QuoteKind, WalletActivityEvent, WalletMonitorRepository,
} from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

const num = (v: unknown): number => Number(v);
const RUNS_KEPT = 200;

const toState = (r: Row): MonitorState => ({
  walletId: r.wallet_id, tier: r.tier as MonitorTier, enrolledAt: r.enrolled_at, watermarkAt: r.watermark_at, lastPolledAt: r.last_polled_at ?? null,
  lastSuccessAt: r.last_success_at ?? null, lastEventAt: r.last_event_at ?? null, consecutiveFailures: num(r.consecutive_failures), lastError: r.last_error ?? null,
  nextPollAt: r.next_poll_at ?? null, suspended: Boolean(r.suspended), muted: Boolean(r.muted), gapCount: num(r.gap_count), lastGapAt: r.last_gap_at ?? null, updatedAt: r.updated_at,
});

const toEvent = (r: Row): WalletActivityEvent => ({
  id: r.id, walletId: r.wallet_id, chain: "solana", walletAddress: r.wallet_address, signature: r.signature, tokenMint: r.token_mint, side: r.side,
  blockTime: r.block_time, tokenAmount: num(r.token_amount), quoteMint: r.quote_mint, quoteAmount: num(r.quote_amount), quoteKind: r.quote_kind as QuoteKind,
  source: r.source, tier: r.tier as MonitorTier, detectedAt: r.detected_at,
});

const toRun = (r: Row): MonitorRunRecord => ({
  id: r.id, trigger: r.trigger, status: r.status as MonitorRunStatus, startedAt: r.started_at, finishedAt: r.finished_at ?? null, walletsDue: num(r.wallets_due),
  walletsPolled: num(r.wallets_polled), walletsEnrolled: num(r.wallets_enrolled), newEvents: num(r.new_events), gaps: num(r.gaps), failures: num(r.failures),
  callsUsed: num(r.calls_used), stoppedReason: r.stopped_reason ?? null,
});

/**
 * Supabase adapter for live wallet monitoring (migration 0025).
 * Events are inserted with ON CONFLICT DO NOTHING on (wallet, signature, token, side); PostgREST returns only the rows that were really
 * inserted, so `inserted` counts NEW events. A missing control row reads as paused. Not run against a live project from the build environment.
 */
export class SupabaseWalletMonitorRepository implements WalletMonitorRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async getControl(): Promise<MonitorControl> {
    const { data, error } = await this.db.from("wallet_monitor_control").select("*").eq("id", 1).maybeSingle();
    fail(error, "get monitor control");
    if (!data) return { paused: true, note: null, updatedAt: null };
    const r = data as Row;
    return { paused: Boolean(r.paused), note: r.note ?? null, updatedAt: r.updated_at ?? null };
  }

  async setControl(paused: boolean, note: string | null): Promise<MonitorControl> {
    const updatedAt = new Date().toISOString();
    const { error } = await this.db.from("wallet_monitor_control").upsert({ id: 1, paused, note, updated_at: updatedAt }, { onConflict: "id" });
    fail(error, "set monitor control");
    return { paused, note, updatedAt };
  }

  async getStates(walletIds: readonly string[]): Promise<MonitorState[]> {
    if (walletIds.length === 0) return [];
    const out: MonitorState[] = [];
    for (let i = 0; i < walletIds.length; i += 200) {
      const { data, error } = await this.db.from("wallet_monitor_state").select("*").in("wallet_id", walletIds.slice(i, i + 200));
      fail(error, "get monitor states");
      out.push(...((data ?? []) as Row[]).map(toState));
    }
    return out;
  }

  async listStates(limit = 200): Promise<MonitorState[]> {
    const { data, error } = await this.db.from("wallet_monitor_state").select("*").order("updated_at", { ascending: false }).limit(Math.min(Math.max(1, limit), 1000));
    fail(error, "list monitor states");
    return ((data ?? []) as Row[]).map(toState);
  }

  async saveState(s: MonitorState): Promise<void> {
    const { error } = await this.db.from("wallet_monitor_state").upsert(
      {
        wallet_id: s.walletId, tier: s.tier, enrolled_at: s.enrolledAt, watermark_at: s.watermarkAt, last_polled_at: s.lastPolledAt, last_success_at: s.lastSuccessAt,
        last_event_at: s.lastEventAt, consecutive_failures: s.consecutiveFailures, last_error: s.lastError, next_poll_at: s.nextPollAt, suspended: s.suspended,
        muted: s.muted, gap_count: s.gapCount, last_gap_at: s.lastGapAt, updated_at: s.updatedAt,
      },
      { onConflict: "wallet_id" },
    );
    fail(error, "save monitor state");
  }

  async insertEvents(events: readonly NewActivityEvent[]): Promise<{ inserted: number }> {
    if (events.length === 0) return { inserted: 0 };
    let inserted = 0;
    for (let i = 0; i < events.length; i += 200) {
      const rows = events.slice(i, i + 200).map((e) => ({
        wallet_id: e.walletId, chain: e.chain, wallet_address: e.walletAddress, signature: e.signature, token_mint: e.tokenMint, side: e.side, block_time: e.blockTime,
        token_amount: e.tokenAmount, quote_mint: e.quoteMint, quote_amount: e.quoteAmount, quote_kind: e.quoteKind, source: e.source, tier: e.tier, detected_at: e.detectedAt,
      }));
      const { data, error } = await this.db.from("wallet_activity_events").upsert(rows, { onConflict: "wallet_id,signature,token_mint,side", ignoreDuplicates: true }).select("id");
      fail(error, "insert activity events");
      inserted += (data ?? []).length;
    }
    return { inserted };
  }

  async listEvents(query: { walletId?: string; side?: "buy" | "sell"; limit?: number } = {}): Promise<WalletActivityEvent[]> {
    let q = this.db.from("wallet_activity_events").select("*").order("block_time", { ascending: false }).limit(Math.min(Math.max(1, query.limit ?? 100), 500));
    if (query.walletId) q = q.eq("wallet_id", query.walletId);
    if (query.side) q = q.eq("side", query.side);
    const { data, error } = await q;
    fail(error, "list activity events");
    return ((data ?? []) as Row[]).map(toEvent);
  }

  async startRun(run: { trigger: "tick" | "manual"; startedAt: string }): Promise<string> {
    const { data, error } = await this.db.from("wallet_monitor_runs").insert({ trigger: run.trigger, status: "running", started_at: run.startedAt }).select("id").single();
    fail(error, "start monitor run");
    return (data as Row).id as string;
  }

  async finishRun(id: string, s: MonitorRunSummary): Promise<void> {
    const { error } = await this.db.from("wallet_monitor_runs").update({
      status: s.status, finished_at: s.finishedAt, wallets_due: s.walletsDue, wallets_polled: s.walletsPolled, wallets_enrolled: s.walletsEnrolled, new_events: s.newEvents,
      gaps: s.gaps, failures: s.failures, calls_used: s.callsUsed, stopped_reason: s.stoppedReason,
    }).eq("id", id);
    fail(error, "finish monitor run");
    // Best effort: keep the newest RUNS_KEPT runs. A pruning problem never fails the run.
    try {
      const { data } = await this.db.from("wallet_monitor_runs").select("id").order("started_at", { ascending: false }).range(RUNS_KEPT, RUNS_KEPT + 199);
      const old = ((data ?? []) as Row[]).map((r) => r.id as string);
      if (old.length) await this.db.from("wallet_monitor_runs").delete().in("id", old);
    } catch {
      /* ignored */
    }
  }

  async listRuns(limit = 20): Promise<MonitorRunRecord[]> {
    const { data, error } = await this.db.from("wallet_monitor_runs").select("*").order("started_at", { ascending: false }).limit(Math.min(Math.max(1, limit), 200));
    fail(error, "list monitor runs");
    return ((data ?? []) as Row[]).map(toRun);
  }
}
