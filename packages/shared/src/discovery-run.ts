import { leaseBudget, type BudgetLease } from "./budget";
import type { DiscoveryRepository } from "./discovery-repository";
import type { IngestStats } from "./discovery-ingest";
import {
  finalRunStatus,
  isDue,
  lastSourceRunAt,
  type DiscoveryRunRecord,
  type RunError,
  type RunTrigger,
  type SourceRunStat,
} from "./discovery-runs";
import { LARGE_HOLDER_SOURCE_DEF, LargeHolderScanRefusedError, scanAndIngestHolders } from "./large-holders";
import { processQueue, PROCESS_QUEUE_DEFAULTS, sanitizeError, type ProcessQueueSummary } from "./investigation";
import { registerInternalSources, runInternalSources } from "./internal-sources";
import { ProviderError, type LargeHolderProvider, type TokenActivityProvider, type TradeHistoryProvider } from "./providers";
import type { WalletRepository } from "./repository";
import { resolveSourceConfig, SourceConfigError, type DiscoverySourceKind, type SourceConfigInput } from "./source-config";
import { registerTokenSources, scanToken, TokenScanRefusedError } from "./token-scan";
import { utcDay } from "./trace-service";
import { buildEntityIndex } from "./known-entities";
import { emptyIngestStats, ingestCandidates } from "./discovery-ingest";
import { RECURRENCE_SOURCE_DEF, RECURRENCE_SOURCE_KINDS, extractRecurrenceCandidates, recurrenceInputFromEvents } from "./recurrence";
import { TargetMintRefusedError } from "./discovery-repository";

/**
 * M4.8: runs discovery within limits.
 *
 * - cadence: a source is skipped while inside its `minIntervalMinutes` (tokens: per target `lastScannedAt`; the other
 *   sources: the last run in which that source actually ran);
 * - per-source caps: `maxCandidatesPerRun` (adapters) and `maxApiCallsPerRun` (a budget lease, below);
 * - budget: every provider call is reserved ATOMICALLY first (budget.ts). Automation (tick) is further limited to
 *   SMIA_AUTOMATION_SHARE of the daily cap, so manual use keeps the rest;
 * - isolation: one failing source never stops the others; a provider auth error (401/403) stops everything;
 * - pause: the emergency-stop flag is re-read between sources/targets.
 * - one run at a time (DB lock with 15-minute stale timeout).
 */

export const DEFAULT_RUN_SOURCES: readonly DiscoverySourceKind[] = [
  "monitored-counterparties",
  "funders",
  "cluster-members",
  "early-buyers",
  "launch-participants",
  "top-traders",
  "large-holders",
  "recurrence",
];

const TOKEN_KINDS = ["early-buyers", "launch-participants", "top-traders"] as const;
type TokenKind = (typeof TOKEN_KINDS)[number];

export type DiscoveryProvider = TokenActivityProvider & LargeHolderProvider;

export interface RunDiscoveryDeps {
  wallets: WalletRepository;
  discovery: DiscoveryRepository;
  /** Needed for token and holder sources. Null/undefined (demo mode, no key) => those sources are skipped, not failed. */
  provider?: DiscoveryProvider | null;
}

export interface RunDiscoveryOptions {
  trigger: RunTrigger;
  actor: string;
  /** Default: every registered source. */
  sources?: readonly DiscoverySourceKind[];
  /** SMIA_DAILY_API_CAP. */
  dailyCap: number;
  /** SMIA_AUTOMATION_SHARE (10-100). Applies to trigger "tick" only. */
  automationShare: number;
  dataMode: "live" | "demo";
  now?: () => Date;
  /** Ignore cadence (an explicit manual "run now"). Budget, caps and pause still apply. */
  force?: boolean;
}

export type RunDiscoveryResult = { refused: "paused"; run: null } | { refused: "locked"; run: null } | { refused: null; run: DiscoveryRunRecord };

const zeroStat = (source: string, outcome: SourceRunStat["outcome"], note?: string): SourceRunStat => ({ source, outcome, candidates: 0, created: 0, alreadyKnown: 0, rejected: 0, dropped: 0, apiCalls: 0, ...(note ? { note } : {}) });

function addStats(into: SourceRunStat, candidates: number, s: IngestStats) {
  into.candidates += candidates;
  into.created += s.created;
  into.alreadyKnown += s.alreadyKnown;
  into.rejected += s.invalid + s.noEvidence + s.knownEntity + s.isolation;
  into.dropped += s.dropped;
}

const isAuth = (e: unknown) => e instanceof ProviderError && (e.status === 401 || e.status === 403);

export async function runDiscovery(deps: RunDiscoveryDeps, opts: RunDiscoveryOptions): Promise<RunDiscoveryResult> {
  const { wallets, discovery } = deps;
  const now = opts.now ?? (() => new Date());
  const requested = new Set(opts.sources ?? DEFAULT_RUN_SOURCES);

  if ((await discovery.getSettings()).pausedAt) return { refused: "paused", run: null };
  const run = await discovery.startRun({ trigger: opts.trigger, actor: opts.actor, now: now().toISOString() });
  if (!run) return { refused: "locked", run: null };

  const stats: SourceRunStat[] = [];
  const errors: RunError[] = [];
  const partial: string[] = [];
  let apiCalls = 0;
  let aborted = false;
  let paused = false;

  const stopNow = async () => {
    if (paused) return true;
    if ((await discovery.getSettings()).pausedAt) {
      paused = true;
      partial.push("Emergency pause was set during the run; remaining sources were not run.");
    }
    return paused;
  };
  const ingestCtx = { dataMode: opts.dataMode, actor: `system:${opts.trigger}`, runId: run.id, now } as const;
  const automationShare = opts.trigger === "tick" ? opts.automationShare : undefined;
  const lease = (provider: string, calls: number) => leaseBudget(wallets, { provider, day: utcDay(now()), calls, dailyCap: opts.dailyCap, automationShare });

  try {
    await registerInternalSources(discovery);
    await registerTokenSources(discovery);
    await discovery.ensureSources([
      { id: LARGE_HOLDER_SOURCE_DEF.id, label: LARGE_HOLDER_SOURCE_DEF.label },
      { id: RECURRENCE_SOURCE_DEF.id, label: RECURRENCE_SOURCE_DEF.label },
    ]);
    const rows = new Map((await discovery.listSources()).map((r) => [r.id, r]));
    const history = await discovery.listRuns({ limit: 50 });
    const provider = deps.provider ?? null;

    /** Shared per-source gate: enabled? config valid? due? Returns the config input, or records a skip/failure. */
    const gate = (kind: DiscoverySourceKind): { cfg: ReturnType<typeof resolveSourceConfig>; input: SourceConfigInput } | null => {
      const row = rows.get(kind);
      if (row && !row.enabled) {
        stats.push(zeroStat(kind, "skipped_disabled"));
        return null;
      }
      try {
        return { cfg: resolveSourceConfig(kind, row?.config ?? {}), input: (row?.config ?? {}) as SourceConfigInput };
      } catch (e) {
        const message = e instanceof SourceConfigError ? e.message : sanitizeError(e);
        stats.push(zeroStat(kind, "failed", message));
        errors.push({ source: kind, code: "invalid_config", message });
        return null;
      }
    };

    // ---- internal sources (0 API calls) ---------------------------------------------------------------------------
    for (const kind of ["monitored-counterparties", "funders", "cluster-members"] as const) {
      if (!requested.has(kind) || aborted) continue;
      if (await stopNow()) break;
      if (kind === "cluster-members") {
        stats.push(zeroStat(kind, "skipped_unavailable", "Available after M6 (clusters)."));
        continue;
      }
      const g = gate(kind);
      if (!g) continue;
      if (!opts.force && !isDue(lastSourceRunAt(history, kind), g.cfg.minIntervalMinutes, now())) {
        stats.push(zeroStat(kind, "skipped_cadence", `Next run after ${g.cfg.minIntervalMinutes} min interval.`));
        continue;
      }
      try {
        const { reports } = await runInternalSources(wallets, discovery, { kinds: [kind], ingest: ingestCtx, configs: { [kind]: g.input } });
        const stat = zeroStat(kind, "ran");
        for (const r of reports) addStats(stat, r.candidates, r.stats);
        stats.push(stat);
      } catch (e) {
        const message = sanitizeError(e);
        stats.push(zeroStat(kind, "failed", message));
        errors.push({ source: kind, code: "source_failed", message });
      }
    }

    // ---- token scan: early buyers / launch participants / top traders (one swap fetch -> three sources) ------------------
    const tokenWanted = TOKEN_KINDS.filter((k) => requested.has(k));
    if (tokenWanted.length && !aborted && !(await stopNow())) {
      await runTokenGroup(tokenWanted);
    }

    // ---- large holders ----------------------------------------------------------------------------------------------
    if (requested.has("large-holders") && !aborted && !(await stopNow())) {
      await runHolders();
    }

    // ---- recurrence: stored events only, 0 API calls (M4.10a) -----------------------------------------------------------
    if (requested.has("recurrence") && !aborted && !(await stopNow())) {
      await runRecurrence();
    }

    async function runRecurrence() {
      const kind = "recurrence" as const;
      const g = gate(kind);
      if (!g) return;
      if (!opts.force && !isDue(lastSourceRunAt(history, kind), g.cfg.minIntervalMinutes, now())) {
        stats.push(zeroStat(kind, "skipped_cadence", `Next run after ${g.cfg.minIntervalMinutes} min interval.`));
        return;
      }
      try {
        const synthetic = opts.dataMode === "demo";
        const events = await wallets.listDiscoveryEvents({ sources: RECURRENCE_SOURCE_KINDS, limit: 5000 });
        const raws = extractRecurrenceCandidates(recurrenceInputFromEvents(events, { synthetic }), { maxCandidates: g.cfg.maxCandidatesPerRun, seenAt: now().toISOString() });
        const entities = buildEntityIndex(await wallets.listKnownEntities("solana"));
        const stat = zeroStat(kind, "ran");
        const s = raws.length ? await ingestCandidates(wallets, discovery, raws, { ...ingestCtx, entities, synthetic }) : emptyIngestStats();
        addStats(stat, raws.length, s);
        stats.push(stat);
      } catch (e) {
        const message = sanitizeError(e);
        stats.push(zeroStat(kind, "failed", message));
        errors.push({ source: kind, code: "source_failed", message });
      }
    }

    async function runTokenGroup(wanted: readonly TokenKind[]) {
      const active: TokenKind[] = [];
      const gates = new Map<TokenKind, NonNullable<ReturnType<typeof gate>>>();
      for (const k of wanted) {
        const g = gate(k);
        if (g) {
          active.push(k);
          gates.set(k, g);
        }
      }
      if (!active.length) return;
      const byKind = new Map(active.map((k) => [k, zeroStat(k, "ran")] as const));
      const finish = (outcome?: SourceRunStat["outcome"], note?: string) => {
        for (const s of byKind.values()) {
          if (outcome) s.outcome = outcome;
          if (note) s.note = note;
          stats.push(s);
        }
      };
      if (!provider) return finish("skipped_no_provider", opts.dataMode === "demo" ? "Demo mode: no live provider." : "HELIUS_API_KEY is not configured.");

      const intervalOf = (k: TokenKind) => gates.get(k)!.cfg.minIntervalMinutes;
      const interval = Math.min(...active.map(intervalOf)); // the shared fetch happens when ANY source is due; ingestion is limited per source below
      const groupCap = Math.min(...active.map((k) => gates.get(k)!.cfg.maxApiCallsPerRun));
      const configs = Object.fromEntries(active.map((k) => [k, gates.get(k)!.input]));
      const targets = (await discovery.listTargets({ chain: "solana", enabledOnly: true })).sort((a, b) => (a.lastScannedAt ?? "").localeCompare(b.lastScannedAt ?? ""));
      if (!targets.length) return finish("skipped_no_targets", "No enabled token targets.");
      const dueKindsOf = (t: { lastScannedAt: string | null }) => active.filter((k) => opts.force || isDue(t.lastScannedAt, intervalOf(k), now()));
      const due = targets.filter((t) => dueKindsOf(t).length > 0);
      if (!due.length) return finish("skipped_cadence", `All targets scanned within ${interval} min.`);
      if (groupCap <= 0) return finish("skipped_budget", "maxApiCallsPerRun is 0 for the token sources.");

      let left = groupCap;
      let scans = 0;
      for (const t of due) {
        if (left <= 0) break;
        if (await stopNow()) break;
        const l: BudgetLease = await lease(provider.id, left);
        if (l.granted === 0) {
          for (const s of byKind.values()) s.outcome = scans ? "ran" : "skipped_budget";
          partial.push("Daily API budget (or automation share) exhausted; token scan stopped.");
          break;
        }
        try {
          const report = await scanToken(l.wallets(wallets), discovery, provider, {
            chain: "solana",
            mint: t.mint,
            label: t.label,
            maxPages: l.granted,
            dailyCap: l.granted,
            minIntervalMinutes: interval,
            configs,
            kinds: dueKindsOf(t), // a source whose own interval has not elapsed gets nothing, even though the fetch is shared
            force: true, // cadence was decided above per target
            ingest: ingestCtx,
          });
          scans++;
          for (const sr of report.sources) {
            const s = byKind.get(sr.kind);
            if (s) addStats(s, sr.candidates, sr.stats);
          }
          if (!report.launchReached) partial.push(`Token ${t.label ?? t.mint.slice(0, 6)}: launch not reached; results labelled "Earliest observed".`);
          if (report.rateLimited) {
            partial.push("Provider rate limit during token scan; stopped.");
            break;
          }
        } catch (e) {
          if (e instanceof TokenScanRefusedError || e instanceof TargetMintRefusedError) {
            partial.push(`Token ${t.mint.slice(0, 6)} skipped: ${e.message}`);
          } else if (isAuth(e)) {
            aborted = true;
            const message = "Provider rejected the API key (401/403). Check HELIUS_API_KEY. Run aborted.";
            errors.push({ source: "token-scan", code: "auth_error", message });
            for (const s of byKind.values()) s.outcome = "failed";
            break;
          } else {
            const message = sanitizeError(e);
            errors.push({ source: "token-scan", code: "source_failed", message });
            for (const s of byKind.values()) s.outcome = "failed";
            break;
          }
        } finally {
          const used = l.used;
          await l.release();
          left -= used;
          apiCalls += used;
          const first = byKind.get(active[0]!);
          if (first) first.apiCalls += used;
        }
      }
      if (scans === 0 && [...byKind.values()].every((s) => s.outcome === "ran")) for (const s of byKind.values()) s.outcome = errors.length ? "failed" : "skipped_cadence";
      const first = byKind.get(active[0]!);
      if (first && scans > 0 && active.length > 1) first.note = "API calls for the shared swap fetch are counted here.";
      finish();
    }

    async function runHolders() {
      const kind = "large-holders" as const;
      const g = gate(kind);
      if (!g) return;
      if (!provider) {
        stats.push(zeroStat(kind, "skipped_no_provider", opts.dataMode === "demo" ? "Demo mode: no live provider." : "HELIUS_API_KEY is not configured."));
        return;
      }
      if (!opts.force && !isDue(lastSourceRunAt(history, kind), g.cfg.minIntervalMinutes, now())) {
        stats.push(zeroStat(kind, "skipped_cadence", `Next run after ${g.cfg.minIntervalMinutes} min interval.`));
        return;
      }
      // Rotate: least recently HOLDER-scanned first (own timestamp, so token-scan cadence is not disturbed).
      const targets = (await discovery.listTargets({ chain: "solana", enabledOnly: true })).sort((a, b) => (a.holdersScannedAt ?? "").localeCompare(b.holdersScannedAt ?? ""));
      if (!targets.length) {
        stats.push(zeroStat(kind, "skipped_no_targets", "No enabled token targets."));
        return;
      }
      const want = Math.min(g.cfg.maxApiCallsPerRun, targets.length);
      const l = await lease(provider.id, want);
      const stat = zeroStat(kind, "ran");
      if (l.granted === 0) {
        partial.push("Daily API budget (or automation share) exhausted; holder scan skipped.");
        stats.push({ ...stat, outcome: "skipped_budget" });
        return;
      }
      try {
        for (const t of targets.slice(0, l.granted)) {
          if (await stopNow()) break;
          try {
            const rep = await scanAndIngestHolders(l.wallets(wallets), discovery, provider, { chain: "solana", mint: t.mint, dailyCap: l.granted, config: g.input, ingest: ingestCtx });
            addStats(stat, rep.candidates.length, rep.ingest);
            await discovery.markTargetHoldersScanned(t.id, now().toISOString());
            if (rep.partial) partial.push(`Holders of ${t.label ?? t.mint.slice(0, 6)}: partial list.`);
          } catch (e) {
            if (e instanceof LargeHolderScanRefusedError || e instanceof TargetMintRefusedError) {
              partial.push(`Holder scan skipped: ${e.message}`);
              break;
            }
            if (isAuth(e)) {
              aborted = true;
              const message = "Provider rejected the API key (401/403). Check HELIUS_API_KEY. Run aborted.";
              errors.push({ source: kind, code: "auth_error", message });
              stat.outcome = "failed";
              break;
            }
            const message = sanitizeError(e);
            errors.push({ source: kind, code: "source_failed", message });
            stat.outcome = "failed";
            break;
          }
        }
      } finally {
        stat.apiCalls = l.used;
        apiCalls += l.used;
        await l.release();
        stats.push(stat);
      }
    }
  } catch (e) {
    // Unexpected failure (storage etc.): the run is closed as failed, never left 'running'.
    errors.push({ code: "run_failed", message: sanitizeError(e) });
    aborted = true;
  }

  const status = finalRunStatus(stats, errors, partial, aborted);
  const finished = await discovery.finishRun(run.id, { status, sourceStats: stats, apiCalls, errors, partialReasons: partial, now: now().toISOString() });
  return { refused: null, run: finished };
}

// ---------------------------------------------------------------------------------------------------------------------

export interface TickDeps {
  wallets: WalletRepository;
  discovery: DiscoveryRepository;
  provider?: (DiscoveryProvider & TradeHistoryProvider) | null;
}

export interface TickOptions {
  dailyCap: number;
  automationShare: number;
  /** SMIA_CANDIDATE_MAX_PAGES. */
  candidateMaxPages: number;
  dataMode: "live" | "demo";
  now?: () => Date;
  max?: number;
  timeBudgetMs?: number;
}

export type TickStatus = "disabled" | "paused" | "busy" | "ran";
export interface TickResult {
  status: TickStatus;
  run?: DiscoveryRunRecord;
  /** Null when the queue step did not run (no provider, no budget, paused). */
  queue?: ProcessQueueSummary | null;
  /** Why the queue step was skipped. */
  queueSkipped?: string;
}

/**
 * One scheduled tick: (enabled and not paused) -> runDiscovery -> time-boxed processQueue.
 * While disabled or paused it returns immediately and makes NO provider call.
 */
export async function runTick(deps: TickDeps, opts: TickOptions): Promise<TickResult> {
  const now = opts.now ?? (() => new Date());
  const settings = await deps.discovery.getSettings();
  if (!settings.enabled) return { status: "disabled" };
  if (settings.pausedAt) return { status: "paused" };

  const res = await runDiscovery(deps, { trigger: "tick", actor: "system:tick", dailyCap: opts.dailyCap, automationShare: opts.automationShare, dataMode: opts.dataMode, now });
  if (res.refused !== null) return { status: res.refused === "locked" ? "busy" : "paused" };
  const run = res.run;

  const out: TickResult = { status: "ran", run, queue: null };
  if (!deps.provider || opts.dataMode !== "live") {
    out.queueSkipped = opts.dataMode === "demo" ? "Demo mode: investigation needs live trade history." : "HELIUS_API_KEY is not configured.";
    return out;
  }
  if (run.errors.some((e) => e.code === "auth_error")) {
    out.queueSkipped = "Provider rejected the API key; queue not processed.";
    return out;
  }
  const max = opts.max ?? PROCESS_QUEUE_DEFAULTS.max;
  const l = await leaseBudget(deps.wallets, {
    provider: deps.provider.id,
    day: utcDay(now()),
    calls: max * Math.max(1, opts.candidateMaxPages),
    dailyCap: opts.dailyCap,
    automationShare: opts.automationShare,
  });
  if (l.granted === 0) {
    out.queueSkipped = "Daily API budget (or automation share) exhausted; candidates stay queued.";
    return out;
  }
  try {
    out.queue = await processQueue(
      { wallets: l.wallets(deps.wallets), discovery: deps.discovery, provider: deps.provider },
      {
        maxPages: opts.candidateMaxPages,
        dailyCap: l.granted,
        max,
        timeBudgetMs: opts.timeBudgetMs ?? PROCESS_QUEUE_DEFAULTS.timeBudgetMs,
        actor: "worker:tick",
        now,
        shouldStop: async () => Boolean((await deps.discovery.getSettings()).pausedAt),
      },
    );
  } finally {
    await l.release();
  }
  return out;
}
