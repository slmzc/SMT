import { PRE_WALLET_REJECTION_CODES, type DiscoveryAuditEntry, type DiscoveryRunRecord, type PreWalletRejectionCode, type RunStatus, type SourceRunStat } from "@smia/shared";

/** View-models for /radar/history (M4.9g). Pure; only fields that exist on the stored records are used. */

export const HISTORY_RUNS_LIMIT = 50;
export const HISTORY_REJECTIONS_LIMIT = 100;
export const HISTORY_AUDIT_LIMIT = 30;

export interface RejectionFilter {
  reasonCode?: PreWalletRejectionCode;
}

/** Lenient: an unknown reason code is dropped (no filter), never thrown. */
export function parseRejectionFilter(params: Record<string, string | string[] | undefined>): RejectionFilter {
  const v = params.reason;
  const one = (Array.isArray(v) ? v[0] : v)?.trim();
  return one && (PRE_WALLET_REJECTION_CODES as readonly string[]).includes(one) ? { reasonCode: one as PreWalletRejectionCode } : {};
}

export type Tone = "neutral" | "good" | "warn" | "bad" | "info" | "accent";
export const RUN_STATUS_TONE: Record<RunStatus, Tone> = { complete: "good", partial: "warn", failed: "bad", running: "info" };
export const OUTCOME_TONE: Record<string, Tone> = { ran: "good", failed: "bad" };

export function durationText(startedAt: string, finishedAt: string | null): string {
  if (!finishedAt) return "—";
  const ms = Date.parse(finishedAt) - Date.parse(startedAt);
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

export interface RunSourceRow {
  source: string;
  outcome: string;
  tone: Tone;
  candidates: number;
  created: number;
  duplicate: number;
  rejected: number;
  dropped: number;
  apiCalls: number;
  note: string | null;
}

export interface RunRow {
  id: string;
  trigger: string;
  status: RunStatus;
  tone: Tone;
  actor: string;
  startedAt: string;
  /** null while running (or if the run was never closed). */
  finishedAt: string | null;
  finishedText: string;
  duration: string;
  apiCalls: number;
  sources: RunSourceRow[];
  totals: { created: number; duplicate: number; rejected: number };
  /** partial reasons, then error messages (each with its source / code). */
  problems: string[];
}

const num = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : 0);

function sourceRow(s: SourceRunStat): RunSourceRow {
  return {
    source: s.source,
    outcome: s.outcome,
    tone: OUTCOME_TONE[s.outcome] ?? "neutral",
    candidates: num(s.candidates),
    created: num(s.created),
    duplicate: num(s.alreadyKnown),
    rejected: num(s.rejected),
    dropped: num(s.dropped),
    apiCalls: num(s.apiCalls),
    note: s.note ?? null,
  };
}

export function toRunRow(r: DiscoveryRunRecord): RunRow {
  const sources = (r.sourceStats ?? []).map(sourceRow);
  return {
    id: r.id,
    trigger: r.trigger,
    status: r.status,
    tone: RUN_STATUS_TONE[r.status] ?? "neutral",
    actor: r.actor,
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
    finishedText: r.finishedAt ?? (r.status === "running" ? "running…" : "—"),
    duration: durationText(r.startedAt, r.finishedAt),
    apiCalls: num(r.apiCalls),
    sources,
    totals: sources.reduce((t, s) => ({ created: t.created + s.created, duplicate: t.duplicate + s.duplicate, rejected: t.rejected + s.rejected }), { created: 0, duplicate: 0, rejected: 0 }),
    problems: [...(r.partialReasons ?? []), ...(r.errors ?? []).map((e) => `${e.source ? `${e.source}: ` : ""}${e.code} — ${e.message}`)],
  };
}

export interface AuditRow {
  at: string;
  actor: string;
  action: string;
  detail: string;
}

export function toAuditRow(a: DiscoveryAuditEntry, max = 200): AuditRow {
  let detail = "";
  try {
    detail = JSON.stringify(a.detail ?? {});
  } catch {
    detail = "";
  }
  if (detail === "{}") detail = "";
  return { at: a.at, actor: a.actor, action: a.action, detail: detail.length > max ? `${detail.slice(0, max - 1)}…` : detail };
}
