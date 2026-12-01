import { DISCOVERY_SOURCE_KINDS, resolveSourceConfig, SourceConfigError, type DiscoverySourceKind } from "./source-config";

/** M4.8: discovery runs, automation settings and audit records (table `discovery_runs`, `discovery_settings` from 0007). */

export type RunTrigger = "manual" | "tick";
export type RunStatus = "running" | "complete" | "partial" | "failed";

export type SourceRunOutcome =
  | "ran"
  | "skipped_disabled"
  | "skipped_cadence"
  | "skipped_unavailable"
  | "skipped_budget"
  | "skipped_no_targets"
  | "skipped_no_provider"
  | "failed";

/** Per-source result stored (JSON) on the run. Counts only; never a claim about candidate quality. */
export interface SourceRunStat {
  source: string;
  outcome: SourceRunOutcome;
  /** Raw candidates the adapter produced (after its own per-run cap). */
  candidates: number;
  created: number;
  alreadyKnown: number;
  /** invalid + known entity + no evidence + isolation. */
  rejected: number;
  dropped: number;
  apiCalls: number;
  note?: string;
}

export interface RunError {
  source?: string;
  code: string;
  message: string;
}

export interface DiscoveryRunRecord {
  id: string;
  trigger: RunTrigger;
  status: RunStatus;
  actor: string;
  startedAt: string;
  finishedAt: string | null;
  sourceStats: SourceRunStat[];
  apiCalls: number;
  errors: RunError[];
  partialReasons: string[];
}

export interface FinishRunPatch {
  status: Exclude<RunStatus, "running">;
  sourceStats: SourceRunStat[];
  apiCalls: number;
  errors: RunError[];
  partialReasons: string[];
  now?: string;
}

export interface DiscoverySettings {
  /** Automation (tick) on/off. Default false. */
  enabled: boolean;
  /** Emergency stop. While set: tick returns immediately, manual runs are refused, a running run stops between sources. */
  pausedAt: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  /** Saved qual-1 overrides (M4.9i). Empty = built-in defaults. Only affects candidates processed AFTER the change. */
  qualification: Record<string, number>;
}

export const DEFAULT_DISCOVERY_SETTINGS: DiscoverySettings = { enabled: false, pausedAt: null, updatedAt: null, updatedBy: null, qualification: {} };

export interface SettingsPatch {
  enabled?: boolean;
  /** true = set paused_at (emergency stop), false = clear it (resume). */
  paused?: boolean;
  /** Replaces the saved qual-1 rules (validated with parseQualificationRules; audited as `discovery.qualification.config`). */
  qualification?: Record<string, unknown>;
}

export interface DiscoveryAuditEntry {
  at: string;
  actor: string;
  action: string;
  detail: Record<string, unknown>;
}

export interface SourcePatch {
  enabled?: boolean;
  /** Replaces the stored config. Validated against sourceConfigSchema + the kind's hard maxima. */
  config?: Record<string, unknown>;
}

/** Run lock timeout (plan: 15 minutes). A `running` run older than this is closed as failed (stale_lock). */
export const RUN_STALE_LOCK_SECONDS = 900;

/** Source ids are either a registered kind ("early-buyers") or "seed:<slug>". Returns the kind, or null if unknown. */
export function sourceKindFromId(id: string): DiscoverySourceKind | null {
  const kind = id.startsWith("seed:") ? "seed" : id;
  return (DISCOVERY_SOURCE_KINDS as readonly string[]).includes(kind) ? (kind as DiscoverySourceKind) : null;
}

export class UnknownSourceError extends Error {
  constructor(id: string) {
    super(`Unknown discovery source: ${id}`);
    this.name = "UnknownSourceError";
  }
}

/** Throws UnknownSourceError / SourceConfigError (names the bad field; never echoes secrets). */
export function validateSourcePatch(id: string, patch: SourcePatch): void {
  const kind = sourceKindFromId(id);
  if (!kind) throw new UnknownSourceError(id);
  if (patch.config !== undefined) resolveSourceConfig(kind, patch.config);
  if (patch.enabled !== undefined && typeof patch.enabled !== "boolean") throw new SourceConfigError(`Invalid patch for "${id}": enabled must be true or false`);
}

/** Pure: how a run's final status follows from what happened. */
export function finalRunStatus(stats: readonly SourceRunStat[], errors: readonly RunError[], partialReasons: readonly string[], aborted: boolean): Exclude<RunStatus, "running"> {
  const ran = stats.some((s) => s.outcome === "ran");
  if (aborted && !ran) return "failed";
  if (errors.length || partialReasons.length || stats.some((s) => s.outcome === "failed" || s.outcome === "skipped_budget")) return ran ? "partial" : "failed";
  return "complete";
}

/** Most recent time a source actually ran, from newest-first runs (cadence). */
export function lastSourceRunAt(runs: readonly DiscoveryRunRecord[], source: string): string | null {
  for (const r of runs) {
    if (r.status === "running") continue;
    const s = r.sourceStats.find((x) => x.source === source && x.outcome === "ran");
    if (s) return r.startedAt;
  }
  return null;
}

/** Pure cadence check: is the source due again? */
export function isDue(lastRanAt: string | null, minIntervalMinutes: number, now: Date): boolean {
  if (!lastRanAt) return true;
  return now.getTime() - Date.parse(lastRanAt) >= minIntervalMinutes * 60_000;
}
