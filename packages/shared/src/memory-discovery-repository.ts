import { CandidateNotFoundError, validateTransition } from "./candidate-state";
import {
  CANDIDATE_DEFAULT_PAGE_SIZE,
  CANDIDATE_MAX_PAGE_SIZE,
  CandidateWalletNotFoundError,
  MAX_RAW_ADDRESS_LENGTH,
  REJECTION_DEDUPE_MS,
  TargetNotFoundError,
  validateDiscoveryTargetMint,
  type DiscoveryRepository,
  type DiscoverySourceRow,
} from "./discovery-repository";
import {
  CANDIDATE_STATUSES,
  type CandidatePage,
  type CandidateQuery,
  type CandidateRecord,
  type CandidateStatus,
  type CandidateStatusChange,
  type DiscoveryRejection,
  type DiscoveryTarget,
  type NewCandidateInput,
  type PreWalletRejectionCode,
  type TransitionOptions,
  type UpsertDiscoveryTargetInput,
} from "./discovery-types";
import {
  DEFAULT_DISCOVERY_SETTINGS,
  RUN_STALE_LOCK_SECONDS,
  validateSourcePatch,
  UnknownSourceError,
  type DiscoveryAuditEntry,
  type DiscoveryRunRecord,
  type DiscoverySettings,
  type FinishRunPatch,
  type RunTrigger,
  type SettingsPatch,
  type SourcePatch,
} from "./discovery-runs";
import { normalizeAddress } from "./address";
import { eventMints } from "./candidate-query";
import { parseQualificationRules } from "./investigation";
import type { Chain } from "./types";
import type { WalletRepository } from "./repository";

let counter = 0;
const uid = (p: string) => `${p}_${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/**
 * In-memory implementation (demo mode + tests). Mirrors the SQL semantics of migration 0005:
 * one candidate per wallet, atomic transition + history, creation row with from = null.
 * Pass `wallets` to reproduce the foreign key (candidate requires an existing wallet).
 */
export class MemoryDiscoveryRepository implements DiscoveryRepository {
  private candidates = new Map<string, CandidateRecord>();
  private byWallet = new Map<string, string>();
  private history: CandidateStatusChange[] = [];
  private rejections: DiscoveryRejection[] = [];
  private sources = new Map<string, DiscoverySourceRow>();
  private targets = new Map<string, DiscoveryTarget>();
  private targetByKey = new Map<string, string>();
  private seq = 0;
  private runs: DiscoveryRunRecord[] = []; // oldest first
  private settings: DiscoverySettings = { ...DEFAULT_DISCOVERY_SETTINGS };
  private auditLog: DiscoveryAuditEntry[] = []; // oldest first

  constructor(
    private opts: { now?: () => Date; wallets?: Pick<WalletRepository, "getWallet"> } = {},
  ) {
    // M4.9f: lets a MemoryWalletRepository answer candidate_status like the SQL wallet_overview view does.
    const w = opts.wallets as { setCandidateStatusLookup?: (fn: (id: string) => CandidateStatus | null) => void } | undefined;
    w?.setCandidateStatusLookup?.((walletId) => {
      const cid = this.byWallet.get(walletId);
      return cid ? this.candidates.get(cid)?.status ?? null : null;
    });
  }

  private iso(at?: string) {
    return at ?? (this.opts.now ?? (() => new Date()))().toISOString();
  }

  async createCandidate(input: NewCandidateInput) {
    const existingId = this.byWallet.get(input.walletId);
    if (existingId) return { candidate: { ...this.candidates.get(existingId)! }, created: false };
    if (this.opts.wallets && !(await this.opts.wallets.getWallet(input.walletId))) {
      throw new CandidateWalletNotFoundError(input.walletId);
    }
    const t = this.iso(input.at);
    const priority = input.priority ?? 0;
    if (priority < 0 || priority > 100) throw new Error("priority must be between 0 and 100");
    const rec: CandidateRecord = {
      id: uid("c"),
      walletId: input.walletId,
      status: "new",
      reasonCode: input.reasonCode,
      reason: input.reason,
      priority,
      priorityVersion: input.priorityVersion ?? null,
      priorityComponents: { ...(input.priorityComponents ?? {}) },
      attempts: 0,
      nextAttemptAt: null,
      leaseUntil: null,
      lastError: null,
      qualificationVersion: null,
      createdAt: t,
      updatedAt: t,
      statusChangedAt: t,
    };
    this.candidates.set(rec.id, rec);
    this.byWallet.set(rec.walletId, rec.id);
    this.history.push({ id: ++this.seq, candidateId: rec.id, from: null, to: "new", reasonCode: input.reasonCode, reason: input.reason, actor: input.actor, at: t });
    return { candidate: { ...rec }, created: true };
  }

  async getCandidate(id: string) {
    const c = this.candidates.get(id);
    return c ? { ...c } : null;
  }

  async getCandidateByWallet(walletId: string) {
    const id = this.byWallet.get(walletId);
    return id ? this.getCandidate(id) : null;
  }

  async listCandidates(query: CandidateQuery = {}): Promise<CandidatePage> {
    const pageSize = Math.min(Math.max(1, Math.floor(query.pageSize ?? CANDIDATE_DEFAULT_PAGE_SIZE)), CANDIDATE_MAX_PAGE_SIZE);
    const page = Math.max(1, Math.floor(query.page ?? 1));
    let items = [...this.candidates.values()].filter((c) => !query.status || c.status === query.status);
    if (query.source || query.token) {
      if (!this.opts.wallets) throw new Error("MemoryDiscoveryRepository: source/token filters need a wallet repository (provenance lives there).");
      const keep: CandidateRecord[] = [];
      for (const c of items) {
        const events = (await this.opts.wallets.getWallet(c.walletId))?.provenance ?? [];
        // Both filters must hold on the SAME event (mirrors the SQL join in the Supabase implementation).
        if (events.some((e) => (!query.source || e.source === query.source) && (!query.token || eventMints(e.metadata).includes(query.token)))) keep.push(c);
      }
      items = keep;
    }
    if (query.sort === "updated") items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
    else if (query.sort === "discovered") items.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
    else items.sort((a, b) => b.priority - a.priority || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    const total = items.length;
    items = items.slice((page - 1) * pageSize, page * pageSize);
    return { items: items.map((c) => ({ ...c })), total, page, pageSize };
  }

  async countByStatus() {
    const out = Object.fromEntries(CANDIDATE_STATUSES.map((s) => [s, 0])) as Record<CandidateStatus, number>;
    for (const c of this.candidates.values()) out[c.status]++;
    return out;
  }

  async transitionCandidate(id: string, to: CandidateStatus, opts: TransitionOptions) {
    const c = this.candidates.get(id);
    if (!c) throw new CandidateNotFoundError(id);
    const err = validateTransition(c.status, to, { actor: opts.actor, reasonCode: opts.reasonCode, expectedFrom: opts.expectedFrom });
    if (err) throw err;
    const t = this.iso(opts.at);
    const from = c.status;
    c.status = to;
    c.reasonCode = opts.reasonCode ?? null;
    c.reason = opts.reason ?? null;
    c.leaseUntil = null;
    c.updatedAt = t;
    c.statusChangedAt = t;
    this.history.push({ id: ++this.seq, candidateId: id, from, to, reasonCode: opts.reasonCode ?? null, reason: opts.reason ?? null, actor: opts.actor, at: t });
    return { ...c };
  }

  async listStatusHistory(candidateId: string) {
    return this.history.filter((h) => h.candidateId === candidateId).map((h) => ({ ...h }));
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
    const rawAddress = entry.rawAddress.slice(0, MAX_RAW_ADDRESS_LENGTH);
    const at = Date.parse(this.iso(entry.seenAt));
    const dup = this.rejections.find(
      (r) => r.chain === entry.chain && r.rawAddress === rawAddress && r.source === entry.source && r.reasonCode === entry.reasonCode && at - Date.parse(r.seenAt) < REJECTION_DEDUPE_MS && at >= Date.parse(r.seenAt),
    );
    if (dup) return { ...dup };
    const rec: DiscoveryRejection = {
      id: ++this.seq,
      chain: entry.chain,
      rawAddress,
      source: entry.source,
      reasonCode: entry.reasonCode,
      reason: entry.reason ?? "",
      runId: entry.runId ?? null,
      seenAt: this.iso(entry.seenAt),
    };
    this.rejections.push(rec);
    return { ...rec };
  }

  async listRejections(opts: { reasonCode?: PreWalletRejectionCode; limit?: number } = {}) {
    const limit = Math.min(Math.max(1, opts.limit ?? 50), 500);
    return this.rejections
      .filter((r) => !opts.reasonCode || r.reasonCode === opts.reasonCode)
      .sort((a, b) => b.seenAt.localeCompare(a.seenAt) || b.id - a.id)
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }

  async ensureSources(defs: readonly { id: string; label: string }[]) {
    for (const d of defs) if (!this.sources.has(d.id)) this.sources.set(d.id, { id: d.id, label: d.label, enabled: true, config: {} });
  }

  async listSources() {
    return [...this.sources.values()].sort((a, b) => a.id.localeCompare(b.id)).map((r) => ({ ...r, config: { ...r.config } }));
  }

  async upsertTarget(input: UpsertDiscoveryTargetInput, actor?: string): Promise<DiscoveryTarget> {
    const mint = validateDiscoveryTargetMint(input.chain, input.mint);
    const key = `${input.chain}|${mint}`;
    const existingId = this.targetByKey.get(key);
    const cleanLabel = input.label === undefined ? undefined : input.label?.trim() ? input.label.trim().slice(0, 80) : null;
    if (existingId) {
      const existing = this.targets.get(existingId)!;
      if (cleanLabel !== undefined) existing.label = cleanLabel;
      if (input.enabled !== undefined && input.enabled !== existing.enabled) {
        existing.enabled = input.enabled;
        if (actor) this.audit(actor, "discovery.target.enabled", { mint: existing.mint, enabled: input.enabled }, this.iso());
      }
      return { ...existing };
    }
    const rec: DiscoveryTarget = {
      id: uid("t"),
      chain: input.chain,
      mint,
      label: cleanLabel ?? null,
      enabled: input.enabled ?? true,
      lastScannedAt: null,
      holdersScannedAt: null,
      createdAt: this.iso(),
    };
    this.targets.set(rec.id, rec);
    this.targetByKey.set(key, rec.id);
    if (actor) this.audit(actor, "discovery.target.added", { mint: rec.mint, label: rec.label }, this.iso());
    return { ...rec };
  }

  async getTarget(id: string): Promise<DiscoveryTarget | null> {
    const t = this.targets.get(id);
    return t ? { ...t } : null;
  }

  async findTarget(chain: Chain, mint: string): Promise<DiscoveryTarget | null> {
    let normalized: string;
    try {
      normalized = normalizeAddress(chain, mint);
    } catch {
      return null;
    }
    const id = this.targetByKey.get(`${chain}|${normalized}`);
    return id ? this.getTarget(id) : null;
  }

  async listTargets(opts: { chain?: Chain; enabledOnly?: boolean } = {}): Promise<DiscoveryTarget[]> {
    return [...this.targets.values()]
      .filter((t) => (!opts.chain || t.chain === opts.chain) && (!opts.enabledOnly || t.enabled))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.mint.localeCompare(b.mint))
      .map((t) => ({ ...t }));
  }

  async setTargetEnabled(id: string, enabled: boolean, actor?: string): Promise<DiscoveryTarget> {
    const t = this.targets.get(id);
    if (!t) throw new TargetNotFoundError(id);
    if (actor && t.enabled !== enabled) this.audit(actor, "discovery.target.enabled", { mint: t.mint, enabled }, this.iso());
    t.enabled = enabled;
    return { ...t };
  }

  async markTargetScanned(id: string, scannedAt?: string): Promise<DiscoveryTarget> {
    const t = this.targets.get(id);
    if (!t) throw new TargetNotFoundError(id);
    t.lastScannedAt = this.iso(scannedAt);
    return { ...t };
  }

  async markTargetHoldersScanned(id: string, scannedAt?: string): Promise<DiscoveryTarget> {
    const t = this.targets.get(id);
    if (!t) throw new TargetNotFoundError(id);
    t.holdersScannedAt = this.iso(scannedAt);
    return { ...t };
  }

  async deleteTarget(id: string, actor?: string): Promise<void> {
    const t = this.targets.get(id);
    if (!t) return;
    if (actor) this.audit(actor, "discovery.target.deleted", { mint: t.mint }, this.iso());
    this.targets.delete(id);
    this.targetByKey.delete(`${t.chain}|${t.mint}`);
  }

  async claimCandidates(opts: { limit?: number; leaseSeconds?: number; now?: string } = {}): Promise<CandidateRecord[]> {
    const limit = Math.max(1, Math.min(opts.limit ?? 5, 100));
    const leaseSeconds = opts.leaseSeconds ?? 600;
    const nowIso = this.iso(opts.now);
    const nowMs = Date.parse(nowIso);
    const leaseUntil = new Date(nowMs + leaseSeconds * 1000).toISOString();

    const eligible = [...this.candidates.values()]
      .filter((c) => c.status === "queued" && (!c.nextAttemptAt || Date.parse(c.nextAttemptAt) <= nowMs))
      .sort((a, b) => {
        if (b.priority !== a.priority) return b.priority - a.priority;
        const aNext = a.nextAttemptAt ?? "";
        const bNext = b.nextAttemptAt ?? "";
        if (aNext !== bNext) return aNext.localeCompare(bNext);
        return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
      })
      .slice(0, limit);

    const out: CandidateRecord[] = [];
    for (const c of eligible) {
      c.status = "investigating";
      c.leaseUntil = leaseUntil;
      c.attempts += 1;
      c.updatedAt = nowIso;
      c.statusChangedAt = nowIso;
      this.history.push({
        id: ++this.seq,
        candidateId: c.id,
        from: "queued",
        to: "investigating",
        reasonCode: null,
        reason: "claimed for investigation",
        actor: "worker",
        at: nowIso,
      });
      out.push({ ...c });
    }
    return out;
  }

  async releaseExpiredLeases(now?: string): Promise<number> {
    const nowIso = this.iso(now);
    const nowMs = Date.parse(nowIso);
    let count = 0;
    for (const c of this.candidates.values()) {
      if (c.status === "investigating" && c.leaseUntil && Date.parse(c.leaseUntil) < nowMs) {
        c.status = "queued";
        c.leaseUntil = null;
        c.updatedAt = nowIso;
        c.statusChangedAt = nowIso;
        this.history.push({
          id: ++this.seq,
          candidateId: c.id,
          from: "investigating",
          to: "queued",
          reasonCode: "lease_expired",
          reason: "lease expired — returned to queue",
          actor: "worker",
          at: nowIso,
        });
        count++;
      }
    }
    return count;
  }

  async updateCandidatePriority(
    id: string,
    p: { priority: number; priorityVersion: string; priorityComponents: Record<string, number> },
  ): Promise<CandidateRecord> {
    const c = this.candidates.get(id);
    if (!c) throw new CandidateNotFoundError(id);
    if (p.priority < 0 || p.priority > 100) throw new Error("priority must be between 0 and 100");
    c.priority = p.priority;
    c.priorityVersion = p.priorityVersion;
    c.priorityComponents = { ...p.priorityComponents };
    c.updatedAt = this.iso();
    return { ...c };
  }

  async setQualificationVersion(id: string, version: string): Promise<CandidateRecord> {
    const c = this.candidates.get(id);
    if (!c) throw new CandidateNotFoundError(id);
    c.qualificationVersion = version;
    c.updatedAt = this.iso();
    return { ...c };
  }

  async deferCandidate(
    id: string,
    opts: { nextAttemptAt: string | null; reason: string; refundAttempt: boolean; actor: string; now?: string },
  ): Promise<CandidateRecord> {
    const c = this.candidates.get(id);
    if (!c) throw new CandidateNotFoundError(id);
    const updated = await this.transitionCandidate(id, "queued", { actor: opts.actor, reasonCode: "retry_scheduled", reason: opts.reason, expectedFrom: "investigating", at: opts.now });
    c.nextAttemptAt = opts.nextAttemptAt;
    c.lastError = opts.reason;
    if (opts.refundAttempt) c.attempts = Math.max(0, c.attempts - 1);
    return { ...updated, nextAttemptAt: c.nextAttemptAt, lastError: c.lastError, attempts: c.attempts };
  }

  async scheduleCandidateRetry(
    id: string,
    opts: { nextAttemptAt: string | null; lastError?: string | null; actor: string; now?: string },
  ): Promise<CandidateRecord> {
    const c = this.candidates.get(id);
    if (!c) throw new CandidateNotFoundError(id);
    const t = this.iso(opts.now);
    const to: CandidateStatus = opts.nextAttemptAt === null ? "rejected" : "queued";
    const reasonCode = opts.nextAttemptAt === null ? "retry_exhausted" : "retry_scheduled";
    const err = validateTransition(c.status, to, { actor: opts.actor, reasonCode });
    if (err) throw err;
    const from = c.status;
    c.status = to;
    c.reasonCode = reasonCode;
    c.reason = opts.lastError ?? (opts.nextAttemptAt === null ? "Retries exhausted" : `Retry scheduled for ${opts.nextAttemptAt}`);
    c.nextAttemptAt = opts.nextAttemptAt;
    c.lastError = opts.lastError ?? null;
    c.leaseUntil = null;
    c.updatedAt = t;
    c.statusChangedAt = t;
    this.history.push({
      id: ++this.seq,
      candidateId: id,
      from,
      to,
      reasonCode,
      reason: c.reason,
      actor: opts.actor,
      at: t,
    });
    return { ...c };
  }
  // ---- M4.8 -------------------------------------------------------------------------------------------------------------
  async startRun(opts: { trigger: RunTrigger; actor: string; now?: string; staleSeconds?: number }): Promise<DiscoveryRunRecord | null> {
    const at = this.iso(opts.now);
    const stale = (opts.staleSeconds ?? RUN_STALE_LOCK_SECONDS) * 1000;
    for (const r of this.runs) {
      if (r.status === "running" && Date.parse(r.startedAt) <= Date.parse(at) - stale) {
        r.status = "failed";
        r.finishedAt = at;
        r.errors = [...r.errors, { code: "stale_lock", message: "Run exceeded the stale-lock timeout and was closed." }];
      }
    }
    if (this.runs.some((r) => r.status === "running")) return null;
    const run: DiscoveryRunRecord = { id: uid("run"), trigger: opts.trigger, status: "running", actor: opts.actor, startedAt: at, finishedAt: null, sourceStats: [], apiCalls: 0, errors: [], partialReasons: [] };
    this.runs.push(run);
    return { ...run };
  }

  async finishRun(id: string, patch: FinishRunPatch): Promise<DiscoveryRunRecord> {
    const r = this.runs.find((x) => x.id === id);
    if (!r) throw new Error(`Discovery run not found: ${id}`);
    r.status = patch.status;
    r.finishedAt = this.iso(patch.now);
    r.sourceStats = patch.sourceStats.map((s) => ({ ...s }));
    r.apiCalls = patch.apiCalls;
    r.errors = patch.errors.map((e) => ({ ...e }));
    r.partialReasons = [...patch.partialReasons];
    return { ...r };
  }

  async listRuns(opts: { limit?: number } = {}): Promise<DiscoveryRunRecord[]> {
    return [...this.runs].reverse().slice(0, Math.min(Math.max(opts.limit ?? 20, 1), 200)).map((r) => ({ ...r }));
  }

  async getSettings(): Promise<DiscoverySettings> {
    return { ...this.settings, qualification: { ...this.settings.qualification } };
  }

  private audit(actor: string, action: string, detail: Record<string, unknown>, at: string) {
    this.auditLog.push({ at, actor, action, detail });
  }

  async updateSettings(patch: SettingsPatch, actor: string, now?: string): Promise<DiscoverySettings> {
    const at = this.iso(now);
    const before = { ...this.settings };
    if (patch.enabled !== undefined && patch.enabled !== before.enabled) {
      this.settings.enabled = patch.enabled;
      this.audit(actor, "discovery.enabled", { before: before.enabled, after: patch.enabled }, at);
    }
    if (patch.paused !== undefined) {
      const isPaused = before.pausedAt !== null;
      if (patch.paused && !isPaused) {
        this.settings.pausedAt = at;
        this.audit(actor, "discovery.paused", {}, at);
      } else if (!patch.paused && isPaused) {
        this.settings.pausedAt = null;
        this.audit(actor, "discovery.resumed", { pausedAt: before.pausedAt }, at);
      }
    }
    if (patch.qualification !== undefined) {
      const next = parseQualificationRules(patch.qualification) as Record<string, number>;
      this.audit(actor, "discovery.qualification.config", { before: { ...before.qualification }, after: { ...next } }, at);
      this.settings.qualification = next;
    }
    this.settings.updatedAt = at;
    this.settings.updatedBy = actor;
    return { ...this.settings, qualification: { ...this.settings.qualification } };
  }

  async updateSource(id: string, patch: SourcePatch, actor: string): Promise<DiscoverySourceRow> {
    validateSourcePatch(id, patch);
    const row = this.sources.get(id);
    if (!row) throw new UnknownSourceError(id);
    const at = this.iso();
    if (patch.enabled !== undefined && patch.enabled !== row.enabled) {
      this.audit(actor, "discovery.source.enabled", { source: id, before: row.enabled, after: patch.enabled }, at);
      row.enabled = patch.enabled;
    }
    if (patch.config !== undefined) {
      this.audit(actor, "discovery.source.config", { source: id, before: { ...row.config }, after: { ...patch.config } }, at);
      row.config = { ...patch.config };
    }
    return { ...row, config: { ...row.config } };
  }

  async listAudit(opts: { limit?: number } = {}): Promise<DiscoveryAuditEntry[]> {
    return [...this.auditLog].reverse().slice(0, Math.min(Math.max(opts.limit ?? 50, 1), 200));
  }
}


