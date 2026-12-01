import { readSnapshot, shortAddress, type CandidateRecord, type CandidateStatus, type DiscoveryEvent, type MetricsSnapshot, type WalletDetail } from "@smia/shared";

/**
 * View-model for the read-only candidate list (M4.9b). Pure: no I/O, so labels and wording are unit-tested.
 * Wording rules (AGENTS.md / D4 / D6): priority is a processing order, never a score; `qualified` is a preliminary
 * screen only; the phrase "smart money" never appears in a candidate row.
 */

export const PRIORITY_LABEL = "processing order only";
export const QUALIFIED_LABEL = "Preliminary screen passed — not a score (M5)";
export const MAX_REASON_CHARS = 160;
export const MAX_SOURCES_SHOWN = 2;

export type CandidateTone = "neutral" | "good" | "warn" | "bad" | "info" | "accent";

export interface CandidateStatusView {
  text: string;
  tone: CandidateTone;
  /** Extra explanation shown as a tooltip / sub-line. */
  note: string | null;
}

const STATUS_VIEW: Record<CandidateStatus, CandidateStatusView> = {
  new: { text: "new", tone: "info", note: null },
  queued: { text: "queued", tone: "accent", note: null },
  investigating: { text: "investigating", tone: "accent", note: null },
  qualified: { text: "qualified", tone: "good", note: QUALIFIED_LABEL },
  rejected: { text: "rejected", tone: "warn", note: null },
  archived: { text: "archived", tone: "neutral", note: null },
};

export function candidateStatusView(status: CandidateStatus): CandidateStatusView {
  return STATUS_VIEW[status];
}

/** "Priority 72 — processing order only" (the label is part of the text, so it can never be shown bare). */
export function priorityText(priority: number): string {
  return `Priority ${Math.round(priority)} — ${PRIORITY_LABEL}`;
}

/** Tooltip: the stored components, sorted by name, with the version. Explains the order; never a score. */
export function priorityTitle(priority: number, version: string | null, components: Record<string, number>): string {
  const parts = Object.entries(components)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k} ${v >= 0 ? "+" : ""}${Math.round(v * 100) / 100}`);
  return `Processing order only, not a score${version ? ` (${version})` : ""}.${parts.length ? ` Components: ${parts.join(", ")}.` : ""}`;
}

export function truncateReason(text: string | null | undefined, max = MAX_REASON_CHARS): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

/** Distinct sources in first-seen order. */
export function distinctSources(events: readonly DiscoveryEvent[]): string[] {
  const sorted = [...events].sort((a, b) => a.seenAt.localeCompare(b.seenAt));
  return [...new Set(sorted.map((e) => e.source))];
}

// ---- M4.9d: stored preliminary metrics, coverage, reason notes, rejected groups ----------------------------------------------

export const NOT_INVESTIGATED_TEXT = "Not investigated yet — no stored metrics.";
export const UNREADABLE_METRICS_TEXT = "Stored metrics could not be read.";
export const PARTIAL_HINT = "History PARTIAL: older activity may exist, so these counts can understate real activity.";
export const COMPLETE_HINT = "History complete within the provider's data.";

export type CoverageLabel = "COMPLETE" | "PARTIAL";
export const coverageLabel = (historyComplete: boolean): CoverageLabel => (historyComplete ? "COMPLETE" : "PARTIAL");

export type MetricsView =
  | { state: "none"; text: string }
  | { state: "unreadable"; text: string }
  | {
      state: "stored";
      swaps: number;
      tokens: number;
      activeDays: number;
      coverage: CoverageLabel;
      coverageHint: string;
      pagesFetched: number | null;
      capturedAt: string;
      source: string;
    };

/**
 * Latest stored snapshot only (no provider call). No snapshot -> an explicit "not investigated" state, never invented
 * numbers. A snapshot that does not look like M2 metrics is "unreadable", also without numbers.
 */
export function toMetricsView(snapshot: Pick<MetricsSnapshot, "metrics" | "coverage" | "capturedAt" | "source"> | undefined | null): MetricsView {
  if (!snapshot) return { state: "none", text: NOT_INVESTIGATED_TEXT };
  const r = readSnapshot(snapshot);
  if (!r) return { state: "unreadable", text: UNREADABLE_METRICS_TEXT };
  return {
    state: "stored",
    swaps: r.totalSwaps,
    tokens: r.distinctTokens,
    activeDays: r.activeDays,
    coverage: coverageLabel(r.historyComplete),
    coverageHint: r.historyComplete ? COMPLETE_HINT : PARTIAL_HINT,
    pagesFetched: r.pagesFetched ?? null,
    capturedAt: snapshot.capturedAt,
    source: snapshot.source,
  };
}

/** Plain-language note for reason codes people tend to misread (D5, M4.7). */
export function reasonNote(code: string | null): string | null {
  switch (code) {
    case "insufficient_observed_data":
      return "Does not mean the wallet is weak: the observed history was partial. Requeue to check again with more history pages.";
    case "retry_exhausted":
      return "Provider or network errors used up every retry. This is not a judgement of the wallet — requeue to try again.";
    case "no_trade_history":
      return "No swap history was found for this wallet.";
    default:
      return null;
  }
}

export const RETRY_EXHAUSTED = "retry_exhausted";

export interface RejectedGroup<T extends { reasonCode: string | null }> {
  /** The reason code, or "unspecified" when none is stored. */
  code: string;
  /** retry_exhausted is its own section (D5). */
  separate: boolean;
  rows: T[];
}

/** Groups rejected rows by reason code: `retry_exhausted` first, then larger groups, then by code. */
export function groupRejected<T extends { reasonCode: string | null }>(rows: readonly T[]): RejectedGroup<T>[] {
  const map = new Map<string, T[]>();
  for (const r of rows) {
    const code = r.reasonCode ?? "unspecified";
    map.set(code, [...(map.get(code) ?? []), r]);
  }
  return [...map.entries()]
    .map(([code, list]) => ({ code, separate: code === RETRY_EXHAUSTED, rows: list }))
    .sort((a, b) => Number(b.separate) - Number(a.separate) || b.rows.length - a.rows.length || a.code.localeCompare(b.code));
}

export interface CandidateRow {
  id: string;
  walletId: string;
  address: string | null;
  addressShort: string;
  synthetic: boolean;
  watchlisted: boolean;
  status: CandidateStatus;
  statusView: CandidateStatusView;
  reasonCode: string | null;
  /** The candidate's own decision reason (qualified / rejected) when present, else the first discovery reason. */
  reason: string;
  /** Whether `reason` is the screen / rejection reason (true) or the discovery reason (false). */
  reasonIsDecision: boolean;
  /** Extra explanation for the reason code, if any. */
  reasonNote: string | null;
  metrics: MetricsView;
  /** First sources, then the total number of distinct sources. */
  sources: string[];
  sourceCount: number;
  moreSources: number;
  priority: number;
  priorityText: string;
  priorityTitle: string;
  updatedAt: string;
}

export function toCandidateRow(c: CandidateRecord, wallet: WalletDetail | null): CandidateRow {
  const events = wallet?.provenance ?? [];
  const all = distinctSources(events);
  const decision = truncateReason(c.reason);
  const discovery = truncateReason([...events].sort((a, b) => a.seenAt.localeCompare(b.seenAt))[0]?.reason);
  const reason = decision || discovery;
  return {
    id: c.id,
    walletId: c.walletId,
    address: wallet?.address ?? null,
    addressShort: wallet ? shortAddress(wallet.address, 5, 5) : "(wallet unavailable)",
    synthetic: wallet?.isSynthetic ?? false,
    watchlisted: wallet?.isWatchlisted ?? false,
    status: c.status,
    statusView: candidateStatusView(c.status),
    reasonCode: c.reasonCode,
    reason: reason || "No reason stored",
    reasonIsDecision: Boolean(decision),
    reasonNote: reasonNote(c.reasonCode),
    metrics: toMetricsView(wallet?.metricsSnapshots?.[0]),
    sources: all.slice(0, MAX_SOURCES_SHOWN),
    sourceCount: all.length,
    moreSources: Math.max(0, all.length - MAX_SOURCES_SHOWN),
    priority: c.priority,
    priorityText: priorityText(c.priority),
    priorityTitle: priorityTitle(c.priority, c.priorityVersion, c.priorityComponents),
    updatedAt: c.updatedAt,
  };
}

export interface CandidateEmptyView {
  title: string;
  body: string;
}

/** Empty state; tells a filtered-empty list apart from an empty queue. */
export function candidateEmptyView(filtered: boolean): CandidateEmptyView {
  return filtered
    ? { title: "No candidates match", body: "Change or reset the filters. Candidates appear here after a discovery source or a seed list has produced them." }
    : { title: "No candidates yet", body: "Run a discovery source or import a seed list on the Radar page. Every candidate is listed here with its reason and source." };
}

export interface CandidateHrefQuery {
  status?: string;
  source?: string;
  token?: string;
  sort?: string;
  page?: number;
}

/** Link builder for pagination / reset; defaults are omitted so URLs stay short. */
export function candidateHref(base: string, q: CandidateHrefQuery, patch: CandidateHrefQuery = {}): string {
  const m = { ...q, ...patch };
  const sp = new URLSearchParams();
  if (m.status) sp.set("status", m.status);
  if (m.source) sp.set("source", m.source);
  if (m.token) sp.set("token", m.token);
  if (m.sort && m.sort !== "priority") sp.set("sort", m.sort);
  if (m.page && m.page > 1) sp.set("page", String(m.page));
  const s = sp.toString();
  return s ? `${base}?${s}` : base;
}
