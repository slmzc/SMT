/**
 * SMR 2.0 roadmap tracker (spec: "SMR 2.0 Autonomous Smart Money Radar – Complete Milestones M0–M18").
 * Statuses are an honest audit of THIS repository, not an aspiration:
 *  - done     : scope and acceptance criteria are implemented and covered by tests.
 *  - partial  : implemented in part; `gap` says what is missing.
 *  - planned  : not started.
 * Nothing here has been verified against live Helius / DexScreener / Supabase (see docs/limitations.md).
 */
export type SmrStatus = "done" | "partial" | "planned";

export interface SmrMilestone {
  id: string;
  title: string;
  status: SmrStatus;
  /** Where to see it in the app (null when there is no page). */
  href: string | null;
  gap: string | null;
}

export const SMR_MILESTONES: readonly SmrMilestone[] = [
  { id: "M0", title: "Repository audit & guardrails", status: "done", href: null, gap: null },
  { id: "M1", title: "Provider abstraction, settings & budgets", status: "done", href: "/providers", gap: "Adapters (Helius RPC balances/metadata, DexScreener, known-entity labels) are fixture-tested only and unverified against live services. Health is per-process and passive (no active probe, no circuit breaker)." },
  { id: "M2", title: "Token intake (automatic + manual)", status: "done", href: "/tokens", gap: "Automatic source is DexScreener token profiles only; unverified against the live API." },
  { id: "M3", title: "Token research record & snapshots", status: "done", href: "/tokens", gap: "Holder counts are not provided by any configured source." },
  { id: "M4", title: "Token qualification, risk checks & queue", status: "done", href: "/tokens", gap: "Rules, PASS/FAIL/UNKNOWN risk checks (authorities, holder concentration, sellability proxy, unique buyers, volume quality), tiers, audit-noted override, thresholds UI and priority-first queue are built. Sellability is a proxy from 24h buy/sell counts, not a sell simulation; unique buyers are known only after extraction (rule is opt-in); unverified against live DexScreener/Helius." },
  { id: "M5", title: "Early buyer & transaction extraction", status: "done", href: "/tokens", gap: "Queue-driven, resumable extraction (saved cursor, per-run and total page limits, rate-limit/error handling) stores deduplicated early-buyer observations with top-N/window bounds re-applied across runs, a calculated per-buy price and registry-based pool/program tagging. High-frequency tagging is a per-run heuristic; Helius response shapes and cursor paging are fixture-tested only, not verified against the live API." },
  { id: "M6", title: "Wallet profile & trade reconstruction", status: "done", href: "/wallets", gap: "Estimated PnL; unverified against live data." },
  { id: "M7", title: "Smart Money score v2 & lifecycle", status: "done", href: "/wallets", gap: "Eight weighted components with configurable weights/gates (SMR_SCORE_V2_CONFIG), single-win guard, spec lifecycle with hysteresis, score history and audit-trailed manual override. Estimated PnL inputs; unverified against live data." },
  { id: "M8", title: "Persistent wallet DB & re-evaluation", status: "done", href: "/wallets", gap: null },
  { id: "M9", title: "Reverse discovery campaigns", status: "done", href: "/campaigns", gap: "Backtracks from user-selected winner tokens (no automatic winner selection, no campaign export). Needs migration 0026; not run against live Supabase or Helius." },
  { id: "M10", title: "Relationships & cluster evidence", status: "done", href: "/clusters", gap: "Relationship tracing is bounded and configurable (depth, nodes, API calls). Clusters are evidence-filtered connected components, reproducible (stable keys, algorithm version and parameters stored) and versioned (numbered runs, newest 20 kept, run-to-run diff), with confirm/dismiss decisions that carry an audit note, are append-only and apply only to the exact member set. NOT built: an interactive graph view (list/table only) and a synchronized-entry signal (edge types are transfer, funding, shared counterparty, shared token); decisions are cluster-level, not edge-level, and nothing downstream consumes them yet beyond counts (M13 will). A rebuild reads at most 200 wallets x 50 relationships. Supabase adapter and migration 0024 are not run against a live project." },
  { id: "M11", title: "Labels, entities & imports", status: "done", href: "/relationships", gap: "Label/entity tables with source, source id, confidence, date, evidence and licence note; retract/restore with audit note, CSV/JSON import with preview and validation (address + chain), export, conflict and entity-link display; weaker sources never overwrite stronger ones (rank-based resolution, append-only history). No vendor adapter ships (Arkham or other: access and terms are the owner's; the adapter interface and refresh logic exist and are tested with fakes, no refresh button until one is configured). Web UI and Supabase adapter are not run against a live project." },
  { id: "M12", title: "Live activity monitoring", status: "done", href: "/activity", gap: "Bounded polling of Elite (priority) and Qualified (standard) wallets, Emerging/Watch optional at a low frequency: one provider page per wallet per run, a per-run wallet cap and a daily budget reserved before every call. New swaps become deduplicated, timestamped buy/sell events (the polling delay is shown); provider errors back a wallet off and suspend it after repeated failures, gaps and rate limits are recorded and visible, wallets can be muted or retried, and monitoring starts PAUSED. NOT built: push/streaming events (an event is seen up to one polling interval late), a running position balance per wallet and token (the feed shows individual buys and sells), reorg handling beyond signature dedupe, and a shipped scheduler (call POST /api/monitor/tick). A wallet that trades more than one page between polls leaves a recorded gap. No consensus or alerts (M13, M16). Helius paging and the Supabase adapter / migration 0025 are not run against live services." },
  { id: "M13", title: "Consensus & token signals", status: "done", href: "/signals", gap: "No notifications. Token screening runs as a scheduled job. Needs migration 0027; not run against live Supabase." },
  { id: "M14", title: "Scheduler, resumability & budgets", status: "done", href: "/queue", gap: "One scheduler runs the pipelines sequentially with persisted state, a lease, backoff, suspension, per-job call quotas, a UTC maintenance window and a run log; it starts paused. A timed-out job cannot be killed (the lock is held until it expires). Quotas are checked before a run, not inside it. No scheduler is shipped (call POST /api/jobs/tick). Needs migration 0028; not run against live Supabase or Helius." },
  { id: "M15", title: "Radar dashboard & investigation UX", status: "partial", href: "/", gap: "Overview dashboard added; Early Entry / Emerging / Elite views, saved filters and Live Activity view are not built." },
  { id: "M16", title: "Alerts & Telegram", status: "planned", href: null, gap: null },
  { id: "M17", title: "Backtesting, data quality & security", status: "partial", href: null, gap: "Secret scan, access password, deny-by-default RLS and a look-ahead-safe backtest harness (precision, coverage, stability, data-quality metrics; pure functions in backtest.ts) exist. Not built: harness wiring to stored wallet data/UI, token-signal horizon evaluation and a formal issues/remediation list." },
  { id: "M18", title: "Deployment & handover", status: "partial", href: null, gap: "Deployment guide, operator runbook and backup/restore guide exist. The worker is scheduled HTTP endpoints (no persistent process); an example scheduler workflow ships (deploy/scheduler.example.yml) but has not been run, and restore has not been rehearsed." },
];

export function summarizeSmr(list: readonly SmrMilestone[] = SMR_MILESTONES) {
  const count = (s: SmrStatus) => list.filter((m) => m.status === s).length;
  return { total: list.length, done: count("done"), partial: count("partial"), planned: count("planned") };
}
