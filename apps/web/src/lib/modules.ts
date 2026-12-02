export type ModuleStatus = "live" | "planned";

export interface ModuleDef {
  slug: string; // route segment
  title: string;
  group: "Intelligence" | "Investigation" | "Operations" | "System";
  milestone: string;
  status: ModuleStatus;
  /** Roadmap purpose of the module. */
  purpose: string;
  /** What will be built (from the roadmap). */
  planned: string[];
  /** Principles that will be enforced when built. */
  guardrails: string[];
}

export const MODULES: ModuleDef[] = [
  { slug: "", title: "Overview", group: "Intelligence", milestone: "M15", status: "live", purpose: "Search, shortcuts, latest followed trades; system status and milestone tracker.", planned: [], guardrails: [] },
  {
    slug: "radar", title: "Smart Money Radar", group: "Intelligence", milestone: "M4", status: "live", // real page since M4.3; candidate review, history and settings since M4.9; discovery built in M4 (live verification pending, see docs/limitations.md)
    purpose: "Discover new high-quality wallet candidates automatically.",
    planned: ["Discovery sources: early buyers, top traders, large holders, launch participants", "Candidate queue with workflow: new → queued → investigating → qualified / rejected / archived", "Discovery reason + provenance for every candidate; rejection reasons recorded", "Per-source limits, retry and backoff"],
    guardrails: ["Candidates attach to the canonical wallet record (no duplicates)", "Provider limits are respected"],
  },
  { slug: "winners", title: "Winning Wallets", group: "Intelligence", milestone: "M7", status: "live", purpose: "Wallets with large realized gains and the tokens they gained on.", planned: [], guardrails: [] },
  { slug: "wallets", title: "Wallet Database", group: "Intelligence", milestone: "M1", status: "live", purpose: "Permanent, deduplicated wallet records with provenance, tags, notes and history.", planned: [], guardrails: [] },
  {
    slug: "clusters", title: "Clusters", group: "Intelligence", milestone: "M10", status: "live",
    purpose: "Evidence-backed groups of possibly related wallets and their group behaviour.",
    planned: ["Cluster candidates, membership scoring and lifecycle (candidate → active → weak → dissolved)", "Cluster metrics, snapshots and membership history", "Hub suppression for exchanges, routers and bridges"],
    guardrails: ["Membership must have supporting evidence", "A shared exchange/router alone never forms a cluster"],
  },
  {
    slug: "tokens", title: "Token Intelligence", group: "Intelligence", milestone: "M2", status: "live",
    purpose: "What smart wallets and clusters are doing in each token — accumulation and distribution.",
    planned: ["Token registry keyed by chain + mint/contract", "Price, liquidity, holders and concentration where providers allow", "Cluster net buy/sell, buy acceleration, partial exits", "Token event timeline with evidence"],
    guardrails: ["Every metric shows source and timestamp", "Missing price/liquidity history is labelled"],
  },
  {
    slug: "activity", title: "Live Activity", group: "Intelligence", milestone: "M12", status: "live",
    purpose: "New buys and sells by Qualified and Elite wallets, with polling status, gaps and provider errors.",
    planned: [], guardrails: [],
  },
  {
    slug: "campaigns", title: "Reverse Discovery", group: "Intelligence", milestone: "M9", status: "live",
    purpose: "Backtrack from historical winner tokens to repeat early buyers, with evidence and bounded budgets.",
    planned: [], guardrails: [],
  },
  {
    slug: "signals", title: "Signals", group: "Intelligence", milestone: "M8", status: "live",
    purpose: "Explainable consensus of independent qualified wallets. Notifications are not built.",
    planned: [], guardrails: [],
  },
  { slug: "relationships", title: "Relationship Explorer", group: "Investigation", milestone: "M3", status: "live", purpose: "Funding paths, transfers and counterparties with transaction evidence. A connection picture shows who sent money to whom.", planned: [], guardrails: [] },
  {
    slug: "backtesting", title: "Backtesting", group: "Investigation", milestone: "M11", status: "planned",
    purpose: "Did past signals and wallet scores actually hold up?",
    planned: ["Signal outcomes at 1h / 6h / 24h / 3d / 7d / 30d", "Fees, slippage and execution assumptions shown", "False positives, sample size, bias controls and version comparison"],
    guardrails: ["No look-ahead leakage", "Never presented as guaranteed returns"],
  },
  { slug: "watchlists", title: "Watchlists", group: "Investigation", milestone: "M1", status: "live", purpose: "Wallets you are watching or monitoring.", planned: [], guardrails: [] },
  {
    slug: "queue", title: "Jobs", group: "Operations", milestone: "M14", status: "live",
    purpose: "Scheduled background work: pause and resume, intervals, call quotas, failures and run log.",
    planned: [], guardrails: [],
  },
  { slug: "providers", title: "Providers & Usage", group: "Operations", milestone: "M1", status: "live", purpose: "Provider health, quotas, errors and budget.", planned: [], guardrails: [] },
  { slug: "settings", title: "Settings", group: "System", milestone: "M14", status: "live", purpose: "Budgets, thresholds and scan limits, with an audit history. Secrets are never shown.", planned: [], guardrails: [] },
];

export const PLANNED_SLUGS = MODULES.filter((m) => m.status === "planned").map((m) => m.slug);
export const getModule = (slug: string) => MODULES.find((m) => m.slug === slug);
