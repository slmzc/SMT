import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  CANDIDATE_DEFAULT_PAGE_SIZE,
  CANDIDATE_MAX_PAGE_SIZE,
  CANDIDATE_STATUSES,
  CandidateNotFoundError,
  CandidateWalletNotFoundError,
  DEFAULT_DISCOVERY_SETTINGS,
  MAX_RAW_ADDRESS_LENGTH,
  TargetNotFoundError,
  UnknownSourceError,
  REJECTION_DEDUPE_MS,
  mapTransitionDbError,
  normalizeAddress,
  validateDiscoveryTargetMint,
  validateSourcePatch,
  validateTransition,
  RUN_STALE_LOCK_SECONDS,
  type CandidatePage,
  type CandidateQuery,
  type CandidateRecord,
  type CandidateStatus,
  type CandidateStatusChange,
  type Chain,
  type DiscoveryAuditEntry,
  type DiscoveryRejection,
  type DiscoveryRepository,
  type DiscoveryRunRecord,
  type DiscoverySettings,
  type DiscoverySourceRow,
  type FinishRunPatch,
  type RunTrigger,
  type SettingsPatch,
  type SourcePatch,
  type DiscoveryTarget,
  type NewCandidateInput,
  type PreWalletRejectionCode,
  type TransitionOptions,
  type UpsertDiscoveryTargetInput,
  parseQualificationRules,
} from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

function toCandidate(r: Row): CandidateRecord {
  return {
    id: r.id,
    walletId: r.wallet_id,
    status: r.status,
    reasonCode: r.reason_code,
    reason: r.reason,
    priority: Number(r.priority),
    priorityVersion: r.priority_version,
    priorityComponents: r.priority_components ?? {},
    attempts: r.attempts,
    nextAttemptAt: r.next_attempt_at,
    leaseUntil: r.lease_until,
    lastError: r.last_error,
    qualificationVersion: r.qualification_version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    statusChangedAt: r.status_changed_at,
  };
}

function toRejection(r: Row): DiscoveryRejection {
  return {
    id: Number(r.id),
    chain: r.chain,
    rawAddress: r.raw_address,
    source: r.source,
    reasonCode: r.reason_code,
    reason: r.reason,
    runId: r.run_id,
    seenAt: r.seen_at,
  };
}

function toTarget(r: Row): DiscoveryTarget {
  return {
    id: r.id,
    chain: r.chain,
    mint: r.mint,
    label: r.label,
    enabled: Boolean(r.enabled),
    lastScannedAt: r.last_scanned_at,
    holdersScannedAt: r.holders_scanned_at ?? null,
    createdAt: r.created_at,
  };
}

function toRun(r: Row): DiscoveryRunRecord {
  return {
    id: r.id,
    trigger: r.trigger,
    status: r.status,
    actor: r.actor,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    sourceStats: r.source_stats ?? [],
    apiCalls: Number(r.api_calls ?? 0),
    errors: r.errors ?? [],
    partialReasons: r.partial_reasons ?? [],
  };
}

function toSettings(r: Row | null): DiscoverySettings {
  if (!r) return { ...DEFAULT_DISCOVERY_SETTINGS };
  return { enabled: Boolean(r.enabled), pausedAt: r.paused_at ?? null, updatedAt: r.updated_at ?? null, updatedBy: r.updated_by ?? null, qualification: (r.qualification ?? {}) as Record<string, number> };
}

/**
 * Supabase/Postgres implementation of DiscoveryRepository (server-side, service-role key only).
 * Status changes go through the transition_candidate() SQL function (validated + atomic with the history row).
 * NOTE: the SQL is exercised by packages/shared/tests/sql-migrations.test.ts (PGlite); this adapter layer
 * has not been run against a live Supabase project yet (same status as the M1–M3 adapter).
 */
export class SupabaseDiscoveryRepository implements DiscoveryRepository {
  private db: SupabaseClient;

  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async createCandidate(input: NewCandidateInput) {
    const { data, error } = await this.db.rpc("create_candidate", {
      p_wallet_id: input.walletId,
      p_reason_code: input.reasonCode,
      p_reason: input.reason,
      p_priority: input.priority ?? 0,
      p_priority_version: input.priorityVersion ?? null,
      p_priority_components: input.priorityComponents ?? {},
      p_actor: input.actor,
      p_now: input.at ?? new Date().toISOString(),
    });
    if (error) {
      if ((error as { code?: string }).code === "23503") throw new CandidateWalletNotFoundError(input.walletId);
      fail(error, "create candidate");
    }
    const row = (data as Row[] | null)?.[0];
    if (!row) throw new Error("create candidate: no result");
    const candidate = await this.getCandidate(row.out_candidate_id as string);
    if (!candidate) throw new CandidateNotFoundError(row.out_candidate_id as string);
    return { candidate, created: Boolean(row.out_created) };
  }

  async getCandidate(id: string) {
    const { data, error } = await this.db.from("discovery_candidates").select("*").eq("id", id).maybeSingle();
    fail(error, "get candidate");
    return data ? toCandidate(data as Row) : null;
  }

  async getCandidateByWallet(walletId: string) {
    const { data, error } = await this.db.from("discovery_candidates").select("*").eq("wallet_id", walletId).maybeSingle();
    fail(error, "get candidate by wallet");
    return data ? toCandidate(data as Row) : null;
  }

  async listCandidates(query: CandidateQuery = {}): Promise<CandidatePage> {
    const pageSize = Math.min(Math.max(1, Math.floor(query.pageSize ?? CANDIDATE_DEFAULT_PAGE_SIZE)), CANDIDATE_MAX_PAGE_SIZE);
    const page = Math.max(1, Math.floor(query.page ?? 1));
    // source / token filters: candidate -> wallet -> discovery_events (PostgREST embedded inner join, so the
    // candidate row is returned once however many events match). Both filters apply to the same event.
    // Unverified against a live Supabase project (see CHANGELOG M4.9a).
    const byEvent = Boolean(query.source || query.token);
    let q = this.db
      .from("discovery_candidates")
      .select(byEvent ? "*, wallets!inner(discovery_events!inner(id))" : "*", { count: "exact" });
    if (query.status) q = q.eq("status", query.status);
    if (query.source) q = q.eq("wallets.discovery_events.source", query.source);
    if (query.token) q = q.contains("wallets.discovery_events.metadata", { evidence: [{ mint: query.token }] });
    q =
      query.sort === "updated"
        ? q.order("updated_at", { ascending: false }).order("id")
        : query.sort === "discovered"
          ? q.order("created_at", { ascending: false }).order("id")
          : q.order("priority", { ascending: false }).order("created_at", { ascending: true }).order("id");
    const from = (page - 1) * pageSize;
    const { data, error, count } = await q.range(from, from + pageSize - 1);
    fail(error, "list candidates");
    return { items: ((data ?? []) as Row[]).map(toCandidate), total: count ?? 0, page, pageSize };
  }

  async countByStatus() {
    const out = Object.fromEntries(CANDIDATE_STATUSES.map((s) => [s, 0])) as Record<CandidateStatus, number>;
    await Promise.all(
      CANDIDATE_STATUSES.map(async (s) => {
        const { count, error } = await this.db.from("discovery_candidates").select("id", { count: "exact", head: true }).eq("status", s);
        fail(error, "count candidates");
        out[s] = count ?? 0;
      }),
    );
    return out;
  }

  async transitionCandidate(id: string, to: CandidateStatus, opts: TransitionOptions) {
    // Fast, typed pre-check (also covers the user-only rule, which SQL cannot know). SQL re-validates atomically.
    const current = await this.getCandidate(id);
    if (!current) throw new CandidateNotFoundError(id);
    const err = validateTransition(current.status, to, { actor: opts.actor, reasonCode: opts.reasonCode, expectedFrom: opts.expectedFrom });
    if (err) throw err;
    const { error } = await this.db.rpc("transition_candidate", {
      p_candidate_id: id,
      p_to: to,
      p_reason_code: opts.reasonCode ?? null,
      p_reason: opts.reason ?? null,
      p_actor: opts.actor,
      p_expected_from: current.status, // guards against a concurrent change between the read above and the write
      p_now: opts.at ?? new Date().toISOString(),
    });
    if (error) throw mapTransitionDbError(error.message, id);
    const after = await this.getCandidate(id);
    if (!after) throw new CandidateNotFoundError(id);
    return after;
  }

  async listStatusHistory(candidateId: string): Promise<CandidateStatusChange[]> {
    const { data, error } = await this.db
      .from("candidate_status_history")
      .select("*")
      .eq("candidate_id", candidateId)
      .order("changed_at", { ascending: true })
      .order("id", { ascending: true });
    fail(error, "list status history");
    return ((data ?? []) as Row[]).map((r) => ({
      id: Number(r.id),
      candidateId: r.candidate_id,
      from: r.from_status,
      to: r.to_status,
      reasonCode: r.reason_code,
      reason: r.reason,
      actor: r.actor,
      at: r.changed_at,
    }));
  }

  async recordRejection(entry: {
    chain: Chain;
    rawAddress: string;
    source: string;
    reasonCode: PreWalletRejectionCode;
    reason?: string;
    runId?: string | null;
    seenAt?: string;
  }) {
    // Same (chain, address, source, code) seen in the last 24h: return that row instead of growing the log on every run.
    const rawAddress = entry.rawAddress.slice(0, MAX_RAW_ADDRESS_LENGTH);
    const since = new Date(Date.parse(entry.seenAt ?? new Date().toISOString()) - REJECTION_DEDUPE_MS).toISOString();
    const dup = await this.db
      .from("discovery_rejections")
      .select("*")
      .eq("chain", entry.chain)
      .eq("raw_address", rawAddress)
      .eq("source", entry.source)
      .eq("reason_code", entry.reasonCode)
      .gte("seen_at", since)
      .limit(1)
      .maybeSingle();
    fail(dup.error, "check duplicate rejection");
    if (dup.data) return toRejection(dup.data as Row);
    const { data, error } = await this.db
      .from("discovery_rejections")
      .insert({
        chain: entry.chain,
        raw_address: entry.rawAddress.slice(0, MAX_RAW_ADDRESS_LENGTH),
        source: entry.source,
        reason_code: entry.reasonCode,
        reason: entry.reason ?? "",
        run_id: entry.runId ?? null,
        seen_at: entry.seenAt ?? new Date().toISOString(),
      })
      .select("*")
      .single();
    fail(error, "record rejection");
    return toRejection(data as Row);
  }

  async listRejections(opts: { reasonCode?: PreWalletRejectionCode; limit?: number } = {}) {
    const limit = Math.min(Math.max(1, opts.limit ?? 50), 500);
    let q = this.db.from("discovery_rejections").select("*").order("seen_at", { ascending: false }).order("id", { ascending: false }).limit(limit);
    if (opts.reasonCode) q = q.eq("reason_code", opts.reasonCode);
    const { data, error } = await q;
    fail(error, "list rejections");
    return ((data ?? []) as Row[]).map(toRejection);
  }

  async ensureSources(defs: readonly { id: string; label: string }[]) {
    if (!defs.length) return;
    // ignoreDuplicates => ON CONFLICT DO NOTHING: a user's enabled/config on an existing row is never overwritten.
    const { error } = await this.db.from("discovery_sources").upsert(defs.map((d) => ({ id: d.id, label: d.label })), { onConflict: "id", ignoreDuplicates: true });
    fail(error, "register discovery sources");
  }

  async listSources(): Promise<DiscoverySourceRow[]> {
    const { data, error } = await this.db.from("discovery_sources").select("id,label,enabled,config").order("id");
    fail(error, "list discovery sources");
    return ((data ?? []) as Row[]).map((r) => ({ id: r.id, label: r.label, enabled: Boolean(r.enabled), config: (r.config ?? {}) as Record<string, unknown> }));
  }

  async upsertTarget(input: UpsertDiscoveryTargetInput, actor?: string): Promise<DiscoveryTarget> {
    const mint = validateDiscoveryTargetMint(input.chain, input.mint);
    const cleanLabel = input.label === undefined ? undefined : input.label?.trim() ? input.label.trim().slice(0, 80) : null;
    const before = actor ? await this.findTarget(input.chain, mint) : null;
    const payload: Row = { chain: input.chain, mint };
    if (cleanLabel !== undefined) payload.label = cleanLabel;
    if (input.enabled !== undefined) payload.enabled = input.enabled;
    const { data, error } = await this.db
      .from("discovery_targets")
      .upsert(payload, { onConflict: "chain,mint" })
      .select("*")
      .single();
    fail(error, "upsert discovery target");
    const saved = toTarget(data as Row);
    if (actor) {
      if (!before) await this.audit(actor, "discovery.target.added", saved.id, { mint: saved.mint, label: saved.label });
      else if (input.enabled !== undefined && input.enabled !== before.enabled) await this.audit(actor, "discovery.target.enabled", saved.id, { mint: saved.mint, enabled: input.enabled });
    }
    return saved;
  }

  async getTarget(id: string): Promise<DiscoveryTarget | null> {
    const { data, error } = await this.db.from("discovery_targets").select("*").eq("id", id).maybeSingle();
    fail(error, "get discovery target");
    return data ? toTarget(data as Row) : null;
  }

  async findTarget(chain: Chain, mint: string): Promise<DiscoveryTarget | null> {
    let normalized: string;
    try {
      normalized = normalizeAddress(chain, mint);
    } catch {
      return null;
    }
    const { data, error } = await this.db.from("discovery_targets").select("*").eq("chain", chain).eq("mint", normalized).maybeSingle();
    fail(error, "find discovery target");
    return data ? toTarget(data as Row) : null;
  }

  async listTargets(opts: { chain?: Chain; enabledOnly?: boolean } = {}): Promise<DiscoveryTarget[]> {
    let q = this.db.from("discovery_targets").select("*").order("created_at", { ascending: false }).order("mint", { ascending: true });
    if (opts.chain) q = q.eq("chain", opts.chain);
    if (opts.enabledOnly) q = q.eq("enabled", true);
    const { data, error } = await q;
    fail(error, "list discovery targets");
    return ((data ?? []) as Row[]).map(toTarget);
  }

  async setTargetEnabled(id: string, enabled: boolean, actor?: string): Promise<DiscoveryTarget> {
    const { data, error } = await this.db.from("discovery_targets").update({ enabled }).eq("id", id).select("*").maybeSingle();
    fail(error, "set discovery target enabled");
    if (!data) throw new TargetNotFoundError(id);
    if (actor) await this.audit(actor, "discovery.target.enabled", id, { mint: (data as Row).mint, enabled });
    return toTarget(data as Row);
  }

  async markTargetScanned(id: string, scannedAt?: string): Promise<DiscoveryTarget> {
    const { data, error } = await this.db
      .from("discovery_targets")
      .update({ last_scanned_at: scannedAt ?? new Date().toISOString() })
      .eq("id", id)
      .select("*")
      .maybeSingle();
    fail(error, "mark discovery target scanned");
    if (!data) throw new TargetNotFoundError(id);
    return toTarget(data as Row);
  }

  async markTargetHoldersScanned(id: string, scannedAt?: string): Promise<DiscoveryTarget> {
    const { data, error } = await this.db
      .from("discovery_targets")
      .update({ holders_scanned_at: scannedAt ?? new Date().toISOString() })
      .eq("id", id)
      .select("*")
      .maybeSingle();
    fail(error, "mark discovery target holders scanned");
    if (!data) throw new TargetNotFoundError(id);
    return toTarget(data as Row);
  }

  async deleteTarget(id: string, actor?: string): Promise<void> {
    const before = actor ? await this.getTarget(id) : null;
    const { error } = await this.db.from("discovery_targets").delete().eq("id", id);
    fail(error, "delete discovery target");
    if (actor && before) await this.audit(actor, "discovery.target.deleted", id, { mint: before.mint });
  }

  async claimCandidates(opts: { limit?: number; leaseSeconds?: number; now?: string } = {}): Promise<CandidateRecord[]> {
    const { data, error } = await this.db.rpc("claim_candidates", {
      p_limit: Math.max(1, Math.min(opts.limit ?? 5, 100)),
      p_lease_seconds: opts.leaseSeconds ?? 600,
      p_now: opts.now ?? new Date().toISOString(),
    });
    fail(error, "claim candidates");
    return ((data ?? []) as Row[]).map(toCandidate);
  }

  async releaseExpiredLeases(now?: string): Promise<number> {
    const { data, error } = await this.db.rpc("release_expired_leases", {
      p_now: now ?? new Date().toISOString(),
    });
    fail(error, "release expired leases");
    return Number(data ?? 0);
  }

  async updateCandidatePriority(
    id: string,
    p: { priority: number; priorityVersion: string; priorityComponents: Record<string, number> },
  ): Promise<CandidateRecord> {
    const { data, error } = await this.db
      .from("discovery_candidates")
      .update({
        priority: p.priority,
        priority_version: p.priorityVersion,
        priority_components: p.priorityComponents,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .select("*")
      .maybeSingle();
    fail(error, "update candidate priority");
    if (!data) throw new CandidateNotFoundError(id);
    return toCandidate(data as Row);
  }

  async setQualificationVersion(id: string, version: string): Promise<CandidateRecord> {
    const { data, error } = await this.db
      .from("discovery_candidates")
      .update({ qualification_version: version, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("*")
      .maybeSingle();
    fail(error, "set qualification version");
    if (!data) throw new CandidateNotFoundError(id);
    return toCandidate(data as Row);
  }

  async deferCandidate(
    id: string,
    opts: { nextAttemptAt: string | null; reason: string; refundAttempt: boolean; actor: string; now?: string },
  ): Promise<CandidateRecord> {
    // One SQL function = one transaction: status, backoff and attempt refund can never be seen half-applied (0009).
    const { data, error } = await this.db.rpc("defer_candidate", {
      p_candidate_id: id,
      p_next_attempt_at: opts.nextAttemptAt,
      p_reason: opts.reason,
      p_refund_attempt: opts.refundAttempt,
      p_actor: opts.actor,
      p_now: opts.now ?? new Date().toISOString(),
    });
    if (error) throw mapTransitionDbError(error.message, id);
    const row = (Array.isArray(data) ? data[0] : data) as Row | undefined;
    if (!row) throw new CandidateNotFoundError(id);
    return toCandidate(row);
  }

  async scheduleCandidateRetry(
    id: string,
    opts: { nextAttemptAt: string | null; lastError?: string | null; actor: string; now?: string },
  ): Promise<CandidateRecord> {
    const { data, error } = await this.db.rpc("schedule_candidate_retry", {
      p_candidate_id: id,
      p_next_attempt_at: opts.nextAttemptAt,
      p_last_error: opts.lastError ?? null,
      p_actor: opts.actor,
      p_now: opts.now ?? new Date().toISOString(),
    });
    if (error) throw mapTransitionDbError(error.message, id);
    const row = (Array.isArray(data) ? data[0] : data) as Row | undefined;
    if (!row) throw new CandidateNotFoundError(id);
    return toCandidate(row);
  }
  // ---- M4.8 -------------------------------------------------------------------------------------------------------------
  private async audit(actor: string, action: string, entityId: string, detail: Record<string, unknown>) {
    const { error } = await this.db.from("audit_log").insert({ actor, action, entity_type: "discovery", entity_id: entityId, detail });
    fail(error, "audit");
  }

  async startRun(opts: { trigger: RunTrigger; actor: string; now?: string; staleSeconds?: number }): Promise<DiscoveryRunRecord | null> {
    const { data, error } = await this.db.rpc("start_discovery_run", {
      p_trigger: opts.trigger,
      p_actor: opts.actor,
      p_now: opts.now ?? new Date().toISOString(),
      p_stale_seconds: opts.staleSeconds ?? RUN_STALE_LOCK_SECONDS,
    });
    fail(error, "start discovery run");
    const row = (Array.isArray(data) ? data[0] : data) as Row | null | undefined;
    return row ? toRun(row) : null;
  }

  async finishRun(id: string, patch: FinishRunPatch): Promise<DiscoveryRunRecord> {
    const { data, error } = await this.db
      .from("discovery_runs")
      .update({
        status: patch.status,
        finished_at: patch.now ?? new Date().toISOString(),
        source_stats: patch.sourceStats,
        api_calls: patch.apiCalls,
        errors: patch.errors,
        partial_reasons: patch.partialReasons,
      })
      .eq("id", id)
      .select("*")
      .maybeSingle();
    fail(error, "finish discovery run");
    if (!data) throw new Error(`Discovery run not found: ${id}`);
    return toRun(data as Row);
  }

  async listRuns(opts: { limit?: number } = {}): Promise<DiscoveryRunRecord[]> {
    const { data, error } = await this.db.from("discovery_runs").select("*").order("started_at", { ascending: false }).limit(Math.min(Math.max(opts.limit ?? 20, 1), 200));
    fail(error, "list discovery runs");
    return ((data ?? []) as Row[]).map(toRun);
  }

  async getSettings(): Promise<DiscoverySettings> {
    const { data, error } = await this.db.from("discovery_settings").select("*").eq("id", true).maybeSingle();
    fail(error, "read discovery settings");
    return toSettings(data as Row | null);
  }

  async updateSettings(patch: SettingsPatch, actor: string, now?: string): Promise<DiscoverySettings> {
    const at = now ?? new Date().toISOString();
    const before = await this.getSettings();
    const update: Row = {};
    const events: Array<[string, Record<string, unknown>]> = [];
    if (patch.enabled !== undefined && patch.enabled !== before.enabled) {
      update.enabled = patch.enabled;
      events.push(["discovery.enabled", { before: before.enabled, after: patch.enabled }]);
    }
    if (patch.paused !== undefined) {
      if (patch.paused && !before.pausedAt) {
        update.paused_at = at;
        events.push(["discovery.paused", {}]);
      } else if (!patch.paused && before.pausedAt) {
        update.paused_at = null;
        events.push(["discovery.resumed", { pausedAt: before.pausedAt }]);
      }
    }
    if (patch.qualification !== undefined) {
      const next = parseQualificationRules(patch.qualification);
      update.qualification = next;
      events.push(["discovery.qualification.config", { before: before.qualification, after: next }]);
    }
    // Change + audit rows in ONE transaction (0010).
    const { data, error } = await this.db.rpc("apply_discovery_settings_update", {
      p_actor: actor,
      p_update: update,
      p_events: events.map(([action, detail]) => ({ action, detail })),
      p_now: at,
    });
    fail(error, "update discovery settings");
    const row = (Array.isArray(data) ? data[0] : data) as Row | undefined;
    if (!row) throw new Error("update discovery settings: no result");
    return toSettings(row);
  }

  async updateSource(id: string, patch: SourcePatch, actor: string): Promise<DiscoverySourceRow> {
    validateSourcePatch(id, patch);
    const { data: cur, error: e0 } = await this.db.from("discovery_sources").select("id,label,enabled,config").eq("id", id).maybeSingle();
    fail(e0, "read discovery source");
    if (!cur) throw new UnknownSourceError(id);
    const update: Row = {};
    if (patch.enabled !== undefined && patch.enabled !== cur.enabled) update.enabled = patch.enabled;
    if (patch.config !== undefined) update.config = patch.config;
    let row = cur as Row;
    if (Object.keys(update).length) {
      const events: Array<{ action: string; detail: Record<string, unknown> }> = [];
      if ("enabled" in update) events.push({ action: "discovery.source.enabled", detail: { before: cur.enabled, after: update.enabled } });
      if ("config" in update) events.push({ action: "discovery.source.config", detail: { before: cur.config ?? {}, after: update.config } });
      // Change + audit rows in ONE transaction (0010).
      const { data, error } = await this.db.rpc("apply_discovery_source_update", { p_actor: actor, p_id: id, p_update: update, p_events: events });
      if (error && /^unknown_source/.test(error.message)) throw new UnknownSourceError(id);
      fail(error, "update discovery source");
      row = ((Array.isArray(data) ? data[0] : data) as Row | undefined) ?? row;
    }
    return { id: row.id, label: row.label, enabled: Boolean(row.enabled), config: (row.config ?? {}) as Record<string, unknown> };
  }

  async listAudit(opts: { limit?: number } = {}): Promise<DiscoveryAuditEntry[]> {
    const { data, error } = await this.db.from("audit_log").select("actor,action,detail,created_at").eq("entity_type", "discovery").order("id", { ascending: false }).limit(Math.min(Math.max(opts.limit ?? 50, 1), 200));
    fail(error, "list discovery audit");
    return ((data ?? []) as Row[]).map((r) => ({ at: r.created_at, actor: r.actor, action: r.action, detail: r.detail ?? {} }));
  }
}
