/**
 * M4.7 — Investigation worker: history -> preliminary metrics -> qualification.
 *
 * A queued candidate is claimed, its wallet is re-checked, trade history is fetched (or a FRESH stored snapshot is
 * reused with zero API calls), the existing M2 metrics are read (no new metric definitions) and the candidate becomes
 * `qualified` or `rejected` — always with a reason code, metric values and coverage.
 *
 * Guarantees (tests in tests/investigation.test.ts):
 *  - `qualified` is a PRELIMINARY SCREEN only (D4). It is not a score and never writes `wallet_scores`.
 *  - Partial history is always labelled; a partial wallet below the thresholds is `insufficient_observed_data`
 *    (cannot be called weak), never `insufficient_activity` / `no_trade_history`.
 *  - Failure classes: rate-limit -> requeue with backoff + STOP the batch; 401/403 -> STOP, attempt NOT counted;
 *    network / 5xx -> retry with backoff; daily budget exhausted -> stay queued, attempt NOT counted;
 *    retries exhausted -> rejected + `retry_exhausted` (D5).
 *  - Everything is bounded: `processQueue` claims ONE candidate at a time, so an early stop never burns the
 *    attempts of candidates that were never processed.
 */
import { z } from "zod";
import type { PortfolioMetrics } from "./analytics";
import type { CandidateRecord } from "./discovery-types";
import type { DiscoveryRepository } from "./discovery-repository";
import { DISCOVERY_DEFAULTS } from "./source-config";
import { RefreshRefusedError, refreshWalletHistory } from "./history-service";
import { MAX_ATTEMPTS, scheduleRetry, sourceKindOf } from "./priority";
import { ProviderError, type TradeHistoryProvider } from "./providers";
import type { WalletRepository } from "./repository";
import { utcDay } from "./trace-service";
import type { MetricsSnapshot, WalletDetail } from "./types";

// ---- qualification rules (qual-1) ---------------------------------------------------------------------------------

export const QUALIFICATION_VERSION = "qual-1";

export const QUAL_1_DEFAULTS = { minSwaps: 10, minDistinctTokens: 3, minActiveDays: 3 } as const;
export const QUAL_1_HARD_MAX = { minSwaps: 1000, minDistinctTokens: 100, minActiveDays: 365 } as const;

/** Strict, bounded and partial: unknown keys and out-of-range values are rejected (M4.9 edits these in the UI). */
export const qualificationRulesSchema = z
  .object({
    minSwaps: z.number().int().min(1).max(QUAL_1_HARD_MAX.minSwaps),
    minDistinctTokens: z.number().int().min(1).max(QUAL_1_HARD_MAX.minDistinctTokens),
    minActiveDays: z.number().int().min(1).max(QUAL_1_HARD_MAX.minActiveDays),
  })
  .partial()
  .strict();

export class QualificationRulesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QualificationRulesError";
  }
}

/** Validate user-supplied qual-1 rules (strict, bounded). Throws QualificationRulesError naming the field. */
export function parseQualificationRules(raw: unknown): Partial<QualificationRules> {
  const r = qualificationRulesSchema.safeParse(raw ?? {});
  if (!r.success) throw new QualificationRulesError(`Invalid qualification rules: ${r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`);
  return r.data;
}

export type QualificationRules = { [K in keyof typeof QUAL_1_DEFAULTS]: number };

export function resolveQualificationRules(input: unknown = {}): QualificationRules {
  return { ...QUAL_1_DEFAULTS, ...qualificationRulesSchema.parse(input ?? {}) };
}

export type InvestigationRejectCode = "no_trade_history" | "insufficient_activity" | "insufficient_observed_data";

export interface QualificationCheck {
  rule: "swaps" | "distinct_tokens" | "active_days";
  label: string;
  required: number;
  actual: number;
  passed: boolean;
}

export interface QualificationResult {
  version: typeof QUALIFICATION_VERSION;
  passed: boolean;
  /** null when passed. */
  rejectCode: InvestigationRejectCode | null;
  checks: QualificationCheck[];
  historyComplete: boolean;
  /** Human-readable, stored as the candidate's reason. Contains the metric values and the coverage statement. */
  summary: string;
}

export interface QualificationInput {
  totalSwaps: number;
  distinctTokens: number;
  activeDays: number;
  historyComplete: boolean;
  pagesFetched?: number;
}

/** Pure + deterministic. Uses only M2 metric values (swaps, distinct tokens, active days). */
export function evaluateQualification(input: QualificationInput, rulesIn: Partial<QualificationRules> = {}): QualificationResult {
  const rules = resolveQualificationRules(rulesIn);
  const checks: QualificationCheck[] = [
    { rule: "swaps", label: "swaps", required: rules.minSwaps, actual: input.totalSwaps, passed: input.totalSwaps >= rules.minSwaps },
    { rule: "distinct_tokens", label: "distinct tokens", required: rules.minDistinctTokens, actual: input.distinctTokens, passed: input.distinctTokens >= rules.minDistinctTokens },
    { rule: "active_days", label: "active days", required: rules.minActiveDays, actual: input.activeDays, passed: input.activeDays >= rules.minActiveDays },
  ];
  const passed = checks.every((c) => c.passed);

  let rejectCode: InvestigationRejectCode | null = null;
  if (!passed) {
    if (!input.historyComplete) rejectCode = "insufficient_observed_data"; // partial history can never prove "no history" / "weak"
    else rejectCode = input.totalSwaps === 0 ? "no_trade_history" : "insufficient_activity";
  }

  const values = checks.map((c) => `${c.label} ${c.actual} (need >= ${c.required})${c.passed ? "" : " [not met]"}`).join("; ");
  const coverage = input.historyComplete
    ? "History complete within the provider's data."
    : `History PARTIAL${input.pagesFetched ? ` (${input.pagesFetched} page(s) fetched)` : ""}: older activity may exist, so counts can understate real activity.`;
  let summary: string;
  if (passed) {
    summary = `Preliminary screen passed (${QUALIFICATION_VERSION}): ${values}. ${coverage} Estimated from provider data - not a score (scoring arrives in M5).`;
  } else if (rejectCode === "insufficient_observed_data") {
    summary = `Not enough observed data to pass the preliminary screen (${QUALIFICATION_VERSION}): ${values}. ${coverage} This does not mean the wallet is weak - re-queue with more history pages to check further.`;
  } else if (rejectCode === "no_trade_history") {
    summary = `No swap history found (${QUALIFICATION_VERSION}): ${values}. ${coverage}`;
  } else {
    summary = `Preliminary screen not passed (${QUALIFICATION_VERSION}): ${values}. ${coverage}`;
  }
  return { version: QUALIFICATION_VERSION, passed, rejectCode, checks, historyComplete: input.historyComplete, summary: summary.slice(0, 1000) };
}

// ---- stored snapshot reuse ----------------------------------------------------------------------------------------

export const DEFAULT_SNAPSHOT_FRESH_MS = 6 * 3_600_000;

interface SnapshotReading {
  totalSwaps: number;
  distinctTokens: number;
  activeDays: number;
  historyComplete: boolean;
  pagesFetched?: number;
}

/** Defensive: a snapshot that does not look like M2 metrics + coverage is never used (a fresh fetch happens instead). */
export function readSnapshot(s: Pick<MetricsSnapshot, "metrics" | "coverage">): SnapshotReading | null {
  const m = s.metrics as Partial<PortfolioMetrics> | undefined;
  const c = s.coverage as { historyComplete?: unknown; pagesFetched?: unknown } | undefined;
  if (!m?.trades || !m.activity || typeof c?.historyComplete !== "boolean") return null;
  const { total, tokens } = m.trades;
  const { activeDays } = m.activity;
  if (![total, tokens, activeDays].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  return { totalSwaps: total, distinctTokens: tokens, activeDays, historyComplete: c.historyComplete, pagesFetched: typeof c.pagesFetched === "number" ? c.pagesFetched : undefined };
}

// ---- worker -------------------------------------------------------------------------------------------------------

export interface InvestigationDeps {
  wallets: WalletRepository;
  discovery: DiscoveryRepository;
  provider: TradeHistoryProvider;
}

export interface InvestigationOptions {
  /** SMIA_CANDIDATE_MAX_PAGES (1-10, default 2). */
  maxPages?: number;
  /** SMIA_DAILY_API_CAP: the hard daily cap across all provider calls (UTC day). */
  dailyCap: number;
  /** Recorded in candidate history. Must not be "user"/"user:*". */
  actor?: string;
  now?: () => Date;
  /** A stored snapshot younger than this is reused with no API call (default 6h). */
  snapshotFreshMs?: number;
  rules?: Partial<QualificationRules>;
}

export type InvestigationOutcome = "qualified" | "rejected" | "archived" | "retry_scheduled" | "retry_exhausted" | "deferred" | "skipped";
export type InvestigationStop = "rate_limited" | "auth_error" | "daily_budget";

export interface CandidateResult {
  candidateId: string;
  walletId: string;
  outcome: InvestigationOutcome;
  reasonCode: string | null;
  reason: string;
  apiCalls: number;
  usedStoredSnapshot: boolean;
  /** null when no history was evaluated (archived, deferred, failed). */
  historyComplete: boolean | null;
  qualification?: QualificationResult;
  /** Set when the whole batch must stop. */
  stop?: InvestigationStop;
}

const DEFAULT_ACTOR = "worker:investigate";
const clampPages = (n: number | undefined) => Math.min(10, Math.max(1, Math.floor(n ?? DISCOVERY_DEFAULTS.candidateMaxPages)));

/** Never persist URLs or API-key fragments from provider/network errors. */
export function sanitizeError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  return raw.replace(/https?:\/\/\S+/gi, "[url]").replace(/api[-_]?key=[^&\s]+/gi, "api-key=***").slice(0, 500) || "unknown error";
}

const nextUtcMidnight = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString();

/**
 * Investigates ONE claimed candidate (status `investigating`). Returns what happened; the candidate is always left in
 * a valid state (qualified / rejected / archived / queued). Expected failures never throw.
 */
export async function processCandidate(deps: InvestigationDeps, candidate: CandidateRecord, opts: InvestigationOptions): Promise<CandidateResult> {
  const { wallets, discovery, provider } = deps;
  const now = opts.now ?? (() => new Date());
  const actor = opts.actor ?? DEFAULT_ACTOR;
  const base = { candidateId: candidate.id, walletId: candidate.walletId, apiCalls: 0, usedStoredSnapshot: false, historyComplete: null as boolean | null };

  if (candidate.status !== "investigating") {
    return { ...base, outcome: "skipped", reasonCode: null, reason: `Candidate is ${candidate.status}, not investigating.` };
  }

  const failAttempt = async (message: string): Promise<CandidateResult> => {
    // attempts already includes this try: 1st failure -> 5m, 2nd -> 30m, 3rd -> 2h, 4th -> exhausted (initial attempt + 3 retries).
    const next = scheduleRetry(Math.max(0, candidate.attempts - 1), now());
    const lastError = sanitizeError(message);
    await discovery.scheduleCandidateRetry(candidate.id, { nextAttemptAt: next, lastError, actor, now: now().toISOString() });
    return next === null
      ? { ...base, outcome: "retry_exhausted", reasonCode: "retry_exhausted", reason: `Retries exhausted after ${candidate.attempts} attempts: ${lastError}` }
      : { ...base, outcome: "retry_scheduled", reasonCode: "retry_scheduled", reason: `Attempt ${candidate.attempts}/${MAX_ATTEMPTS + 1} failed (${lastError}); retry at ${next}.` };
  };

  // 1) wallet re-check
  const wallet = await wallets.getWallet(candidate.walletId);
  if (!wallet) return failAttempt("Wallet record not found.");
  if (wallet.status !== "active") {
    const code = wallet.status === "excluded" ? "wallet_excluded" : "wallet_archived";
    const reason = `Wallet is ${wallet.status}; candidate archived, wallet left unchanged.`;
    await discovery.transitionCandidate(candidate.id, "archived", { actor, reasonCode: code, reason, expectedFrom: "investigating", at: now().toISOString() });
    return { ...base, outcome: "archived", reasonCode: code, reason };
  }
  if (wallet.chain !== "solana") {
    const reason = `Trade history is supported for Solana only in this version (wallet is on ${wallet.chain}), so it cannot be screened.`;
    await discovery.transitionCandidate(candidate.id, "rejected", { actor, reasonCode: "insufficient_observed_data", reason, expectedFrom: "investigating", at: now().toISOString() });
    await discovery.setQualificationVersion(candidate.id, QUALIFICATION_VERSION);
    return { ...base, outcome: "rejected", reasonCode: "insufficient_observed_data", reason };
  }

  // 2) data: fresh stored snapshot (0 API calls) or a bounded fetch
  const freshMs = opts.snapshotFreshMs ?? DEFAULT_SNAPSHOT_FRESH_MS;
  const snaps = wallet.metricsSnapshots.filter((s) => s.source === provider.id).sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  const latest = snaps[0];
  let reading: SnapshotReading | null = null;
  let usedStoredSnapshot = false;
  let apiCalls = 0;

  if (latest && now().getTime() - Date.parse(latest.capturedAt) < freshMs) {
    reading = readSnapshot(latest);
    usedStoredSnapshot = reading !== null;
  }

  if (!reading) {
    const day = utcDay(now());
    const used = await wallets.getProviderUsage(provider.id, day);
    const remaining = opts.dailyCap - used;
    if (remaining <= 0) {
      const reason = `Daily API budget reached (${used}/${opts.dailyCap} calls, UTC). Candidate stays queued; attempt not counted.`;
      await discovery.deferCandidate(candidate.id, { nextAttemptAt: nextUtcMidnight(now()), reason, refundAttempt: true, actor, now: now().toISOString() });
      return { ...base, outcome: "deferred", reasonCode: "retry_scheduled", reason, stop: "daily_budget" };
    }
    const pages = Math.min(clampPages(opts.maxPages), remaining);

    let summary!: Awaited<ReturnType<typeof refreshWalletHistory>>;
    try {
      summary = await refreshWalletHistory(wallets, provider, wallet as Pick<WalletDetail, "id" | "chain" | "address" | "metricsSnapshots">, { maxPages: pages, now });
    } catch (e) {
      if (e instanceof RefreshRefusedError) {
        // Per-wallet 60s cooldown (someone refreshed it moments ago): use what is stored, or try again shortly. Not a failure.
        const stored = latest ? readSnapshot(latest) : null;
        if (stored) {
          reading = stored;
          usedStoredSnapshot = true;
        } else {
          const reason = `${e.message} Candidate stays queued; attempt not counted.`;
          await discovery.deferCandidate(candidate.id, { nextAttemptAt: new Date(now().getTime() + 60_000).toISOString(), reason, refundAttempt: true, actor, now: now().toISOString() });
          return { ...base, outcome: "deferred", reasonCode: "retry_scheduled", reason };
        }
      } else {
        // a request was made and failed: it still counts against the daily budget
        await wallets.addProviderUsage(provider.id, day, 1);
        apiCalls = 1;
        const status = e instanceof ProviderError ? e.status : undefined;
        if (status === 401 || status === 403) {
          const reason = `Provider rejected the API key (HTTP ${status}). Check the server configuration. Attempt not counted; the run was stopped.`;
          await discovery.deferCandidate(candidate.id, { nextAttemptAt: new Date(now().getTime() + 3_600_000).toISOString(), reason, refundAttempt: true, actor, now: now().toISOString() });
          return { ...base, apiCalls, outcome: "deferred", reasonCode: "retry_scheduled", reason, stop: "auth_error" };
        }
        const failed = await failAttempt(status === 429 ? "Provider rate limit (HTTP 429)." : sanitizeError(e));
        return { ...failed, apiCalls, ...(status === 429 ? { stop: "rate_limited" as const } : {}) };
      }
    }

    if (!reading) {
      // fetch succeeded
      const s = summary!;
      const calls = Math.max(1, s.pagesFetched + (s.rateLimited ? 1 : 0));
      await wallets.addProviderUsage(provider.id, day, calls);
      apiCalls = calls;
      if (s.rateLimited) {
        // history that WAS fetched is already stored (idempotent); the candidate is retried later and the batch stops.
        const failed = await failAttempt("Provider rate limit reached; history is partial.");
        return { ...failed, apiCalls, stop: "rate_limited" };
      }
      reading = { totalSwaps: s.metrics.trades.total, distinctTokens: s.metrics.trades.tokens, activeDays: s.metrics.activity.activeDays, historyComplete: s.historyComplete, pagesFetched: s.pagesFetched };
    }
  }

  // 3) qualification (pure) -> transition
  const q = evaluateQualification(reading, opts.rules);
  const result: CandidateResult = { ...base, apiCalls, usedStoredSnapshot, historyComplete: q.historyComplete, qualification: q, reasonCode: q.rejectCode, reason: q.summary, outcome: q.passed ? "qualified" : "rejected" };

  if (q.passed) {
    await discovery.transitionCandidate(candidate.id, "qualified", { actor, reason: q.summary, expectedFrom: "investigating", at: now().toISOString() });
    await discovery.setQualificationVersion(candidate.id, QUALIFICATION_VERSION);
    // Cosmetic auto tags (origin "auto"): best-effort, never allowed to undo the decision.
    try {
      const kinds = [...new Set(wallet.provenance.map((p) => sourceKindOf(p.source)))];
      for (const k of kinds) await wallets.addTag(wallet.id, `src:${k}`.toLowerCase().slice(0, 32), "auto");
      await wallets.addTag(wallet.id, "candidate:qualified", "auto");
    } catch {
      /* tags are optional */
    }
  } else {
    await discovery.transitionCandidate(candidate.id, "rejected", { actor, reasonCode: q.rejectCode!, reason: q.summary, expectedFrom: "investigating", at: now().toISOString() });
    await discovery.setQualificationVersion(candidate.id, QUALIFICATION_VERSION);
    // A manually re-evaluated wallet that no longer passes must not keep a stale AUTO "qualified" tag (user tags are untouched).
    try {
      if (wallet.tags.some((t) => t.tag === "candidate:qualified" && t.origin === "auto")) await wallets.removeTag(wallet.id, "candidate:qualified");
    } catch {
      /* best-effort */
    }
  }
  return result;
}

export interface ProcessQueueOptions extends InvestigationOptions {
  /** Max candidates per call (default 5, hard max 50). */
  max?: number;
  /** Wall-clock budget (default 25s, hard max 120s). The loop stops BEFORE claiming when it is used up. */
  timeBudgetMs?: number;
  /** Claim lease (default 600s). */
  leaseSeconds?: number;
  /** M4.8: checked before every claim; returning true (e.g. emergency pause) ends the loop with stopped = "paused". */
  shouldStop?: () => Promise<boolean>;
}

export type QueueStop = "empty" | "max" | "time_budget" | "paused" | InvestigationStop;

export interface ProcessQueueSummary {
  claimed: number;
  qualified: number;
  rejected: number;
  archived: number;
  retryScheduled: number;
  retryExhausted: number;
  deferred: number;
  apiCalls: number;
  reusedSnapshots: number;
  leasesReleased: number;
  stopped: QueueStop;
  results: CandidateResult[];
}

export const PROCESS_QUEUE_DEFAULTS = { max: 5, timeBudgetMs: 25_000, leaseSeconds: 600 } as const;
export const PROCESS_QUEUE_HARD_MAX = { max: 50, timeBudgetMs: 120_000 } as const;

/**
 * Bounded loop: release expired leases, then claim ONE candidate at a time (highest priority first) and process it.
 * Stops on: empty queue, `max`, the time budget, a rate limit, an auth error or the daily budget.
 */
export async function processQueue(deps: InvestigationDeps, opts: ProcessQueueOptions): Promise<ProcessQueueSummary> {
  const now = opts.now ?? (() => new Date());
  const max = Math.min(PROCESS_QUEUE_HARD_MAX.max, Math.max(1, Math.floor(opts.max ?? PROCESS_QUEUE_DEFAULTS.max)));
  const budget = Math.min(PROCESS_QUEUE_HARD_MAX.timeBudgetMs, Math.max(1000, Math.floor(opts.timeBudgetMs ?? PROCESS_QUEUE_DEFAULTS.timeBudgetMs)));
  const started = now().getTime();
  const summary: ProcessQueueSummary = { claimed: 0, qualified: 0, rejected: 0, archived: 0, retryScheduled: 0, retryExhausted: 0, deferred: 0, apiCalls: 0, reusedSnapshots: 0, leasesReleased: 0, stopped: "max", results: [] };

  summary.leasesReleased = await deps.discovery.releaseExpiredLeases(now().toISOString());
  // M4.9i: explicit opts.rules win; otherwise the saved qual-1 rules (read once per queue run; old decisions are never re-evaluated).
  const rules = opts.rules ?? (await deps.discovery.getSettings()).qualification;

  for (let i = 0; i < max; i++) {
    if (now().getTime() - started >= budget) {
      summary.stopped = "time_budget";
      break;
    }
    if (opts.shouldStop && (await opts.shouldStop())) {
      summary.stopped = "paused";
      break;
    }
    const [candidate] = await deps.discovery.claimCandidates({ limit: 1, leaseSeconds: opts.leaseSeconds ?? PROCESS_QUEUE_DEFAULTS.leaseSeconds, now: now().toISOString() });
    if (!candidate) {
      summary.stopped = "empty";
      break;
    }
    summary.claimed++;

    let res: CandidateResult;
    try {
      res = await processCandidate(deps, candidate, { ...opts, rules });
    } catch (e) {
      // Unexpected (e.g. storage) error: treat as a failed attempt if the candidate is still ours, otherwise report and move on.
      const fresh = await deps.discovery.getCandidate(candidate.id);
      if (fresh?.status === "investigating") {
        const next = scheduleRetry(Math.max(0, fresh.attempts - 1), now());
        const lastError = sanitizeError(e);
        await deps.discovery.scheduleCandidateRetry(candidate.id, { nextAttemptAt: next, lastError, actor: opts.actor ?? DEFAULT_ACTOR, now: now().toISOString() });
        res = { candidateId: candidate.id, walletId: candidate.walletId, outcome: next === null ? "retry_exhausted" : "retry_scheduled", reasonCode: next === null ? "retry_exhausted" : "retry_scheduled", reason: lastError, apiCalls: 0, usedStoredSnapshot: false, historyComplete: null };
      } else {
        res = { candidateId: candidate.id, walletId: candidate.walletId, outcome: "skipped", reasonCode: null, reason: sanitizeError(e), apiCalls: 0, usedStoredSnapshot: false, historyComplete: null };
      }
    }

    summary.results.push(res);
    summary.apiCalls += res.apiCalls;
    if (res.usedStoredSnapshot) summary.reusedSnapshots++;
    if (res.outcome === "qualified") summary.qualified++;
    else if (res.outcome === "rejected") summary.rejected++;
    else if (res.outcome === "archived") summary.archived++;
    else if (res.outcome === "retry_scheduled") summary.retryScheduled++;
    else if (res.outcome === "retry_exhausted") summary.retryExhausted++;
    else if (res.outcome === "deferred") summary.deferred++;

    if (res.stop) {
      summary.stopped = res.stop;
      break;
    }
  }
  return summary;
}
