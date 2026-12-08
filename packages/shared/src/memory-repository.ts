import { normalizeAddress } from "./address";
import type { Trade } from "./analytics";
import { mergeLabelEntities, type EntityLabelRecord, type EntityLabelRepository, type LabelHistoryEntry, labelKey } from "./entity-labels";
import { BUILTIN_ENTITIES } from "./known-entities";
import { edgeKey, finalizeEdge, type KnownEntity, type RelationshipEdge, type RelationshipQuery, type TraceRunRecord, type WalletLookup } from "./relationships";
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  WalletNotFoundError,
  type WalletRepository,
} from "./repository";
import type {
  Chain,
  DiscoveryEvent,
  IngestInput,
  IngestResult,
  MetricsSnapshot,
  ScoreRecord,
  WalletDetail,
  WalletNote,
  WalletPage,
  WalletQuery,
  WalletRecord,
  WalletStats,
  WalletStatus,
  StoredDiscoveryEvent,
} from "./types";
import { CHAINS } from "./types";
import type { CandidateStatus } from "./discovery-types";

interface Row {
  id: string;
  chain: Chain;
  address: string;
  displayLabel: string | null;
  status: WalletStatus;
  statusReason: string | null;
  isWatchlisted: boolean;
  isMonitored: boolean;
  isSynthetic: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  createdAt: string;
  updatedAt: string;
  tags: Map<string, "auto" | "user">;
  provenance: DiscoveryEvent[];
  scores: ScoreRecord[];
  snapshots: MetricsSnapshot[];
  notes: WalletNote[];
  trades: Map<string, Trade>;
}

export interface AuditEntry {
  at: string;
  actor: string;
  action: string;
  walletId: string;
  detail: Record<string, unknown>;
}

let counter = 0;
const uid = (p: string) => `${p}_${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** In-memory implementation: used for demo mode and unit tests. Mirrors the SQL semantics. */
export class MemoryWalletRepository implements WalletRepository, EntityLabelRepository {
  private rows = new Map<string, Row>();
  private index = new Map<string, string>(); // `${chain}:${address}` -> id
  readonly audit: AuditEntry[] = [];
  private edges = new Map<string, RelationshipEdge>();
  private entities = new Map<string, KnownEntity>();
  private labels = new Map<string, EntityLabelRecord>();
  private labelHistory: LabelHistoryEntry[] = [];
  private traceRuns: TraceRunRecord[] = [];
  private usage = new Map<string, number>();

  constructor(private now: () => Date = () => new Date()) {}

  private iso() {
    return this.now().toISOString();
  }

  async removeWallet(id: string, actor = "user"): Promise<boolean> {
    const row = this.rows.get(id);
    if (!row) return false;
    this.rows.delete(id);
    this.index.delete(`${row.chain}:${row.address}`);
    this.audit.push({ at: this.iso(), actor, action: "wallet.remove", walletId: id, detail: { chain: row.chain, address: row.address } });
    return true;
  }

  async listDiscoveryEvents(opts: { sources: readonly string[]; limit?: number }): Promise<StoredDiscoveryEvent[]> {
    const out: StoredDiscoveryEvent[] = [];
    for (const r of this.rows.values()) {
      for (const e of r.provenance) {
        if (opts.sources.includes(e.source)) out.push({ walletId: r.id, chain: r.chain, address: r.address, isSynthetic: r.isSynthetic, event: { ...e } });
      }
    }
    out.sort((a, b) => b.event.seenAt.localeCompare(a.event.seenAt) || a.event.id.localeCompare(b.event.id));
    return out.slice(0, Math.min(Math.max(opts.limit ?? 5000, 1), 20000));
  }

  async ingestDiscovery(input: IngestInput): Promise<IngestResult> {
    const address = normalizeAddress(input.chain, input.address);
    const key = `${input.chain}:${address}`;
    const seenAt = input.seenAt ?? this.iso();
    const dedupeKey = input.dedupeKey ?? `${input.source}|${input.reason}`;
    let row = this.rows.get(this.index.get(key) ?? "");
    let walletCreated = false;
    if (!row) {
      walletCreated = true;
      const t = this.iso();
      row = {
        id: uid("w"),
        chain: input.chain,
        address,
        displayLabel: null,
        status: "active",
        statusReason: null,
        isWatchlisted: false,
        isMonitored: false,
        isSynthetic: input.isSynthetic ?? false,
        firstSeenAt: seenAt,
        lastSeenAt: seenAt,
        createdAt: t,
        updatedAt: t,
        tags: new Map(),
        provenance: [],
        scores: [],
        snapshots: [],
        notes: [],
        trades: new Map(),
      };
      this.rows.set(row.id, row);
      this.index.set(key, row.id);
    } else {
      if (seenAt < row.firstSeenAt) row.firstSeenAt = seenAt;
      if (seenAt > row.lastSeenAt) row.lastSeenAt = seenAt;
      row.updatedAt = this.iso();
    }
    const exists = row.provenance.some((p) => p.source === input.source && p.dedupeKey === dedupeKey);
    if (!exists) {
      row.provenance.push({
        id: uid("d"),
        source: input.source,
        reason: input.reason,
        dedupeKey,
        seenAt,
        metadata: input.metadata ?? {},
      });
    }
    // NOTE: status is deliberately untouched — archived/excluded wallets never auto-reactivate.
    return { walletId: row.id, walletCreated, eventAdded: !exists, status: row.status };
  }

  private candidateStatusOf: (walletId: string) => CandidateStatus | null = () => null;

  /** M4.9f: the memory discovery repository registers itself here so wallet lists can filter by candidate status. */
  setCandidateStatusLookup(fn: (walletId: string) => CandidateStatus | null): void {
    this.candidateStatusOf = fn;
  }

  private toRecord(r: Row): WalletRecord {
    const latest = [...r.scores].sort((a, b) => b.calculatedAt.localeCompare(a.calculatedAt))[0] ?? null;
    return {
      id: r.id,
      chain: r.chain,
      address: r.address,
      displayLabel: r.displayLabel,
      status: r.status,
      statusReason: r.statusReason,
      isWatchlisted: r.isWatchlisted,
      isMonitored: r.isMonitored,
      isSynthetic: r.isSynthetic,
      firstSeenAt: r.firstSeenAt,
      lastSeenAt: r.lastSeenAt,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      tags: [...r.tags.entries()].map(([tag, origin]) => ({ tag, origin })).sort((a, b) => a.tag.localeCompare(b.tag)),
      discoveryCount: r.provenance.length,
      latestScore: latest,
      candidateStatus: this.candidateStatusOf(r.id),
    };
  }

  private toDetail(r: Row): WalletDetail {
    return {
      ...this.toRecord(r),
      provenance: [...r.provenance].sort((a, b) => b.seenAt.localeCompare(a.seenAt)),
      scoreHistory: [...r.scores].sort((a, b) => b.calculatedAt.localeCompare(a.calculatedAt)),
      metricsSnapshots: [...r.snapshots].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt)),
      notes: [...r.notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    };
  }

  async listWallets(query: WalletQuery = {}): Promise<WalletPage> {
    const pageSize = Math.min(Math.max(1, Math.floor(query.pageSize ?? DEFAULT_PAGE_SIZE)), MAX_PAGE_SIZE);
    const status = query.status ?? "active";
    const q = query.q?.trim().toLowerCase();
    let items = [...this.rows.values()]
      .filter((r) => status === "all" || r.status === status)
      .filter((r) => !query.chain || r.chain === query.chain)
      .filter((r) => !query.tag || r.tags.has(query.tag))
      .filter((r) => query.watchlisted === undefined || r.isWatchlisted === query.watchlisted)
      .filter((r) => query.monitored === undefined || r.isMonitored === query.monitored)
      .map((r) => this.toRecord(r))
      .filter((w) => {
        if (query.candidateStatus === "none") return !w.candidateStatus;
        if (query.candidateStatus) return w.candidateStatus === query.candidateStatus;
        return !query.hideRejectedCandidates || w.candidateStatus !== "rejected"; // D8
      })
      .filter((w) => query.minScore === undefined || (w.latestScore?.score ?? -1) >= query.minScore)
      .filter((w) => {
        if (!q) return true;
        return (
          w.address.toLowerCase().includes(q) ||
          (w.displayLabel?.toLowerCase().includes(q) ?? false) ||
          w.tags.some((t) => t.tag.includes(q))
        );
      });

    const dir = query.dir === "asc" ? 1 : -1;
    const sort = query.sort ?? "last_seen";
    const val = (w: WalletRecord): number | string => {
      switch (sort) {
        case "first_seen":
          return w.firstSeenAt;
        case "score":
          return w.latestScore?.score ?? -1;
        case "confidence":
          return w.latestScore?.confidence ?? -1;
        case "risk":
          return w.latestScore?.risk ?? -1;
        case "address":
          return w.address;
        case "discoveries":
          return w.discoveryCount;
        default:
          return w.lastSeenAt;
      }
    };
    items.sort((a, b) => {
      const x = val(a);
      const y = val(b);
      const c = x < y ? -1 : x > y ? 1 : 0;
      return c !== 0 ? c * dir : a.id.localeCompare(b.id); // stable tiebreak
    });

    const total = items.length;
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(Math.max(1, Math.floor(query.page ?? 1)), pageCount);
    items = items.slice((page - 1) * pageSize, page * pageSize);
    return { items, total, page, pageSize, pageCount };
  }

  private must(id: string): Row {
    const r = this.rows.get(id);
    if (!r) throw new WalletNotFoundError(id);
    return r;
  }

  async getWallet(id: string) {
    const r = this.rows.get(id);
    return r ? this.toDetail(r) : null;
  }

  async findWallet(chain: Chain, address: string) {
    const id = this.index.get(`${chain}:${normalizeAddress(chain, address)}`);
    return id ? this.getWallet(id) : null;
  }

  async setStatus(id: string, status: WalletStatus, reason?: string, actor = "user") {
    const r = this.must(id);
    const before = r.status;
    r.status = status;
    r.statusReason = status === "active" ? null : (reason ?? null);
    r.updatedAt = this.iso();
    this.audit.push({ at: r.updatedAt, actor, action: "wallet.status", walletId: id, detail: { before, after: status, reason } });
  }

  async setFlags(id: string, flags: { isWatchlisted?: boolean; isMonitored?: boolean }, actor = "user") {
    const r = this.must(id);
    if (flags.isWatchlisted !== undefined) r.isWatchlisted = flags.isWatchlisted;
    if (flags.isMonitored !== undefined) r.isMonitored = flags.isMonitored;
    r.updatedAt = this.iso();
    this.audit.push({ at: r.updatedAt, actor, action: "wallet.flags", walletId: id, detail: { ...flags } });
  }

  async setLabel(id: string, label: string | null) {
    const r = this.must(id);
    r.displayLabel = label?.trim() ? label.trim().slice(0, 80) : null;
    r.updatedAt = this.iso();
  }

  async addTag(id: string, tag: string, origin: "auto" | "user" = "user") {
    const r = this.must(id);
    if (!r.tags.has(tag)) r.tags.set(tag, origin);
  }

  async removeTag(id: string, tag: string) {
    this.must(id).tags.delete(tag);
  }

  /** Auto-tags (origin "auto") are set by engines; exposed for seeding/tests. */
  addAutoTag(id: string, tag: string) {
    this.must(id).tags.set(tag, "auto");
  }

  async addNote(id: string, body: string) {
    const r = this.must(id);
    const note = { id: uid("n"), body, createdAt: this.iso() };
    r.notes.push(note);
    return note;
  }

  async recordScore(id: string, score: Omit<ScoreRecord, "id">) {
    const r = this.must(id);
    const rec = { ...score, id: uid("s") };
    r.scores.push(rec);
    return rec;
  }

  async recordMetricsSnapshot(id: string, snap: Omit<MetricsSnapshot, "id">) {
    const r = this.must(id);
    const rec = { ...snap, id: uid("m") };
    r.snapshots.push(rec);
    return rec;
  }

  async upsertTrades(id: string, trades: readonly Trade[]) {
    const r = this.must(id);
    let inserted = 0;
    for (const t of trades) {
      const key = `${t.signature}|${t.tokenMint}|${t.side}`;
      if (!r.trades.has(key)) {
        r.trades.set(key, { ...t });
        inserted++;
      }
    }
    return { inserted };
  }

  async listTrades(id: string, limit = 5000) {
    return [...this.must(id).trades.values()]
      .sort((a, b) => b.blockTime.localeCompare(a.blockTime) || a.signature.localeCompare(b.signature))
      .slice(0, limit);
  }

  // ---- M3 ------------------------------------------------------------------------------------------------------------
  async upsertRelationships(edges: readonly RelationshipEdge[]) {
    let evidenceAdded = 0;
    const seen = new Set<string>();
    for (const e of edges) {
      if (e.evidence.length === 0) finalizeEdge(e, []); // throws EdgeWithoutEvidenceError
      const key = edgeKey(e);
      const prev = this.edges.get(key);
      const before = prev?.evidence.length ?? 0;
      const merged = finalizeEdge({ ...e, isSynthetic: e.isSynthetic || (prev?.isSynthetic ?? false) }, [...(prev?.evidence ?? []), ...e.evidence], {
        viaInfrastructure: e.viaInfrastructure || (prev?.viaInfrastructure ?? false),
      });
      evidenceAdded += merged.evidence.length - before;
      this.edges.set(key, merged);
      seen.add(key);
    }
    return { edgesSaved: seen.size, evidenceAdded };
  }

  async listRelationships(q: RelationshipQuery) {
    const limit = Math.min(Math.max(q.limit ?? 100, 1), 500);
    return [...this.edges.values()]
      .filter((e) => e.chain === q.chain)
      .filter((e) => !q.address || e.from === q.address || e.to === q.address)
      .filter((e) => !q.type || e.type === q.type)
      .filter((e) => q.minConfidence === undefined || e.confidence >= q.minConfidence)
      .sort((a, b) => b.confidence - a.confidence || b.lastSeen.localeCompare(a.lastSeen))
      .slice(0, limit)
      .map((e) => structuredClone(e));
  }

  async listKnownEntities(chain: Chain) {
    const m = new Map<string, KnownEntity>();
    for (const e of BUILTIN_ENTITIES) if (e.chain === chain) m.set(e.address, e);
    for (const e of this.entities.values()) if (e.chain === chain) m.set(e.address, e);
    // M11: confident infrastructure labels for addresses the registry does not know (builtin/registry entries always win).
    const withLabels = mergeLabelEntities([...m.values()], [...this.labels.values()].filter((l) => l.chain === chain));
    return withLabels.sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label));
  }

  async listEntityLabels(opts: { chain?: Chain; address?: string; includeRetracted?: boolean; limit?: number } = {}): Promise<EntityLabelRecord[]> {
    return [...this.labels.values()]
      .filter((l) => (!opts.chain || l.chain === opts.chain) && (!opts.address || l.address === opts.address) && (opts.includeRetracted || l.status === "active"))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || labelKey(a).localeCompare(labelKey(b)))
      .slice(0, Math.min(Math.max(opts.limit ?? 5000, 1), 20000))
      .map((l) => structuredClone(l));
  }

  async applyLabelChanges(changes: { records: readonly EntityLabelRecord[]; history: readonly LabelHistoryEntry[] }): Promise<void> {
    // History first, then state (same order as the SQL adapter).
    for (const h of changes.history) this.labelHistory.push(structuredClone(h));
    for (const r of changes.records) this.labels.set(labelKey(r), structuredClone(r));
    if (changes.history.length > 0) {
      const actor = changes.history[0]!.actor;
      this.audit.push({ at: this.iso(), actor, action: "entity_label.change", walletId: "", detail: { changes: changes.history.length } });
    }
  }

  async listLabelHistory(opts: { chain?: Chain; address?: string; limit?: number } = {}): Promise<LabelHistoryEntry[]> {
    return this.labelHistory
      .filter((h) => (!opts.chain || h.chain === opts.chain) && (!opts.address || h.address === opts.address))
      .slice()
      .reverse()
      .slice(0, Math.min(Math.max(opts.limit ?? 100, 1), 1000))
      .map((h) => structuredClone(h));
  }

  async upsertKnownEntity(entity: KnownEntity, actor = "user") {
    const address = normalizeAddress(entity.chain, entity.address);
    this.entities.set(`${entity.chain}|${address}`, { ...entity, address, label: entity.label.trim().slice(0, 80) });
    this.audit.push({ at: this.iso(), actor, action: "entity.upsert", walletId: "", detail: { chain: entity.chain, address, kind: entity.kind, label: entity.label } });
  }

  async removeKnownEntity(chain: Chain, address: string, actor = "user") {
    if (this.entities.delete(`${chain}|${address}`)) this.audit.push({ at: this.iso(), actor, action: "entity.remove", walletId: "", detail: { chain, address } });
  }

  async recordTraceRun(run: Omit<TraceRunRecord, "id">) {
    const rec = { ...run, id: uid("t") };
    this.traceRuns.unshift(rec);
    this.audit.push({ at: this.iso(), actor: run.actor, action: "trace.run", walletId: run.walletId, detail: { status: run.status, stats: run.stats } });
    return rec;
  }

  async listTraceRuns(opts: { walletId?: string; limit?: number } = {}) {
    return this.traceRuns.filter((r) => !opts.walletId || r.walletId === opts.walletId).slice(0, Math.min(Math.max(opts.limit ?? 20, 1), 200));
  }

  async getProviderUsage(provider: string, day: string) {
    return this.usage.get(`${provider}|${day}`) ?? 0;
  }

  async addProviderUsage(provider: string, day: string, calls: number) {
    const k = `${provider}|${day}`;
    const v = (this.usage.get(k) ?? 0) + Math.max(0, Math.floor(calls));
    this.usage.set(k, v);
    return v;
  }

  async reserveProviderUsage(provider: string, day: string, calls: number, cap: number) {
    const k = `${provider}|${day}`;
    const cur = this.usage.get(k) ?? 0;
    const granted = Math.max(0, Math.min(Math.max(0, Math.floor(calls)), cap - cur));
    this.usage.set(k, cur + granted);
    return { granted, used: cur + granted };
  }

  async releaseProviderUsage(provider: string, day: string, calls: number) {
    const k = `${provider}|${day}`;
    const v = Math.max(0, (this.usage.get(k) ?? 0) - Math.max(0, Math.floor(calls)));
    this.usage.set(k, v);
    return v;
  }

  async lookupWallets(chain: Chain, addresses: readonly string[]) {
    const out = new Map<string, WalletLookup>();
    for (const a of new Set(addresses)) {
      const id = this.index.get(`${chain}:${a}`);
      const r = id ? this.rows.get(id) : undefined;
      if (r) out.set(a, { id: r.id, displayLabel: r.displayLabel, status: r.status, isSynthetic: r.isSynthetic });
    }
    return out;
  }

  async stats(): Promise<WalletStats> {
    const rows = [...this.rows.values()];
    const byChain = Object.fromEntries(CHAINS.map((c) => [c, 0])) as Record<Chain, number>;
    let last: string | null = null;
    for (const r of rows) {
      byChain[r.chain]++;
      if (!last || r.lastSeenAt > last) last = r.lastSeenAt;
    }
    const scoreTiers = { elite: 0, strong: 0, medium: 0, weak: 0, low: 0 };
    for (const r of rows) {
      if (r.scores.length === 0) continue;
      const latest = r.scores.reduce((a, b) => (a.calculatedAt > b.calculatedAt ? a : b));
      const s = Math.round(latest.score);
      if (s >= 90) scoreTiers.elite++;
      else if (s >= 70) scoreTiers.strong++;
      else if (s >= 50) scoreTiers.medium++;
      else if (s >= 30) scoreTiers.weak++;
      else scoreTiers.low++;
    }
    return {
      total: rows.length,
      active: rows.filter((r) => r.status === "active").length,
      archived: rows.filter((r) => r.status === "archived").length,
      excluded: rows.filter((r) => r.status === "excluded").length,
      watchlisted: rows.filter((r) => r.isWatchlisted).length,
      monitored: rows.filter((r) => r.isMonitored).length,
      byChain,
      scored: rows.filter((r) => r.scores.length > 0).length,
      scoreTiers,
      lastDiscoveryAt: last,
    };
  }
}
