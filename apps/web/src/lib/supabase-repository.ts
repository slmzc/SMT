import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  CHAINS,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  WalletNotFoundError,
  normalizeAddress,
  BUILTIN_ENTITIES,
  mergeLabelEntities,
  type EntityLabelRecord,
  type EntityLabelRepository,
  type LabelHistoryEntry,
  CAVEATS,
  edgeKey,
  finalizeEdge,
  type Chain,
  type EvidenceRecord,
  type KnownEntity,
  type RelationshipEdge,
  type RelationshipQuery,
  type TraceRunRecord,
  type WalletLookup,
  type Trade,
  EVM_SOURCE,
  type DiscoveryEvent,
  type IngestInput,
  type IngestResult,
  type MetricsSnapshot,
  type ScoreRecord,
  type WalletDetail,
  type WalletNote,
  type WalletPage,
  type WalletQuery,
  type WalletRecord,
  type WalletRepository,
  type WalletStats,
  type WalletStatus,
  type StoredDiscoveryEvent,
} from "@smia/shared";
import { fetchLabelHistory, fetchLabels, writeLabelChanges } from "./supabase-entity-labels";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const SORT_COLUMN: Record<NonNullable<WalletQuery["sort"]>, string> = {
  last_seen: "last_seen_at",
  first_seen: "first_seen_at",
  score: "latest_score",
  confidence: "latest_confidence",
  risk: "latest_risk",
  address: "address",
  discoveries: "discovery_count",
};

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

function toScore(r: Row): ScoreRecord {
  return {
    id: r.id,
    scoreVersion: r.score_version,
    score: Number(r.score),
    confidence: Number(r.confidence),
    risk: Number(r.risk),
    components: r.components ?? {},
    explanation: r.explanation ?? "",
    calculatedAt: r.calculated_at,
  };
}

function toRecord(r: Row): WalletRecord {
  const auto = new Set<string>(r.auto_tags ?? []);
  return {
    id: r.id,
    chain: r.chain,
    address: r.address,
    displayLabel: r.display_label,
    status: r.status,
    statusReason: r.status_reason,
    isWatchlisted: r.is_watchlisted,
    isMonitored: r.is_monitored,
    isSynthetic: r.is_synthetic,
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    tags: ((r.tags ?? []) as string[]).map((tag) => ({ tag, origin: auto.has(tag) ? ("auto" as const) : ("user" as const) })),
    discoveryCount: r.discovery_count ?? 0,
    candidateStatus: r.candidate_status ?? null,
    latestScore: r.latest_score_id
      ? toScore({
          id: r.latest_score_id,
          score_version: r.latest_score_version,
          score: r.latest_score,
          confidence: r.latest_confidence,
          risk: r.latest_risk,
          components: r.latest_components,
          explanation: r.latest_explanation,
          calculated_at: r.latest_scored_at,
        })
      : null,
  };
}

/**
 * Supabase/Postgres implementation. Runs server-side with the service-role key only.
 * NOTE: the SQL it relies on (ingest_discovery, wallet_overview) is exercised by
 * packages/shared/tests/sql-migrations.test.ts; this adapter layer itself has not been run
 * against a live Supabase project yet (no credentials in the build environment).
 */
export class SupabaseWalletRepository implements WalletRepository, EntityLabelRepository {
  private db: SupabaseClient;

  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  /**
   * Real readiness check (not a HEAD request: postgrest-js reports a missing table on HEAD as success).
   * Verifies the table, the wallet_overview view and the ingest_discovery function exist, without writing:
   * the function is called with an invalid chain, so Postgres rejects it (23514) and rolls back.
   */
  async ping(): Promise<void> {
    const t = await this.db.from("wallets").select("id").limit(1);
    fail(t.error, "wallets table");
    const v = await this.db.from("wallet_overview").select("id").limit(1);
    fail(v.error, "wallet_overview view");
    const tr = await this.db.from("wallet_trades").select("id").limit(1);
    fail(tr.error, "wallet_trades table (run migration 0003)");
    const rel = await this.db.from("wallet_relationships").select("id").limit(1);
    fail(rel.error, "wallet_relationships table (run migration 0004)");
    const tr2 = await this.db.from("trace_runs").select("id").limit(1);
    fail(tr2.error, "trace_runs table (run migration 0004)");
    const f = await this.db.rpc("ingest_discovery", {
      p_chain: "__healthcheck__",
      p_address: "__healthcheck__",
      p_source: "healthcheck",
      p_reason: "healthcheck",
      p_dedupe_key: "healthcheck",
      p_seen_at: new Date().toISOString(),
    });
    // 23514 = check_violation: the function exists and rejected the bogus chain (nothing was written).
    if (f.error && f.error.code !== "23514") throw new Error(`ingest_discovery function: ${f.error.message}`);
    if (!f.error) throw new Error("ingest_discovery accepted an invalid chain; schema is not as expected");
  }

  async ingestDiscovery(input: IngestInput): Promise<IngestResult> {
    const address = normalizeAddress(input.chain, input.address);
    const { data, error } = await this.db.rpc("ingest_discovery", {
      p_chain: input.chain,
      p_address: address,
      p_source: input.source,
      p_reason: input.reason,
      p_dedupe_key: input.dedupeKey ?? `${input.source}|${input.reason}`,
      p_seen_at: input.seenAt ?? new Date().toISOString(),
      p_metadata: input.metadata ?? {},
      p_synthetic: input.isSynthetic ?? false,
    });
    fail(error, "ingest_discovery");
    const row = (data as Row[])[0]!;
    return {
      walletId: row.out_wallet_id,
      walletCreated: row.out_wallet_created,
      eventAdded: row.out_event_added,
      status: row.out_status,
    };
  }

  async listWallets(query: WalletQuery = {}): Promise<WalletPage> {
    const pageSize = Math.min(Math.max(1, Math.floor(query.pageSize ?? DEFAULT_PAGE_SIZE)), MAX_PAGE_SIZE);
    const status = query.status ?? "active";
    const build = (page: number) => {
      let q = this.db.from("wallet_overview").select("*", { count: "exact" });
      if (status !== "all") q = q.eq("status", status);
      if (query.chain) q = q.eq("chain", query.chain);
      if (query.tag) q = q.contains("tags", [query.tag]);
      if (query.watchlisted !== undefined) q = q.eq("is_watchlisted", query.watchlisted);
      if (query.monitored !== undefined) q = q.eq("is_monitored", query.monitored);
      if (query.minScore !== undefined) q = q.gte("latest_score", query.minScore);
      if (query.candidateStatus === "none") q = q.is("candidate_status", null);
      else if (query.candidateStatus) q = q.eq("candidate_status", query.candidateStatus);
      else if (query.hideRejectedCandidates) q = q.or("candidate_status.is.null,candidate_status.neq.rejected"); // D8
      const text = query.q?.replace(/[^A-Za-z0-9 _:.-]/g, "").trim();
      if (text) q = q.or(`address.ilike.%${text}%,display_label.ilike.%${text}%`);
      q = q
        .order(SORT_COLUMN[query.sort ?? "last_seen"], { ascending: query.dir === "asc", nullsFirst: false })
        .order("id");
      return q.range((page - 1) * pageSize, page * pageSize - 1);
    };
    let page = Math.max(1, Math.floor(query.page ?? 1));
    let res = await build(page);
    fail(res.error, "list wallets");
    const total = res.count ?? 0;
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    if (page > pageCount) {
      page = pageCount;
      res = await build(page);
      fail(res.error, "list wallets");
    }
    return { items: (res.data as Row[]).map(toRecord), total, page, pageSize, pageCount };
  }

  async getWallet(id: string): Promise<WalletDetail | null> {
    const { data, error } = await this.db.from("wallet_overview").select("*").eq("id", id).maybeSingle();
    fail(error, "get wallet");
    if (!data) return null;
    return this.detail(data as Row);
  }

  async findWallet(chain: Chain, address: string): Promise<WalletDetail | null> {
    const { data, error } = await this.db
      .from("wallet_overview")
      .select("*")
      .eq("chain", chain)
      .eq("address", normalizeAddress(chain, address))
      .maybeSingle();
    fail(error, "find wallet");
    return data ? this.detail(data as Row) : null;
  }

  async listDiscoveryEvents(opts: { sources: readonly string[]; limit?: number }): Promise<StoredDiscoveryEvent[]> {
    if (!opts.sources.length) return [];
    const { data, error } = await this.db
      .from("discovery_events")
      .select("id,source,reason,dedupe_key,seen_at,metadata,wallets!inner(id,chain,address,is_synthetic)")
      .in("source", [...opts.sources])
      .order("seen_at", { ascending: false })
      .limit(Math.min(Math.max(opts.limit ?? 5000, 1), 20000));
    fail(error, "list discovery events");
    return ((data ?? []) as unknown as Row[]).map((d): StoredDiscoveryEvent => {
      const w = (Array.isArray(d.wallets) ? d.wallets[0] : d.wallets) as Row;
      return {
        walletId: w.id,
        chain: w.chain,
        address: w.address,
        isSynthetic: Boolean(w.is_synthetic),
        event: { id: d.id, source: d.source, reason: d.reason, dedupeKey: d.dedupe_key, seenAt: d.seen_at, metadata: d.metadata ?? {} },
      };
    });
  }

  private async detail(row: Row): Promise<WalletDetail> {
    const id = row.id as string;
    const [prov, scores, snaps, notes] = await Promise.all([
      this.db.from("discovery_events").select("*").eq("wallet_id", id).order("seen_at", { ascending: false }).limit(200),
      this.db.from("wallet_scores").select("*").eq("wallet_id", id).order("calculated_at", { ascending: false }).limit(100),
      this.db.from("wallet_metrics_snapshots").select("*").eq("wallet_id", id).order("captured_at", { ascending: false }).limit(50),
      this.db.from("user_notes").select("*").eq("wallet_id", id).order("created_at", { ascending: false }).limit(100),
    ]);
    fail(prov.error, "provenance");
    fail(scores.error, "scores");
    fail(snaps.error, "snapshots");
    fail(notes.error, "notes");
    return {
      ...toRecord(row),
      provenance: (prov.data as Row[]).map(
        (d): DiscoveryEvent => ({ id: d.id, source: d.source, reason: d.reason, dedupeKey: d.dedupe_key, seenAt: d.seen_at, metadata: d.metadata ?? {} }),
      ),
      scoreHistory: (scores.data as Row[]).map(toScore),
      metricsSnapshots: (snaps.data as Row[]).map(
        (m): MetricsSnapshot => ({ id: m.id, capturedAt: m.captured_at, source: m.source, metrics: m.metrics ?? {}, coverage: m.coverage ?? {} }),
      ),
      notes: (notes.data as Row[]).map((n): WalletNote => ({ id: n.id, body: n.body, createdAt: n.created_at })),
    };
  }

  private async audit(actor: string, action: string, id: string, detail: Record<string, unknown>) {
    const { error } = await this.db.from("audit_log").insert({ actor, action, entity_type: "wallet", entity_id: id, detail });
    fail(error, "audit");
  }

  async removeWallet(id: string, actor = "user"): Promise<boolean> {
    const { data, error } = await this.db.from("wallets").delete().eq("id", id).select("chain,address");
    fail(error, "remove wallet");
    const row = (data as Row[] | null)?.[0];
    if (!row) return false;
    const a = await this.db.from("audit_log").insert({ actor, action: "wallet.remove", entity_type: "wallet", entity_id: id, detail: { chain: row.chain, address: row.address } });
    fail(a.error, "audit");
    return true;
  }

  async setStatus(id: string, status: WalletStatus, reason?: string, actor = "user") {
    const { data: before, error: e0 } = await this.db.from("wallets").select("status").eq("id", id).maybeSingle();
    fail(e0, "read status");
    if (!before) throw new WalletNotFoundError(id);
    const { error } = await this.db
      .from("wallets")
      .update({ status, status_reason: status === "active" ? null : (reason ?? null), updated_at: new Date().toISOString() })
      .eq("id", id);
    fail(error, "set status");
    await this.audit(actor, "wallet.status", id, { before: (before as Row).status, after: status, reason });
  }

  async setFlags(id: string, flags: { isWatchlisted?: boolean; isMonitored?: boolean }, actor = "user") {
    const patch: Row = { updated_at: new Date().toISOString() };
    if (flags.isWatchlisted !== undefined) patch.is_watchlisted = flags.isWatchlisted;
    if (flags.isMonitored !== undefined) patch.is_monitored = flags.isMonitored;
    const { error } = await this.db.from("wallets").update(patch).eq("id", id);
    fail(error, "set flags");
    await this.audit(actor, "wallet.flags", id, { ...flags });
  }

  async setLabel(id: string, label: string | null) {
    const { error } = await this.db
      .from("wallets")
      .update({ display_label: label?.trim() ? label.trim().slice(0, 80) : null, updated_at: new Date().toISOString() })
      .eq("id", id);
    fail(error, "set label");
  }

  async addTag(id: string, tag: string, origin: "auto" | "user" = "user") {
    const { error } = await this.db.from("wallet_tags").upsert({ wallet_id: id, tag, origin }, { onConflict: "wallet_id,tag", ignoreDuplicates: true });
    fail(error, "add tag");
  }

  async removeTag(id: string, tag: string) {
    const { error } = await this.db.from("wallet_tags").delete().eq("wallet_id", id).eq("tag", tag);
    fail(error, "remove tag");
  }

  async addNote(id: string, body: string): Promise<WalletNote> {
    const { data, error } = await this.db.from("user_notes").insert({ wallet_id: id, body }).select("*").single();
    fail(error, "add note");
    const n = data as Row;
    return { id: n.id, body: n.body, createdAt: n.created_at };
  }

  async recordScore(id: string, s: Omit<ScoreRecord, "id">): Promise<ScoreRecord> {
    const { data, error } = await this.db
      .from("wallet_scores")
      .insert({
        wallet_id: id,
        score_version: s.scoreVersion,
        score: s.score,
        confidence: s.confidence,
        risk: s.risk,
        components: s.components,
        explanation: s.explanation,
        calculated_at: s.calculatedAt,
      })
      .select("*")
      .single();
    fail(error, "record score");
    return toScore(data as Row);
  }

  async recordMetricsSnapshot(id: string, m: Omit<MetricsSnapshot, "id">): Promise<MetricsSnapshot> {
    const { data, error } = await this.db
      .from("wallet_metrics_snapshots")
      .insert({ wallet_id: id, captured_at: m.capturedAt, source: m.source, metrics: m.metrics, coverage: m.coverage })
      .select("*")
      .single();
    fail(error, "record snapshot");
    const r = data as Row;
    return { id: r.id, capturedAt: r.captured_at, source: r.source, metrics: r.metrics, coverage: r.coverage };
  }

  async upsertTrades(id: string, trades: readonly Trade[]): Promise<{ inserted: number }> {
    let inserted = 0;
    for (let i = 0; i < trades.length; i += 500) {
      const rows = trades.slice(i, i + 500).map((t) => ({
        wallet_id: id,
        signature: t.signature,
        block_time: t.blockTime,
        source: t.source,
        side: t.side,
        token_mint: t.tokenMint,
        token_amount: t.tokenAmount,
        quote_mint: t.quoteMint,
        quote_amount: t.quoteAmount,
        quote_kind: t.quoteKind,
        provider: t.source === EVM_SOURCE ? "alchemy" : "helius",
      }));
      const { data, error } = await this.db
        .from("wallet_trades")
        .upsert(rows, { onConflict: "wallet_id,signature,token_mint,side", ignoreDuplicates: true })
        .select("id");
      fail(error, "upsert trades");
      inserted += (data as Row[] | null)?.length ?? 0;
    }
    return { inserted };
  }

  async listTrades(id: string, limit = 5000): Promise<Trade[]> {
    const { data, error } = await this.db
      .from("wallet_trades")
      .select("*")
      .eq("wallet_id", id)
      .order("block_time", { ascending: false })
      .order("signature")
      .limit(limit);
    fail(error, "list trades");
    return (data as Row[]).map(
      (r): Trade => ({
        signature: r.signature,
        blockTime: new Date(r.block_time).toISOString(),
        source: r.source,
        side: r.side,
        tokenMint: r.token_mint,
        tokenAmount: Number(r.token_amount),
        quoteMint: r.quote_mint,
        quoteAmount: Number(r.quote_amount),
        quoteKind: r.quote_kind,
      }),
    );
  }

  // ---- M3 ------------------------------------------------------------------------------------------------------------
  private static edgeFromRow(r: Row, ev: Row[]): RelationshipEdge {
    return {
      chain: r.chain,
      from: r.from_address,
      to: r.to_address,
      type: r.rel_type,
      directed: r.directed,
      firstSeen: new Date(r.first_seen).toISOString(),
      lastSeen: new Date(r.last_seen).toISOString(),
      evidenceCount: r.evidence_count,
      distinctDays: r.distinct_days,
      totalSol: r.total_sol === null ? null : Number(r.total_sol),
      confidence: Number(r.confidence),
      basis: r.basis,
      caveat: CAVEATS[r.rel_type as keyof typeof CAVEATS],
      viaInfrastructure: r.via_infrastructure,
      isSynthetic: r.is_synthetic,
      evidence: ev.map(
        (e): EvidenceRecord => ({ signature: e.signature, blockTime: new Date(e.block_time).toISOString(), asset: e.asset, amount: Number(e.amount), direction: e.direction, note: e.note }),
      ),
    };
  }

  async upsertRelationships(edges: readonly RelationshipEdge[]): Promise<{ edgesSaved: number; evidenceAdded: number }> {
    let evidenceAdded = 0;
    const seen = new Set<string>();
    for (const e of edges) {
      finalizeEdge(e, e.evidence); // throws EdgeWithoutEvidenceError before anything is written
      const { data: existing, error: e0 } = await this.db
        .from("wallet_relationships")
        .select("id, via_infrastructure, is_synthetic")
        .eq("chain", e.chain).eq("from_address", e.from).eq("to_address", e.to).eq("rel_type", e.type)
        .maybeSingle();
      fail(e0, "find relationship");
      const row = {
        chain: e.chain, from_address: e.from, to_address: e.to, rel_type: e.type, directed: e.directed,
        first_seen: e.firstSeen, last_seen: e.lastSeen, evidence_count: e.evidenceCount, distinct_days: e.distinctDays,
        total_sol: e.totalSol, confidence: e.confidence, basis: e.basis,
        via_infrastructure: e.viaInfrastructure || Boolean((existing as Row | null)?.via_infrastructure),
        is_synthetic: e.isSynthetic || Boolean((existing as Row | null)?.is_synthetic),
        updated_at: new Date().toISOString(),
      };
      const up = await this.db.from("wallet_relationships").upsert(row, { onConflict: "chain,from_address,to_address,rel_type" }).select("id").single();
      fail(up.error, "upsert relationship");
      const id = (up.data as Row).id as string;
      const ins = await this.db
        .from("relationship_evidence")
        .upsert(
          e.evidence.map((x) => ({ relationship_id: id, signature: x.signature, block_time: x.blockTime, asset: x.asset, amount: x.amount, direction: x.direction, note: x.note })),
          { onConflict: "relationship_id,signature,asset,direction,note", ignoreDuplicates: true },
        )
        .select("id");
      fail(ins.error, "insert evidence");
      evidenceAdded += (ins.data as Row[] | null)?.length ?? 0;
      // Recompute aggregates + confidence from ALL stored evidence with the shared function (same result as the in-memory repo).
      const all = await this.db.from("relationship_evidence").select("*").eq("relationship_id", id).limit(5000);
      fail(all.error, "read evidence");
      const merged = finalizeEdge(
        { chain: e.chain, from: e.from, to: e.to, type: e.type, isSynthetic: row.is_synthetic },
        (all.data as Row[]).map((x): EvidenceRecord => ({ signature: x.signature, blockTime: new Date(x.block_time).toISOString(), asset: x.asset, amount: Number(x.amount), direction: x.direction, note: x.note })),
        { viaInfrastructure: row.via_infrastructure },
      );
      const upd = await this.db
        .from("wallet_relationships")
        .update({ first_seen: merged.firstSeen, last_seen: merged.lastSeen, evidence_count: merged.evidenceCount, distinct_days: merged.distinctDays, total_sol: merged.totalSol, confidence: merged.confidence })
        .eq("id", id);
      fail(upd.error, "update relationship aggregates");
      seen.add(edgeKey(e));
    }
    return { edgesSaved: seen.size, evidenceAdded };
  }

  async listRelationships(q: RelationshipQuery): Promise<RelationshipEdge[]> {
    const limit = Math.min(Math.max(q.limit ?? 100, 1), 500);
    let b = this.db.from("wallet_relationships").select("*").eq("chain", q.chain);
    if (q.address) b = b.or(`from_address.eq.${q.address},to_address.eq.${q.address}`);
    if (q.type) b = b.eq("rel_type", q.type);
    if (q.minConfidence !== undefined) b = b.gte("confidence", q.minConfidence);
    const rels = await b.order("confidence", { ascending: false }).order("last_seen", { ascending: false }).limit(limit);
    fail(rels.error, "list relationships");
    const rows = rels.data as Row[];
    if (rows.length === 0) return [];
    const evs = await this.db.from("relationship_evidence").select("*").in("relationship_id", rows.map((r) => r.id)).order("block_time").limit(20000);
    fail(evs.error, "list evidence");
    const by = new Map<string, Row[]>();
    for (const e of evs.data as Row[]) (by.get(e.relationship_id) ?? by.set(e.relationship_id, []).get(e.relationship_id)!).push(e);
    return rows.map((r) => SupabaseWalletRepository.edgeFromRow(r, by.get(r.id) ?? []));
  }

  async listKnownEntities(chain: Chain): Promise<KnownEntity[]> {
    const { data, error } = await this.db.from("known_entities").select("*").eq("chain", chain).limit(2000);
    fail(error, "list known entities");
    const m = new Map<string, KnownEntity>();
    for (const e of BUILTIN_ENTITIES) if (e.chain === chain) m.set(e.address, e);
    for (const r of data as Row[]) m.set(r.address, { chain: r.chain, address: r.address, kind: r.kind, label: r.label, source: r.source });
    // M11: confident infrastructure labels for addresses the registry does not know. A missing table (migration 0023 not applied)
    // or any label error must never break discovery, so it falls back to the registry alone.
    let merged = [...m.values()];
    try {
      merged = mergeLabelEntities(merged, await fetchLabels(this.db, { chain }));
    } catch {
      /* labels are optional */
    }
    return merged.sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label));
  }

  listEntityLabels(opts: { chain?: Chain; address?: string; includeRetracted?: boolean; limit?: number } = {}): Promise<EntityLabelRecord[]> {
    return fetchLabels(this.db, opts);
  }

  applyLabelChanges(changes: { records: readonly EntityLabelRecord[]; history: readonly LabelHistoryEntry[] }): Promise<void> {
    return writeLabelChanges(this.db, changes);
  }

  listLabelHistory(opts: { chain?: Chain; address?: string; limit?: number } = {}): Promise<LabelHistoryEntry[]> {
    return fetchLabelHistory(this.db, opts);
  }

  async upsertKnownEntity(entity: KnownEntity, actor = "user"): Promise<void> {
    const address = normalizeAddress(entity.chain, entity.address);
    const { error } = await this.db
      .from("known_entities")
      .upsert({ chain: entity.chain, address, kind: entity.kind, label: entity.label.trim().slice(0, 80), source: entity.source }, { onConflict: "chain,address" });
    fail(error, "upsert known entity");
    const a = await this.db.from("audit_log").insert({ actor, action: "entity.upsert", entity_type: "known_entity", entity_id: `${entity.chain}:${address}`, detail: { kind: entity.kind, label: entity.label } });
    fail(a.error, "audit");
  }

  async removeKnownEntity(chain: Chain, address: string, actor = "user"): Promise<void> {
    const { error } = await this.db.from("known_entities").delete().eq("chain", chain).eq("address", address);
    fail(error, "remove known entity");
    const a = await this.db.from("audit_log").insert({ actor, action: "entity.remove", entity_type: "known_entity", entity_id: `${chain}:${address}`, detail: {} });
    fail(a.error, "audit");
  }

  async recordTraceRun(run: Omit<TraceRunRecord, "id">): Promise<TraceRunRecord> {
    const { data, error } = await this.db
      .from("trace_runs")
      .insert({
        wallet_id: run.walletId, chain: run.chain, root_address: run.rootAddress, started_at: run.startedAt, finished_at: run.finishedAt,
        status: run.status, actor: run.actor, limits: run.limits, stats: run.stats, partial_reasons: run.partialReasons, errors: run.errors,
      })
      .select("id")
      .single();
    fail(error, "record trace run");
    const a = await this.db.from("audit_log").insert({ actor: run.actor, action: "trace.run", entity_type: "wallet", entity_id: run.walletId, detail: { status: run.status, stats: run.stats } });
    fail(a.error, "audit");
    return { ...run, id: (data as Row).id };
  }

  async listTraceRuns(opts: { walletId?: string; limit?: number } = {}): Promise<TraceRunRecord[]> {
    let b = this.db.from("trace_runs").select("*");
    if (opts.walletId) b = b.eq("wallet_id", opts.walletId);
    const { data, error } = await b.order("finished_at", { ascending: false }).limit(Math.min(Math.max(opts.limit ?? 20, 1), 200));
    fail(error, "list trace runs");
    return (data as Row[]).map(
      (r): TraceRunRecord => ({
        id: r.id, walletId: r.wallet_id, chain: r.chain, rootAddress: r.root_address, startedAt: new Date(r.started_at).toISOString(),
        finishedAt: new Date(r.finished_at).toISOString(), status: r.status, actor: r.actor, limits: r.limits ?? {}, stats: r.stats ?? {},
        partialReasons: r.partial_reasons ?? [], errors: r.errors ?? [],
      }),
    );
  }

  async getProviderUsage(provider: string, day: string): Promise<number> {
    const { data, error } = await this.db.from("provider_usage").select("calls").eq("provider", provider).eq("day", day).maybeSingle();
    fail(error, "read provider usage");
    return data ? Number((data as Row).calls) : 0;
  }

  async addProviderUsage(provider: string, day: string, calls: number): Promise<number> {
    const { data, error } = await this.db.rpc("add_provider_usage", { p_provider: provider, p_day: day, p_calls: Math.max(0, Math.floor(calls)) });
    fail(error, "add provider usage");
    return Number(data);
  }

  async reserveProviderUsage(provider: string, day: string, calls: number, cap: number): Promise<{ granted: number; used: number }> {
    const { data, error } = await this.db.rpc("reserve_provider_usage", { p_provider: provider, p_day: day, p_calls: Math.max(0, Math.floor(calls)), p_cap: Math.max(0, Math.floor(cap)) });
    fail(error, "reserve provider usage");
    const row = (Array.isArray(data) ? data[0] : data) as Row | null;
    return { granted: Number(row?.out_granted ?? 0), used: Number(row?.out_used ?? 0) };
  }

  async releaseProviderUsage(provider: string, day: string, calls: number): Promise<number> {
    const { data, error } = await this.db.rpc("release_provider_usage", { p_provider: provider, p_day: day, p_calls: Math.max(0, Math.floor(calls)) });
    fail(error, "release provider usage");
    return Number(data ?? 0);
  }

  async lookupWallets(chain: Chain, addresses: readonly string[]): Promise<Map<string, WalletLookup>> {
    const out = new Map<string, WalletLookup>();
    const list = [...new Set(addresses)];
    for (let i = 0; i < list.length; i += 100) {
      const { data, error } = await this.db.from("wallets").select("id,address,display_label,status,is_synthetic").eq("chain", chain).in("address", list.slice(i, i + 100));
      fail(error, "lookup wallets");
      for (const r of data as Row[]) out.set(r.address, { id: r.id, displayLabel: r.display_label, status: r.status, isSynthetic: r.is_synthetic });
    }
    return out;
  }

  async stats(): Promise<WalletStats> {
    const head = () => this.db.from("wallet_overview").select("id", { count: "exact", head: true });
    const n = async (q: PromiseLike<{ count: number | null; error: { message: string } | null }>) => {
      const { count: c, error } = await q;
      fail(error, "stats");
      return c ?? 0;
    };
    const [total, active, archived, excluded, watchlisted, monitored, scored, ...chains] = await Promise.all([
      n(head()),
      n(head().eq("status", "active")),
      n(head().eq("status", "archived")),
      n(head().eq("status", "excluded")),
      n(head().eq("is_watchlisted", true)),
      n(head().eq("is_monitored", true)),
      n(head().not("latest_score_id", "is", null)),
      ...CHAINS.map((c) => n(head().eq("chain", c))),
    ]);
    const { data, error } = await this.db.from("wallets").select("last_seen_at").order("last_seen_at", { ascending: false }).limit(1);
    fail(error, "stats last seen");
    // Score tier breakdown from latest scores
    const { data: scores, error: scErr } = await this.db
      .from("wallet_overview")
      .select("latest_score")
      .not("latest_score", "is", null);
    fail(scErr, "score tiers");
    const scoreTiers = { elite: 0, strong: 0, medium: 0, weak: 0, low: 0 };
    for (const row of (scores ?? []) as { latest_score: number }[]) {
      const s = Math.round(row.latest_score);
      if (s >= 90) scoreTiers.elite++;
      else if (s >= 70) scoreTiers.strong++;
      else if (s >= 50) scoreTiers.medium++;
      else if (s >= 30) scoreTiers.weak++;
      else scoreTiers.low++;
    }
    return {
      total,
      active,
      archived,
      excluded,
      watchlisted,
      monitored,
      scored,
      scoreTiers,
      byChain: Object.fromEntries(CHAINS.map((c, i) => [c, chains[i]!])) as Record<Chain, number>,
      lastDiscoveryAt: (data as Row[])[0]?.last_seen_at ?? null,
    };
  }
}
