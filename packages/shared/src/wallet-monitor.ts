import type { QuoteKind } from "./analytics";
import { normalizeHeliusBatch } from "./helius-normalize";
import { ProviderError, type TradeHistoryProvider } from "./providers";
import type { WalletRepository } from "./repository";
import type { LifecycleState, WalletLifecycleRepository } from "./wallet-lifecycle";

/**
 * SMR-M12 — bounded live monitoring of Qualified / Elite wallets (research and alerting input only: NO trade execution).
 *
 * Model: a scheduled poll (no persistent process). Each run picks the wallets that are DUE (tier interval elapsed, not muted,
 * not suspended, not backing off), fetches ONE bounded page of recent swaps per wallet, converts new swaps into buy/sell
 * activity events and stores them deduplicated. Everything is bounded: wallets per run, pages per wallet, events per wallet,
 * and a daily provider budget (reserved before every call).
 *
 * Honest limits (see docs/monitoring.md):
 *  - Polling, not streaming: an event is seen up to one interval after it happened (`detectedAt` vs `blockTime` shows the delay).
 *  - A single page per poll can miss activity when a wallet trades more than a page between polls; that is recorded as a GAP, never hidden.
 *  - Only successful swaps the normalizer can interpret become events; transfers are NOT buys or sells.
 *  - Provider response shapes are fixture-tested only (same assumption as the rest of the Helius adapter).
 */

// ---- tiers ----------------------------------------------------------------------------------------------------------------

export const MONITOR_TIERS = ["priority", "standard", "low"] as const;
export type MonitorTier = (typeof MONITOR_TIERS)[number];

export const MONITOR_TIER_LABELS: Readonly<Record<MonitorTier, string>> = { priority: "Priority (Elite)", standard: "Standard (Qualified)", low: "Low (Emerging / Watch)" };

const TIER_RANK: Readonly<Record<MonitorTier, number>> = { priority: 0, standard: 1, low: 2 };

/** Elite = priority, Qualified = standard, Emerging/Watch = low (only when enabled). Every other state is never monitored. */
export function monitorTierFor(state: LifecycleState): MonitorTier | null {
  if (state === "elite") return "priority";
  if (state === "qualified") return "standard";
  if (state === "emerging" || state === "watch") return "low";
  return null;
}

export function lifecycleStatesFor(cfg: Pick<MonitorConfig, "lowTierEnabled">): LifecycleState[] {
  return cfg.lowTierEnabled ? ["elite", "qualified", "emerging", "watch"] : ["elite", "qualified"];
}

// ---- config ---------------------------------------------------------------------------------------------------------------

export interface MonitorConfig {
  /** Minutes between polls of a wallet, per tier. */
  intervalMinutes: Record<MonitorTier, number>;
  /** Emerging / Watch wallets are monitored only when true (default false: the budget goes to Qualified / Elite first). */
  lowTierEnabled: boolean;
  /** Most wallets polled in one run. */
  maxWalletsPerRun: number;
  /** Provider pages (100 swaps each) fetched per wallet per poll. */
  maxPagesPerWallet: number;
  /** Most new events stored per wallet per poll; more than this is recorded as a gap. */
  maxEventsPerWalletPerRun: number;
  /** After this many failed polls in a row the wallet is SUSPENDED until a person retries it. */
  maxConsecutiveFailures: number;
  backoffBaseMinutes: number;
  backoffMaxMinutes: number;
  /** Swaps this many minutes older than the watermark are re-read, so late-indexed transactions are not lost (dedupe makes this safe). */
  overlapMinutes: number;
}

export const DEFAULT_MONITOR_CONFIG: Readonly<MonitorConfig> = {
  intervalMinutes: { priority: 5, standard: 15, low: 360 },
  lowTierEnabled: false,
  maxWalletsPerRun: 10,
  maxPagesPerWallet: 1,
  maxEventsPerWalletPerRun: 200,
  maxConsecutiveFailures: 5,
  backoffBaseMinutes: 5,
  backoffMaxMinutes: 360,
  overlapMinutes: 30,
};

export class MonitorConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MonitorConfigError";
  }
}

const intIn = (v: number, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;

export function validateMonitorConfig(cfg: MonitorConfig): MonitorConfig {
  const { intervalMinutes: i } = cfg;
  for (const t of MONITOR_TIERS) if (!intIn(i[t], 1, 10_080)) throw new MonitorConfigError(`Interval for ${t} must be a whole number of minutes between 1 and 10080`);
  if (!(i.priority <= i.standard && i.standard <= i.low)) throw new MonitorConfigError("Intervals must not get shorter for lower tiers (priority <= standard <= low)");
  if (!intIn(cfg.maxWalletsPerRun, 1, 100)) throw new MonitorConfigError("maxWalletsPerRun must be 1-100");
  if (!intIn(cfg.maxPagesPerWallet, 1, 3)) throw new MonitorConfigError("maxPagesPerWallet must be 1-3");
  if (!intIn(cfg.maxEventsPerWalletPerRun, 1, 1000)) throw new MonitorConfigError("maxEventsPerWalletPerRun must be 1-1000");
  if (!intIn(cfg.maxConsecutiveFailures, 1, 20)) throw new MonitorConfigError("maxConsecutiveFailures must be 1-20");
  if (!intIn(cfg.backoffBaseMinutes, 1, 1440) || !intIn(cfg.backoffMaxMinutes, 1, 10_080) || cfg.backoffBaseMinutes > cfg.backoffMaxMinutes) {
    throw new MonitorConfigError("Backoff must satisfy 1 <= base <= max (minutes)");
  }
  if (!intIn(cfg.overlapMinutes, 0, 1440)) throw new MonitorConfigError("overlapMinutes must be 0-1440");
  return cfg;
}

/** Merges a partial override into the defaults and validates the result. */
export function resolveMonitorConfig(partial: Partial<Omit<MonitorConfig, "intervalMinutes">> & { intervalMinutes?: Partial<Record<MonitorTier, number>> } = {}): MonitorConfig {
  return validateMonitorConfig({
    ...DEFAULT_MONITOR_CONFIG,
    ...partial,
    intervalMinutes: { ...DEFAULT_MONITOR_CONFIG.intervalMinutes, ...(partial.intervalMinutes ?? {}) },
  });
}

// ---- records --------------------------------------------------------------------------------------------------------------

export interface MonitorState {
  walletId: string;
  tier: MonitorTier;
  /** Monitoring starts here: swaps before this moment are history, never "live activity". */
  enrolledAt: string;
  /** Newest swap time seen so far. */
  watermarkAt: string;
  lastPolledAt: string | null;
  lastSuccessAt: string | null;
  lastEventAt: string | null;
  consecutiveFailures: number;
  lastError: string | null;
  /** Backoff after a failure; null = follow the tier interval. */
  nextPollAt: string | null;
  /** Too many failures in a row: not polled again until a person retries. */
  suspended: boolean;
  /** User control: skip this wallet. */
  muted: boolean;
  gapCount: number;
  lastGapAt: string | null;
  updatedAt: string;
}

export interface WalletActivityEvent {
  id: string;
  walletId: string;
  chain: "solana";
  walletAddress: string;
  signature: string;
  tokenMint: string;
  side: "buy" | "sell";
  blockTime: string;
  tokenAmount: number;
  quoteMint: string;
  quoteAmount: number;
  quoteKind: QuoteKind;
  source: string;
  tier: MonitorTier;
  detectedAt: string;
}
export type NewActivityEvent = Omit<WalletActivityEvent, "id">;

export interface MonitorControl {
  /** Monitoring runs only when false. The default is PAUSED so a new deployment never spends provider calls unasked. */
  paused: boolean;
  note: string | null;
  updatedAt: string | null;
}

export type MonitorRunStatus = "running" | "ok" | "idle" | "partial" | "budget_exhausted" | "rate_limited" | "error";
export interface MonitorRunRecord {
  id: string;
  trigger: "tick" | "manual";
  status: MonitorRunStatus;
  startedAt: string;
  finishedAt: string | null;
  walletsDue: number;
  walletsPolled: number;
  walletsEnrolled: number;
  newEvents: number;
  gaps: number;
  failures: number;
  callsUsed: number;
  stoppedReason: string | null;
}
export type MonitorRunSummary = Omit<MonitorRunRecord, "id" | "startedAt" | "trigger">;

export interface WalletMonitorRepository {
  getControl(): Promise<MonitorControl>;
  setControl(paused: boolean, note: string | null): Promise<MonitorControl>;
  getStates(walletIds: readonly string[]): Promise<MonitorState[]>;
  /** Newest-updated first; used by the status view. */
  listStates(limit?: number): Promise<MonitorState[]>;
  saveState(state: MonitorState): Promise<void>;
  /** Unique per (wallet, signature, token, side): a repeated event is stored once. Returns how many were NEW. */
  insertEvents(events: readonly NewActivityEvent[]): Promise<{ inserted: number }>;
  listEvents(query?: { walletId?: string; side?: "buy" | "sell"; limit?: number }): Promise<WalletActivityEvent[]>;
  startRun(run: { trigger: "tick" | "manual"; startedAt: string }): Promise<string>;
  finishRun(id: string, summary: MonitorRunSummary): Promise<void>;
  listRuns(limit?: number): Promise<MonitorRunRecord[]>;
}

export const eventKey = (e: Pick<NewActivityEvent, "walletId" | "signature" | "tokenMint" | "side">) => `${e.walletId}|${e.signature}|${e.tokenMint}|${e.side}`;

// ---- pure rules -----------------------------------------------------------------------------------------------------------

const MIN = 60_000;

export function backoffMinutes(failures: number, cfg: Pick<MonitorConfig, "backoffBaseMinutes" | "backoffMaxMinutes">): number {
  const f = Math.max(1, Math.floor(failures));
  return Math.min(cfg.backoffMaxMinutes, cfg.backoffBaseMinutes * 2 ** Math.min(f - 1, 20));
}

export function isWalletPollDue(state: MonitorState | null, tier: MonitorTier, cfg: Pick<MonitorConfig, "intervalMinutes">, now: Date): boolean {
  if (!state) return true; // not enrolled yet: the run enrolls it (no provider call)
  if (state.muted || state.suspended) return false;
  if (state.nextPollAt && now.getTime() < Date.parse(state.nextPollAt)) return false;
  if (!state.lastPolledAt) return true;
  return now.getTime() - Date.parse(state.lastPolledAt) >= cfg.intervalMinutes[tier] * MIN;
}

export interface MonitorCandidate {
  walletId: string;
  /** null = followed by a person without any lifecycle state. */
  lifecycle: LifecycleState | null;
  /** Followed by a person: monitored whatever its lifecycle state is, at least at the standard interval. */
  followed?: boolean;
}

/** Due wallets, priority tier first, then the longest-unpolled; never more than `maxWalletsPerRun`. */
export function selectDueWallets(candidates: readonly MonitorCandidate[], states: ReadonlyMap<string, MonitorState>, cfg: MonitorConfig, now: Date): Array<MonitorCandidate & { tier: MonitorTier }> {
  const due: Array<MonitorCandidate & { tier: MonitorTier }> = [];
  for (const c of candidates) {
    let tier = c.lifecycle ? monitorTierFor(c.lifecycle) : null;
    if (c.followed && tier !== "priority") tier = "standard";
    if (!tier) continue;
    if (tier === "low" && !cfg.lowTierEnabled) continue;
    if (isWalletPollDue(states.get(c.walletId) ?? null, tier, cfg, now)) due.push({ ...c, tier });
  }
  due.sort((a, b) => {
    if (TIER_RANK[a.tier] !== TIER_RANK[b.tier]) return TIER_RANK[a.tier] - TIER_RANK[b.tier];
    const pa = states.get(a.walletId)?.lastPolledAt ?? "";
    const pb = states.get(b.walletId)?.lastPolledAt ?? "";
    return pa.localeCompare(pb) || a.walletId.localeCompare(b.walletId);
  });
  return due.slice(0, cfg.maxWalletsPerRun);
}

export interface DetectInput {
  wallet: { id: string; address: string };
  state: Pick<MonitorState, "enrolledAt" | "watermarkAt">;
  tier: MonitorTier;
  /** Raw provider transactions (newest first). */
  transactions: readonly unknown[];
  reachedEnd: boolean;
  now: Date;
  cfg: Pick<MonitorConfig, "overlapMinutes" | "maxEventsPerWalletPerRun">;
}

export interface DetectResult {
  events: NewActivityEvent[];
  newWatermarkAt: string;
  /** Activity may have been missed between the watermark and the oldest transaction that was fetched (or events were truncated). */
  gap: boolean;
  parsed: number;
  ignored: number;
  unparsed: number;
  beforeWindow: number;
  truncated: number;
}

function rawTimestampMs(tx: unknown): number | null {
  if (typeof tx !== "object" || tx === null) return null;
  const ts = Number((tx as Record<string, unknown>).timestamp);
  return Number.isFinite(ts) && ts > 0 ? ts * 1000 : null;
}

/** Turns one provider page into NEW activity events. Pure: the same input always gives the same output. */
export function detectActivity(input: DetectInput): DetectResult {
  const { wallet, state, tier, transactions, reachedEnd, now, cfg } = input;
  const watermarkMs = Date.parse(state.watermarkAt);
  const enrolledMs = Date.parse(state.enrolledAt);
  const lowerBound = Math.max(enrolledMs, watermarkMs - cfg.overlapMinutes * MIN);

  const norm = normalizeHeliusBatch(transactions, wallet.address);
  const stamps = transactions.map(rawTimestampMs).filter((x): x is number => x !== null);
  const newestMs = stamps.length ? Math.max(...stamps) : null;
  const oldestMs = stamps.length ? Math.min(...stamps) : null;

  let beforeWindow = 0;
  const inWindow = norm.trades.filter((t) => {
    const ok = Date.parse(t.blockTime) >= lowerBound;
    if (!ok) beforeWindow += 1;
    return ok;
  });
  // newest first, deterministic tie-break by signature, so truncation always keeps the same events
  inWindow.sort((a, b) => b.blockTime.localeCompare(a.blockTime) || a.signature.localeCompare(b.signature) || a.side.localeCompare(b.side));
  const kept = inWindow.slice(0, cfg.maxEventsPerWalletPerRun);
  const truncated = inWindow.length - kept.length;

  const detectedAt = now.toISOString();
  const events: NewActivityEvent[] = kept.map((t) => ({
    walletId: wallet.id, chain: "solana", walletAddress: wallet.address, signature: t.signature, tokenMint: t.tokenMint, side: t.side,
    blockTime: t.blockTime, tokenAmount: t.tokenAmount, quoteMint: t.quoteMint, quoteAmount: t.quoteAmount, quoteKind: t.quoteKind,
    source: t.source, tier, detectedAt,
  }));

  // The fetched page stops short of the watermark while older history exists: swaps in between were not seen.
  const pageMissesWatermark = !reachedEnd && oldestMs !== null && oldestMs > watermarkMs;
  const nextMs = Math.max(watermarkMs, newestMs ?? watermarkMs);
  return {
    events,
    newWatermarkAt: new Date(nextMs).toISOString(),
    gap: pageMissesWatermark || truncated > 0,
    parsed: norm.parsed, ignored: norm.ignored, unparsed: norm.unparsed, beforeWindow, truncated,
  };
}

/** Seconds between the swap and the moment it was detected (polling delay). */
export function eventDelaySeconds(e: Pick<WalletActivityEvent, "blockTime" | "detectedAt">): number {
  return Math.max(0, Math.round((Date.parse(e.detectedAt) - Date.parse(e.blockTime)) / 1000));
}

const sanitizeError = (e: unknown): string => {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.replace(/api-key=[^&\s]+/gi, "api-key=***").replace(/\s+/g, " ").slice(0, 300);
};

// ---- service -------------------------------------------------------------------------------------------------------------

export interface MonitorDeps {
  monitor: WalletMonitorRepository;
  lifecycle: Pick<WalletLifecycleRepository, "listByStates">;
  wallets: Pick<WalletRepository, "getWallet">;
  provider: TradeHistoryProvider;
  /** Ids of wallets a person chose to follow. */
  followed?: () => Promise<readonly string[]>;
  /** Reserve provider calls from the daily budget; returns how many were granted (0..n). */
  reserveCalls: (calls: number) => Promise<number>;
  /** Hand back reserved calls that were not used. */
  releaseCalls?: (calls: number) => Promise<void>;
  now?: () => Date;
  config?: MonitorConfig;
}

export interface MonitorRunResult {
  ran: boolean;
  status: MonitorRunStatus | "paused";
  runId: string | null;
  walletsCandidates: number;
  walletsDue: number;
  walletsPolled: number;
  walletsEnrolled: number;
  walletsSkipped: number;
  newEvents: number;
  gaps: number;
  failures: number;
  callsUsed: number;
  stoppedReason: string | null;
}

const emptyResult = (status: MonitorRunResult["status"], ran: boolean): MonitorRunResult => ({
  ran, status, runId: null, walletsCandidates: 0, walletsDue: 0, walletsPolled: 0, walletsEnrolled: 0, walletsSkipped: 0, newEvents: 0, gaps: 0, failures: 0, callsUsed: 0, stoppedReason: null,
});

/**
 * One bounded monitoring run. Never throws for a provider problem: failures are recorded on the wallet (backoff, suspension)
 * and on the run. Provider outages and gaps are therefore always visible in the stored state.
 * `force` (a person pressed "Run now") runs even while monitoring is paused; a scheduled tick does not.
 */
export async function runMonitor(deps: MonitorDeps, opts: { trigger: "tick" | "manual"; force?: boolean }): Promise<MonitorRunResult> {
  const now = deps.now ?? (() => new Date());
  const cfg = deps.config ?? DEFAULT_MONITOR_CONFIG;
  const control = await deps.monitor.getControl();
  if (control.paused && !opts.force) return { ...emptyResult("paused", false), stoppedReason: "Monitoring is paused." };

  const startedAt = now();
  const records = await deps.lifecycle.listByStates(lifecycleStatesFor(cfg), 500);
  const followed = new Set(deps.followed ? await deps.followed() : []);
  const known = new Set(records.map((r) => r.walletId));
  const candidates: MonitorCandidate[] = [
    ...records.map((r) => ({ walletId: r.walletId, lifecycle: r.state as LifecycleState | null, followed: followed.has(r.walletId) })),
    ...[...followed].filter((id) => !known.has(id)).map((walletId) => ({ walletId, lifecycle: null, followed: true })),
  ];
  const states = new Map((await deps.monitor.getStates(candidates.map((c) => c.walletId))).map((s) => [s.walletId, s] as const));
  const due = selectDueWallets(candidates, states, cfg, startedAt);

  const result: MonitorRunResult = { ...emptyResult("ok", true), walletsCandidates: candidates.length, walletsDue: due.length };
  if (due.length === 0) {
    return { ...result, status: "idle", stoppedReason: candidates.length === 0 ? "No Qualified or Elite wallets to monitor, and none followed." : "No wallet is due." };
  }
  const runId = await deps.monitor.startRun({ trigger: opts.trigger, startedAt: startedAt.toISOString() });
  result.runId = runId;
  let status: MonitorRunStatus = "ok";

  try {
    for (const item of due) {
      const t = now();
      const wallet = await deps.wallets.getWallet(item.walletId);
      if (!wallet || wallet.status !== "active" || wallet.chain !== "solana") {
        result.walletsSkipped += 1;
        continue;
      }
      const existing = states.get(item.walletId) ?? null;

      // Enrollment: monitoring starts now. No provider call is spent on history.
      if (!existing) {
        await deps.monitor.saveState({
          walletId: item.walletId, tier: item.tier, enrolledAt: t.toISOString(), watermarkAt: t.toISOString(), lastPolledAt: t.toISOString(), lastSuccessAt: null,
          lastEventAt: null, consecutiveFailures: 0, lastError: null, nextPollAt: null, suspended: false, muted: false, gapCount: 0, lastGapAt: null, updatedAt: t.toISOString(),
        });
        result.walletsEnrolled += 1;
        continue;
      }

      const wanted = cfg.maxPagesPerWallet;
      const granted = await deps.reserveCalls(wanted);
      if (granted < 1) {
        status = "budget_exhausted";
        result.stoppedReason = "The daily provider budget for automation is used up.";
        break;
      }
      const maxPages = Math.min(wanted, granted);

      let page;
      try {
        page = await deps.provider.fetchSwapHistory(wallet.address, { maxPages });
      } catch (e) {
        result.callsUsed += granted; // a failed request still counts against the budget
        const rateLimited = e instanceof ProviderError && e.status === 429;
        const failures = rateLimited ? existing.consecutiveFailures : existing.consecutiveFailures + 1;
        await deps.monitor.saveState({
          ...existing, tier: item.tier, lastPolledAt: t.toISOString(), consecutiveFailures: failures, lastError: sanitizeError(e),
          nextPollAt: new Date(t.getTime() + (rateLimited ? cfg.backoffBaseMinutes : backoffMinutes(failures, cfg)) * MIN).toISOString(),
          suspended: !rateLimited && failures >= cfg.maxConsecutiveFailures, updatedAt: t.toISOString(),
        });
        result.failures += 1;
        if (rateLimited) {
          status = "rate_limited";
          result.stoppedReason = "The provider rate-limited the request.";
          break;
        }
        status = "partial";
        continue;
      }

      const used = Math.max(1, Math.min(granted, page.pagesFetched || 1));
      result.callsUsed += used;
      if (granted > used && deps.releaseCalls) await deps.releaseCalls(granted - used).catch(() => undefined);

      // Rate limit with nothing fetched: not the wallet's fault, do not count a failure.
      if (page.rateLimited && page.transactions.length === 0) {
        await deps.monitor.saveState({ ...existing, tier: item.tier, lastPolledAt: t.toISOString(), lastError: "Provider rate limit; will retry.", nextPollAt: new Date(t.getTime() + cfg.backoffBaseMinutes * MIN).toISOString(), updatedAt: t.toISOString() });
        status = "rate_limited";
        result.stoppedReason = "The provider rate-limited the request.";
        result.failures += 1;
        break;
      }

      const detected = detectActivity({ wallet: { id: wallet.id, address: wallet.address }, state: existing, tier: item.tier, transactions: page.transactions, reachedEnd: page.reachedEnd && !page.rateLimited, now: t, cfg });
      const { inserted } = detected.events.length ? await deps.monitor.insertEvents(detected.events) : { inserted: 0 };
      const gap = detected.gap || page.rateLimited;
      await deps.monitor.saveState({
        ...existing, tier: item.tier, watermarkAt: detected.newWatermarkAt, lastPolledAt: t.toISOString(), lastSuccessAt: t.toISOString(),
        lastEventAt: inserted > 0 ? t.toISOString() : existing.lastEventAt, consecutiveFailures: 0, lastError: page.rateLimited ? "Provider rate limit during the poll; some activity may be missing." : null,
        nextPollAt: null, suspended: false, gapCount: existing.gapCount + (gap ? 1 : 0), lastGapAt: gap ? t.toISOString() : existing.lastGapAt, updatedAt: t.toISOString(),
      });
      result.walletsPolled += 1;
      result.newEvents += inserted;
      if (gap) result.gaps += 1;
      if (page.rateLimited) {
        status = "rate_limited";
        result.stoppedReason = "The provider rate-limited the request.";
        break;
      }
    }
  } catch (e) {
    status = "error";
    result.stoppedReason = sanitizeError(e);
  }

  if (status === "ok" && result.failures > 0) status = "partial";
  result.status = status;
  await deps.monitor
    .finishRun(runId, {
      status, finishedAt: now().toISOString(), walletsDue: result.walletsDue, walletsPolled: result.walletsPolled, walletsEnrolled: result.walletsEnrolled,
      newEvents: result.newEvents, gaps: result.gaps, failures: result.failures, callsUsed: result.callsUsed, stoppedReason: result.stoppedReason,
    })
    .catch(() => undefined);
  return result;
}

// ---- user controls --------------------------------------------------------------------------------------------------------

/** Mutes / unmutes one wallet. A wallet that is not enrolled yet is enrolled (monitoring would start now) in the muted state. */
export async function setWalletMuted(monitor: WalletMonitorRepository, walletId: string, muted: boolean, tier: MonitorTier, now: Date = new Date()): Promise<void> {
  const [existing] = await monitor.getStates([walletId]);
  const t = now.toISOString();
  await monitor.saveState(
    existing
      ? { ...existing, muted, updatedAt: t }
      : { walletId, tier, enrolledAt: t, watermarkAt: t, lastPolledAt: null, lastSuccessAt: null, lastEventAt: null, consecutiveFailures: 0, lastError: null, nextPollAt: null, suspended: false, muted, gapCount: 0, lastGapAt: null, updatedAt: t },
  );
}

/** Clears failures and suspension so the next run polls the wallet again. */
export async function retryWallet(monitor: WalletMonitorRepository, walletId: string, now: Date = new Date()): Promise<boolean> {
  const [existing] = await monitor.getStates([walletId]);
  if (!existing) return false;
  await monitor.saveState({ ...existing, suspended: false, consecutiveFailures: 0, lastError: null, nextPollAt: null, updatedAt: now.toISOString() });
  return true;
}

/** A wallet's health for display: suspended / failing / muted / gap / ok. */
export type MonitorHealth = "suspended" | "failing" | "muted" | "gap" | "ok";
export function monitorHealth(s: MonitorState): MonitorHealth {
  if (s.suspended) return "suspended";
  if (s.muted) return "muted";
  if (s.consecutiveFailures > 0) return "failing";
  if (s.gapCount > 0) return "gap";
  return "ok";
}

// ---- in-memory repository (demo mode and tests) ---------------------------------------------------------------------------

export class MemoryWalletMonitorRepository implements WalletMonitorRepository {
  private control: MonitorControl = { paused: true, note: null, updatedAt: null };
  private states = new Map<string, MonitorState>();
  private events = new Map<string, WalletActivityEvent>();
  private runs: MonitorRunRecord[] = [];
  private seq = 0;

  async getControl() {
    return { ...this.control };
  }
  async setControl(paused: boolean, note: string | null) {
    this.control = { paused, note, updatedAt: new Date().toISOString() };
    return { ...this.control };
  }
  async getStates(walletIds: readonly string[]) {
    return walletIds.map((id) => this.states.get(id)).filter((s): s is MonitorState => Boolean(s)).map((s) => ({ ...s }));
  }
  async listStates(limit = 200) {
    return [...this.states.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit).map((s) => ({ ...s }));
  }
  async saveState(state: MonitorState) {
    this.states.set(state.walletId, { ...state });
  }
  async insertEvents(events: readonly NewActivityEvent[]) {
    let inserted = 0;
    for (const e of events) {
      const key = eventKey(e);
      if (this.events.has(key)) continue;
      this.seq += 1;
      this.events.set(key, { ...e, id: `ev-${this.seq}` });
      inserted += 1;
    }
    return { inserted };
  }
  async listEvents(query: { walletId?: string; side?: "buy" | "sell"; limit?: number } = {}) {
    return [...this.events.values()]
      .filter((e) => (!query.walletId || e.walletId === query.walletId) && (!query.side || e.side === query.side))
      .sort((a, b) => b.blockTime.localeCompare(a.blockTime) || b.id.localeCompare(a.id, undefined, { numeric: true }))
      .slice(0, Math.min(Math.max(1, query.limit ?? 100), 500))
      .map((e) => ({ ...e }));
  }
  async startRun(run: { trigger: "tick" | "manual"; startedAt: string }) {
    this.seq += 1;
    const id = `run-${this.seq}`;
    this.runs.push({ id, trigger: run.trigger, status: "running", startedAt: run.startedAt, finishedAt: null, walletsDue: 0, walletsPolled: 0, walletsEnrolled: 0, newEvents: 0, gaps: 0, failures: 0, callsUsed: 0, stoppedReason: null });
    return id;
  }
  async finishRun(id: string, summary: MonitorRunSummary) {
    const r = this.runs.find((x) => x.id === id);
    if (r) Object.assign(r, summary);
    if (this.runs.length > 200) this.runs.splice(0, this.runs.length - 200);
  }
  async listRuns(limit = 20) {
    return [...this.runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id, undefined, { numeric: true })).slice(0, limit).map((r) => ({ ...r }));
  }
}

/**
 * Activity events from transactions the provider PUSHED to us (a webhook), for followed wallets that paid the fee.
 * Same rules as polling, so a later poll of the same swap is a duplicate and stored once.
 */
export function pushedActivity(
  transactions: readonly unknown[],
  followed: ReadonlyMap<string, { walletId: string }>,
  now: Date,
): NewActivityEvent[] {
  const detectedAt = now.toISOString();
  return transactions.flatMap((tx) => {
    const payer = typeof tx === "object" && tx !== null ? String((tx as { feePayer?: unknown }).feePayer ?? "") : "";
    const w = followed.get(payer);
    if (!w) return [];
    return normalizeHeliusBatch([tx], payer).trades.map((t): NewActivityEvent => ({
      walletId: w.walletId, chain: "solana", walletAddress: payer, signature: t.signature, tokenMint: t.tokenMint, side: t.side,
      blockTime: t.blockTime, tokenAmount: t.tokenAmount, quoteMint: t.quoteMint, quoteAmount: t.quoteAmount, quoteKind: t.quoteKind,
      source: t.source, tier: "standard", detectedAt,
    }));
  });
}
