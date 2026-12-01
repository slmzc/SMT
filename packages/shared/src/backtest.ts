/**
 * M17 — bounded, reproducible backtest harness (pure functions, no I/O).
 *
 * Look-ahead safeguard: the scorer only ever receives observations with
 * `ts <= asOf`. Outcomes are judged only in the half-open window (asOf, asOf + horizonMs].
 * Everything is deterministic: same input -> same report.
 *
 * Limitations are returned in `caveats` and must be shown with any report.
 */

export interface BacktestObservation {
  wallet: string;
  /** Unix ms when the observation became knowable (block/ingest time). */
  ts: number;
  [key: string]: unknown;
}

export interface BacktestOutcome {
  wallet: string;
  /** Unix ms of the outcome. */
  ts: number;
  /** True when the wallet's later result was positive (ground truth supplied by the caller). */
  positive: boolean;
}

export interface BacktestConfig {
  asOf: number;
  horizonMs: number;
  /** Score >= threshold counts as "qualified". */
  threshold: number;
  /** Wallets with fewer observations than this are skipped, not scored. */
  minSample: number;
}

export type Scorer<O extends BacktestObservation> = (observations: readonly O[]) => number | null;

export interface BacktestReport {
  config: BacktestConfig;
  walletsSeen: number;
  skippedInsufficientSample: number;
  scored: number;
  qualified: string[];
  /** Qualified wallets with at least one outcome inside the horizon window. */
  qualifiedWithOutcome: number;
  qualifiedPositive: number;
  /** qualifiedPositive / qualifiedWithOutcome, or null when no ground truth exists. */
  precision: number | null;
  /** qualifiedWithOutcome / qualified.length, or null when nothing qualified. */
  coverage: number | null;
  /** Observations dropped because they were after asOf (proof the guard ran). */
  futureObservationsExcluded: number;
  caveats: string[];
}

export const BACKTEST_CAVEATS: readonly string[] = [
  "Survivorship: only wallets present in the supplied data are evaluated; wallets or tokens that vanished are invisible.",
  "Ground truth is caller-supplied; precision is meaningless without independent outcomes.",
  "Small samples give unstable precision; check qualifiedWithOutcome before drawing conclusions.",
  "Observation timestamps are assumed to be when data became available; late-ingested data can still hide look-ahead.",
  "A backtest is not evidence of future profitability.",
];

/** Keep only items that were knowable at `asOf` (ts <= asOf). */
export function truncateAsOf<T extends { ts: number }>(items: readonly T[], asOf: number): T[] {
  return items.filter((i) => i.ts <= asOf);
}

/** Throws if any item is later than asOf. Use inside scorers/tests as a tripwire. */
export function assertNoLookAhead(items: readonly { ts: number }[], asOf: number): void {
  const bad = items.find((i) => i.ts > asOf);
  if (bad) throw new Error(`look-ahead violation: ts ${bad.ts} > asOf ${asOf}`);
}

function validate(config: BacktestConfig): void {
  if (!Number.isFinite(config.asOf)) throw new Error("asOf must be finite");
  if (!(config.horizonMs > 0)) throw new Error("horizonMs must be > 0");
  if (!Number.isFinite(config.threshold)) throw new Error("threshold must be finite");
  if (!(config.minSample >= 1)) throw new Error("minSample must be >= 1");
}

export function runWalletBacktest<O extends BacktestObservation>(input: {
  observations: readonly O[];
  outcomes: readonly BacktestOutcome[];
  scorer: Scorer<O>;
  config: BacktestConfig;
}): BacktestReport {
  const { config } = input;
  validate(config);

  const known = truncateAsOf(input.observations, config.asOf);
  const futureObservationsExcluded = input.observations.length - known.length;

  const byWallet = new Map<string, O[]>();
  for (const o of known) {
    const list = byWallet.get(o.wallet);
    if (list) list.push(o);
    else byWallet.set(o.wallet, [o]);
  }
  // Wallets that only have future observations are not "seen" at asOf.
  const wallets = [...byWallet.keys()].sort();

  let skipped = 0;
  let scored = 0;
  const qualified: string[] = [];
  for (const w of wallets) {
    const obs = byWallet.get(w)!;
    if (obs.length < config.minSample) {
      skipped += 1;
      continue;
    }
    const score = input.scorer(obs);
    if (score === null || !Number.isFinite(score)) {
      skipped += 1;
      continue;
    }
    scored += 1;
    if (score >= config.threshold) qualified.push(w);
  }

  const windowEnd = config.asOf + config.horizonMs;
  const outcomeByWallet = new Map<string, BacktestOutcome[]>();
  for (const out of input.outcomes) {
    if (out.ts <= config.asOf || out.ts > windowEnd) continue;
    const list = outcomeByWallet.get(out.wallet);
    if (list) list.push(out);
    else outcomeByWallet.set(out.wallet, [out]);
  }

  let withOutcome = 0;
  let positive = 0;
  for (const w of qualified) {
    const outs = outcomeByWallet.get(w);
    if (!outs || outs.length === 0) continue;
    withOutcome += 1;
    // A wallet is positive when the majority of its in-window outcomes are positive.
    const pos = outs.filter((o) => o.positive).length;
    if (pos * 2 > outs.length) positive += 1;
  }

  return {
    config,
    walletsSeen: wallets.length,
    skippedInsufficientSample: skipped,
    scored,
    qualified,
    qualifiedWithOutcome: withOutcome,
    qualifiedPositive: positive,
    precision: withOutcome === 0 ? null : positive / withOutcome,
    coverage: qualified.length === 0 ? null : withOutcome / qualified.length,
    futureObservationsExcluded,
    caveats: [...BACKTEST_CAVEATS],
  };
}

/**
 * Score stability: share of wallets qualified at the earlier report that are still
 * qualified at the later one. Null when the earlier report qualified nobody.
 */
export function qualificationStability(earlier: BacktestReport, later: BacktestReport): number | null {
  if (earlier.qualified.length === 0) return null;
  const still = new Set(later.qualified);
  return earlier.qualified.filter((w) => still.has(w)).length / earlier.qualified.length;
}

/** Data-quality metrics over a set of observations (duplicates, malformed, gaps). */
export interface DataQualityReport {
  total: number;
  duplicates: number;
  missingWallet: number;
  invalidTimestamp: number;
  duplicateRate: number | null;
}

export function dataQuality(
  observations: readonly { wallet?: string; ts?: number; id?: string }[],
): DataQualityReport {
  const seen = new Set<string>();
  let duplicates = 0;
  let missingWallet = 0;
  let invalidTimestamp = 0;
  for (const o of observations) {
    if (!o.wallet) missingWallet += 1;
    if (typeof o.ts !== "number" || !Number.isFinite(o.ts) || o.ts <= 0) invalidTimestamp += 1;
    if (o.id !== undefined) {
      if (seen.has(o.id)) duplicates += 1;
      else seen.add(o.id);
    }
  }
  return {
    total: observations.length,
    duplicates,
    missingWallet,
    invalidTimestamp,
    duplicateRate: observations.length === 0 ? null : duplicates / observations.length,
  };
}

/** Plain-text report for operators. Always includes the caveats. */
export function formatBacktestReport(r: BacktestReport): string {
  const pct = (v: number | null) => (v === null ? "n/a" : `${(v * 100).toFixed(1)}%`);
  return [
    `Backtest as of ${new Date(r.config.asOf).toISOString()} (horizon ${r.config.horizonMs} ms, threshold ${r.config.threshold}, minSample ${r.config.minSample})`,
    `Wallets seen: ${r.walletsSeen}; scored: ${r.scored}; skipped (sample/score): ${r.skippedInsufficientSample}`,
    `Qualified: ${r.qualified.length}; with outcome: ${r.qualifiedWithOutcome}; positive: ${r.qualifiedPositive}`,
    `Precision: ${pct(r.precision)}; coverage: ${pct(r.coverage)}`,
    `Future observations excluded: ${r.futureObservationsExcluded}`,
    "Caveats:",
    ...r.caveats.map((c) => `- ${c}`),
  ].join("\n");
}
