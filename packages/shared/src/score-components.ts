import type { PortfolioMetrics, Position } from "./analytics";
import { COMPONENT_LABELS, DEFAULT_SCORING_CONFIG, type ScoreComponentKey, type ScoringConfig } from "./scoring-config";

/**
 * M5b — Score components 1 (score-1): consistency, risk-adjusted performance, realized exits.
 * Pure: no I/O, no clock, no randomness. Same input + same config => same output.
 *
 * Input is the M2 output (`computePortfolio`): `PortfolioMetrics` + `Position[]`. Nothing is re-derived from raw trades, so
 * every limitation of M2 (FIFO, unmatched sells excluded, unpriced swaps excluded, no fees/slippage, SOL and USD never
 * mixed) carries over unchanged. Components 2 and 3 (M5c / M5d), penalties (M5e), confidence (M5f) and `scoreWallet()`
 * (M5g) come later.
 *
 * AGENTS.md rules encoded here:
 *  - no evidence => no points. A component that lacks the minimum sample returns `insufficient` with 0 points and a reason;
 *    it is never filled with a guess. (How much that lowers CONFIDENCE is decided in M5f; this file only refuses to score.)
 *  - every number a component used is listed as evidence with a basis label (observed / calculated / estimated).
 *  - a component only measures its own thing: drawdown/concentration penalties live in M5e, not here.
 *  - the shaping numbers below are PROVISIONAL until validated on historical outcomes (M11).
 */

/** Version of the shaping numbers in `COMPONENT_RULES_1`. M5g stores it beside the scoring config id. */
export const COMPONENT_RULES_VERSION = "components-1";

/**
 * Shaping numbers: where a metric earns 0 % and 100 % of a component's weight (linear in between, clamped).
 * Changing any of these changes scores, so it must come with a new `COMPONENT_RULES_VERSION` (a test pins the values).
 */
export const COMPONENT_RULES_1 = Object.freeze({
  consistency: Object.freeze({
    /** 95 % Wilson lower bound of the win rate: it rewards a larger sample, so 7/10 scores below 70/100. */
    z: 1.96,
    floor: 0.3,
    ceiling: 0.6,
  }),
  riskAdjusted: Object.freeze({
    /** Realized SOL PnL divided by max(realized drawdown, drawdownFloorShare x matched cost). */
    drawdownFloorShare: 0.1,
    floor: 0,
    ceiling: 3,
  }),
  realizedExits: Object.freeze({
    /** Tokens with at least one matched (realized) sell / tokens bought. */
    floor: 0.2,
    ceiling: 0.8,
    /** Exits do not earn full credit when realized PnL is not positive in any priced currency. */
    nonPositivePnlMultiplier: 0.5,
  }),
});

export type EvidenceBasis = "observed" | "calculated" | "estimated";

export interface ComponentEvidence {
  label: string;
  value: number | string | null;
  basis: EvidenceBasis;
}

/**
 * `scored`       — enough evidence; `points` is real (it can still be 0).
 * `insufficient` — data exists but the sample is below the minimum; 0 points, reason given.
 * `unavailable`  — the needed metric does not exist for this wallet (e.g. no SOL-quoted results); 0 points, reason given.
 */
export type ComponentStatus = "scored" | "insufficient" | "unavailable";

export interface ComponentResult {
  key: ScoreComponentKey;
  label: string;
  /** The component's weight in the config (the most it can earn). */
  maxPoints: number;
  /** 0..maxPoints, rounded to 2 decimals. Always 0 unless `status` is `scored`. */
  points: number;
  /** 0..1 share of `maxPoints` earned; null unless `status` is `scored`. */
  ratio: number | null;
  status: ComponentStatus;
  /** Why the component is not `scored`; null when it is. */
  reason: string | null;
  evidence: ComponentEvidence[];
}

/** What a component needs: exactly the M2 output. */
export interface ScoreInput {
  metrics: PortfolioMetrics;
  positions: readonly Position[];
}

export type Components1 = Record<"consistency" | "riskAdjustedPerformance" | "realizedExits", ComponentResult>;

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** Linear 0..1 between `floor` and `ceiling`, clamped. Non-finite input => 0. */
function lin(x: number, floor: number, ceiling: number): number {
  if (!Number.isFinite(x) || ceiling <= floor) return 0;
  return clamp01((x - floor) / (ceiling - floor));
}
const round2 = (x: number) => Math.round(x * 100) / 100;
const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

/** Lower bound of the Wilson score interval for a proportion. n = 0 => 0. */
export function wilsonLowerBound(wins: number, n: number, z: number = COMPONENT_RULES_1.consistency.z): number {
  if (!(n > 0) || wins < 0 || wins > n) return 0;
  const p = wins / n;
  const z2 = z * z;
  const centre = p + z2 / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  return Math.max(0, (centre - margin) / (1 + z2 / n));
}

function base(key: ScoreComponentKey, config: ScoringConfig): ComponentResult {
  return { key, label: COMPONENT_LABELS[key], maxPoints: config.weights[key], points: 0, ratio: null, status: "unavailable", reason: null, evidence: [] };
}

function scored(r: ComponentResult, ratio: number): ComponentResult {
  const ratioClamped = round4(clamp01(ratio));
  return { ...r, status: "scored", reason: null, ratio: ratioClamped, points: round2(ratioClamped * r.maxPoints) };
}

function withheld(r: ComponentResult, status: "insufficient" | "unavailable", reason: string): ComponentResult {
  return { ...r, status, reason, ratio: null, points: 0 };
}

/**
 * Consistency: how reliably realized results are positive, measured by the Wilson lower bound of the win rate
 * (results = token x quote realized results from M2, SOL and USD counted side by side, never summed as money).
 * Withheld below `metrics.sample.minSample` results, the same threshold M2 uses to hide the win rate.
 */
export function scoreConsistency(input: ScoreInput, config: ScoringConfig = DEFAULT_SCORING_CONFIG): ComponentResult {
  const r = base("consistency", config);
  const { winRate, sample } = input.metrics;
  r.evidence.push(
    { label: "Realized results (token x quote)", value: winRate.results, basis: "calculated" },
    { label: "Winning results", value: winRate.wins, basis: "calculated" },
    { label: "Minimum results required", value: sample.minSample, basis: "observed" },
  );
  if (!sample.sufficient || winRate.value === null) {
    return withheld(r, "insufficient", winRate.reason ?? `Only ${winRate.results} realized result(s); at least ${sample.minSample} are needed.`);
  }
  const lower = wilsonLowerBound(winRate.wins, winRate.results);
  r.evidence.push(
    { label: "Win rate", value: round4(winRate.value), basis: "estimated" },
    { label: "Win rate, 95% lower bound", value: round4(lower), basis: "estimated" },
  );
  return scored(r, lin(lower, COMPONENT_RULES_1.consistency.floor, COMPONENT_RULES_1.consistency.ceiling));
}

/**
 * Risk-adjusted performance: realized SOL PnL per unit of realized SOL drawdown (a Calmar-style ratio). The drawdown is
 * floored at a share of matched cost so a short lucky streak with ~0 drawdown cannot give an unbounded ratio.
 * SOL only: M2 computes drawdown for SOL, and SOL / USD are never mixed. A wallet that trades only stablecoin pairs is
 * `unavailable` here (stated, not guessed). The drawdown PENALTY itself is M5e; this is the performance component.
 */
export function scoreRiskAdjustedPerformance(input: ScoreInput, config: ScoringConfig = DEFAULT_SCORING_CONFIG): ComponentResult {
  const r = base("riskAdjustedPerformance", config);
  const { realized, realizedDrawdownSol, sample } = input.metrics;
  const sol = realized.SOL;
  r.evidence.push(
    { label: "SOL realized results", value: sol.results, basis: "calculated" },
    { label: "Minimum results required", value: sample.minSample, basis: "observed" },
  );
  if (sol.results === 0 || realizedDrawdownSol === null || !(sol.costMatched > 0)) {
    return withheld(r, "unavailable", "No SOL-quoted realized results; risk-adjusted performance is computed for SOL only (SOL and USD are never mixed).");
  }
  if (sol.results < sample.minSample) {
    return withheld(r, "insufficient", `Only ${sol.results} SOL realized result(s); at least ${sample.minSample} are needed.`);
  }
  const floorDd = COMPONENT_RULES_1.riskAdjusted.drawdownFloorShare * sol.costMatched;
  const denominator = Math.max(realizedDrawdownSol, floorDd);
  r.evidence.push(
    { label: "Realized SOL PnL", value: round4(sol.pnl), basis: "estimated" },
    { label: "Matched SOL cost", value: round4(sol.costMatched), basis: "estimated" },
    { label: "Realized SOL drawdown", value: round4(realizedDrawdownSol), basis: "estimated" },
    { label: "Drawdown used (floored)", value: round4(denominator), basis: "calculated" },
  );
  if (!(sol.pnl > 0)) {
    r.evidence.push({ label: "PnL / drawdown ratio", value: 0, basis: "calculated" });
    return scored(r, 0);
  }
  const ratio = sol.pnl / denominator;
  r.evidence.push({ label: "PnL / drawdown ratio", value: round4(ratio), basis: "calculated" });
  return scored(r, lin(ratio, COMPONENT_RULES_1.riskAdjusted.floor, COMPONENT_RULES_1.riskAdjusted.ceiling));
}

/**
 * Realized exits: how often positions were actually exited (matched sells) rather than only entered. Without unrealized
 * PnL (needs prices, M7) this is the only honest "gains are real" signal available. Counts tokens, not money, so
 * currencies are not mixed. Withheld below `minSample` tokens bought. Halved when realized PnL is not positive in any priced
 * currency, so exiting everything at a loss does not earn full credit.
 */
export function scoreRealizedExits(input: ScoreInput, config: ScoringConfig = DEFAULT_SCORING_CONFIG): ComponentResult {
  const r = base("realizedExits", config);
  const { metrics, positions } = input;
  const minSample = metrics.sample.minSample;
  const entered = positions.filter((p) => p.buys > 0);
  const exited = entered.filter((p) => p.realized.SOL.cost > 0 || p.realized.USD.cost > 0 || p.realized.NATIVE.cost > 0);
  r.evidence.push(
    { label: "Tokens bought", value: entered.length, basis: "calculated" },
    { label: "Tokens with a realized exit", value: exited.length, basis: "calculated" },
    { label: "Minimum tokens required", value: minSample, basis: "observed" },
  );
  if (entered.length < minSample) {
    return withheld(r, "insufficient", `Only ${entered.length} token(s) bought in the fetched history; at least ${minSample} are needed.`);
  }
  const exitRate = exited.length / entered.length;
  const positiveRealized = metrics.realized.SOL.pnl > 0 || metrics.realized.USD.pnl > 0 || metrics.realized.NATIVE.pnl > 0;
  r.evidence.push(
    { label: "Exit rate", value: round4(exitRate), basis: "calculated" },
    { label: "Realized PnL positive in a priced currency", value: positiveRealized ? "yes" : "no", basis: "estimated" },
  );
  const multiplier = positiveRealized ? 1 : COMPONENT_RULES_1.realizedExits.nonPositivePnlMultiplier;
  return scored(r, lin(exitRate, COMPONENT_RULES_1.realizedExits.floor, COMPONENT_RULES_1.realizedExits.ceiling) * multiplier);
}

/** All three M5b components for one wallet. Each result is independent; M5g combines them with M5c / M5d and the penalties. */
export function computeComponents1(input: ScoreInput, config: ScoringConfig = DEFAULT_SCORING_CONFIG): Components1 {
  return {
    consistency: scoreConsistency(input, config),
    riskAdjustedPerformance: scoreRiskAdjustedPerformance(input, config),
    realizedExits: scoreRealizedExits(input, config),
  };
}
