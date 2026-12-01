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
  { id: "M1", title: "Provider abstraction, settings & budgets", status: "partial", href: "/api/health", gap: "Provider health is an endpoint (no panel); metadata/market/balance providers are configurable, label provider is a stub." },
  { id: "M2", title: "Token intake (automatic + manual)", status: "done", href: "/tokens", gap: "Automatic source is DexScreener token profiles only; unverified against the live API." },
  { id: "M3", title: "Token research record & snapshots", status: "done", href: "/tokens", gap: "Holder counts are not provided by any configured source." },
  { id: "M4", title: "Token qualification, risk checks & queue", status: "partial", href: "/tokens", gap: "Liquidity, volume, metadata, market-cap, pair age, mint/freeze authority, holder concentration, tiers and audit-noted override are done. Honeypot/sellability check, unique-buyer rule, thresholds settings UI and priority-first queue ordering are missing." },
  { id: "M5", title: "Early buyer & transaction extraction", status: "partial", href: "/tokens", gap: "Queue-driven extraction stores deduplicated early-buyer observations with top-N/window bounds and registry-based pool/program tagging. Mid-scan cursor resume and per-buy price are missing; Helius shapes are fixture-tested only." },
  { id: "M6", title: "Wallet profile & trade reconstruction", status: "done", href: "/wallets", gap: "Estimated PnL; unverified against live data." },
  { id: "M7", title: "Smart Money score v2 & lifecycle", status: "done", href: "/wallets", gap: "Eight weighted components with configurable weights/gates (SMR_SCORE_V2_CONFIG), single-win guard, spec lifecycle with hysteresis, score history and audit-trailed manual override. Lifecycle thresholds are code defaults (no settings UI); estimated PnL inputs; unverified against live data." },
  { id: "M8", title: "Persistent wallet DB & re-evaluation", status: "done", href: "/wallets", gap: null },
  { id: "M9", title: "Reverse discovery campaigns", status: "partial", href: "/campaigns", gap: "Campaigns run stored internal sources from top-scored wallets; true backtracking from historical winner tokens is not built." },
  { id: "M10", title: "Relationships & cluster evidence", status: "partial", href: "/clusters", gap: "Evidence-filtered clusters exist; versioning, dismiss/confirm feedback and graph view are missing." },
  { id: "M11", title: "Labels, entities & imports", status: "partial", href: "/relationships", gap: "Built-in known entities only; no label table with provenance, CSV/JSON import or external adapter." },
  { id: "M12", title: "Live activity monitoring", status: "planned", href: null, gap: null },
  { id: "M13", title: "Consensus & token signals", status: "planned", href: null, gap: null },
  { id: "M14", title: "Scheduler, resumability & budgets", status: "partial", href: "/radar/settings", gap: "Discovery runs are scheduled and budget-capped; there is no general job table covering every pipeline." },
  { id: "M15", title: "Radar dashboard & investigation UX", status: "partial", href: "/", gap: "Overview dashboard added; Early Entry / Emerging / Elite views, saved filters and Live Activity view are not built." },
  { id: "M16", title: "Alerts & Telegram", status: "planned", href: null, gap: null },
  { id: "M17", title: "Backtesting, data quality & security", status: "partial", href: null, gap: "Secret scan, access password, deny-by-default RLS and a look-ahead-safe backtest harness (precision, coverage, stability, data-quality metrics; pure functions in backtest.ts) exist. Not built: harness wiring to stored wallet data/UI, token-signal horizon evaluation and a formal issues/remediation list." },
  { id: "M18", title: "Deployment & handover", status: "partial", href: null, gap: "Deployment guide, operator runbook and backup/restore guide exist. The worker is scheduled HTTP endpoints (no persistent process); no scheduler config is shipped and restore has not been rehearsed." },
];

export function summarizeSmr(list: readonly SmrMilestone[] = SMR_MILESTONES) {
  const count = (s: SmrStatus) => list.filter((m) => m.status === s).length;
  return { total: list.length, done: count("done"), partial: count("partial"), planned: count("planned") };
}
