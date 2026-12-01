import type { PortfolioMetrics, Position } from "./analytics";

export const SCORE_V2_VERSION = "score-2";
export const SCORE_V2_WEIGHTS = {
  earlyEntry: 25,
  realizedProfit: 20,
  repeatability: 15,
  risk: 10,
  memeSmallCap: 10,
  exitTiming: 10,
  associations: 5,
  dataQuality: 5,
} as const;

export type ScoreV2Component = keyof typeof SCORE_V2_WEIGHTS;

export interface ScoreV2Input {
  metrics: PortfolioMetrics;
  earlyEntryEvidence: number;
  associationEvidence: number;
  openPositions: number;
  unrealizedPnlUsd: number | null;
  /**
   * Share (0..1) of total positive realized PnL that comes from the single largest winning position.
   * null/undefined = unknown (no guard applied, and a note is added). Used to stop one huge win from earning a high tier.
   */
  largestWinShare?: number | null;
}

export interface ScoreV2Result {
  version: string;
  score: number;
  confidence: number;
  components: Record<ScoreV2Component, number>;
  explanation: string;
  /** true when the sample-size gate capped the score (too few completed outcomes). */
  gated: boolean;
  /** Highest tier this evidence can support; never "elite" from a thin history. */
  maxTier: ScoreV2Tier;
  /** Number of completed (realized) outcomes the score is based on. */
  sampleResults: number;
  /** Machine-readable reasons for any cap applied to the tier or score (empty when none). */
  reasonCodes: string[];
}

export type ScoreV2Tier = "insufficient" | "emerging" | "qualified" | "elite";
export const SCORE_V2_TIER_ORDER: readonly ScoreV2Tier[] = ["insufficient", "emerging", "qualified", "elite"];

export const SCORE_V2_GATES = { minResultsEmerging: 3, minResultsQualified: 10, minResultsElite: 20, gatedScoreCap: 60 } as const;

/** Single-win guard: share of positive realized PnL from one position above which a tier is blocked. */
export const SCORE_V2_WIN_SHARE_LIMITS = { blockElite: 0.5, blockQualified: 0.75 } as const;

export interface ScoreV2Gates {
  minResultsEmerging: number;
  minResultsQualified: number;
  minResultsElite: number;
  gatedScoreCap: number;
}
export interface ScoreV2Config {
  /** Component weights; must sum to 100. */
  weights: Record<ScoreV2Component, number>;
  gates: ScoreV2Gates;
  winShareLimits: { blockElite: number; blockQualified: number };
}
export const DEFAULT_SCORE_V2_CONFIG: Readonly<ScoreV2Config> = {
  weights: { ...SCORE_V2_WEIGHTS },
  gates: { ...SCORE_V2_GATES },
  winShareLimits: { ...SCORE_V2_WIN_SHARE_LIMITS },
};

export type ScoreV2ConfigInput = {
  weights?: Partial<Record<ScoreV2Component, number>>;
  gates?: Partial<ScoreV2Gates>;
  winShareLimits?: Partial<{ blockElite: number; blockQualified: number }>;
};

export class ScoreV2ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScoreV2ConfigError";
  }
}

/**
 * Merges a partial override onto the defaults and validates it. Strict: unknown keys and out-of-range values throw,
 * so a typo never silently falls back to a default. Weights must sum to exactly 100 (a changed weight set is a different
 * model; callers should keep `version` = "score-2" only for the default weights).
 */
export function resolveScoreV2Config(input: ScoreV2ConfigInput = {}): ScoreV2Config {
  const known = (obj: object, allowed: readonly string[], what: string) => {
    for (const k of Object.keys(obj)) if (!allowed.includes(k)) throw new ScoreV2ConfigError(`Unknown ${what} key: ${k}`);
  };
  known(input, ["weights", "gates", "winShareLimits"], "config");
  known(input.weights ?? {}, Object.keys(SCORE_V2_WEIGHTS), "weight");
  known(input.gates ?? {}, Object.keys(SCORE_V2_GATES), "gate");
  known(input.winShareLimits ?? {}, ["blockElite", "blockQualified"], "winShareLimits");
  const cfg: ScoreV2Config = {
    weights: { ...DEFAULT_SCORE_V2_CONFIG.weights, ...(input.weights ?? {}) },
    gates: { ...DEFAULT_SCORE_V2_CONFIG.gates, ...(input.gates ?? {}) },
    winShareLimits: { ...DEFAULT_SCORE_V2_CONFIG.winShareLimits, ...(input.winShareLimits ?? {}) },
  };
  for (const [k, w] of Object.entries(cfg.weights)) {
    if (!Number.isFinite(w) || w < 0 || w > 40) throw new ScoreV2ConfigError(`Weight ${k} must be between 0 and 40`);
  }
  const sum = Object.values(cfg.weights).reduce((a, b) => a + b, 0);
  if (Math.abs(sum - 100) > 1e-6) throw new ScoreV2ConfigError(`Weights must sum to 100 (got ${sum})`);
  const g = cfg.gates;
  for (const [k, v] of Object.entries(g)) if (!Number.isFinite(v) || v < 0) throw new ScoreV2ConfigError(`Gate ${k} must be a non-negative number`);
  if (g.gatedScoreCap > 100) throw new ScoreV2ConfigError("gatedScoreCap must be at most 100");
  if (!(g.minResultsEmerging <= g.minResultsQualified && g.minResultsQualified <= g.minResultsElite)) {
    throw new ScoreV2ConfigError("Sample gates must be ascending: emerging <= qualified <= elite");
  }
  const w = cfg.winShareLimits;
  if (!(w.blockElite > 0 && w.blockElite <= w.blockQualified && w.blockQualified <= 1)) {
    throw new ScoreV2ConfigError("winShareLimits must satisfy 0 < blockElite <= blockQualified <= 1");
  }
  return cfg;
}

const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v));

/**
 * SMR-M7 score v2. This is a transparent research indicator, never a guarantee of profitability
 * and never proof that a wallet is "smart money".
 */
export function computeScoreV2(input: ScoreV2Input, config: ScoreV2Config = DEFAULT_SCORE_V2_CONFIG): ScoreV2Result {
  const m = input.metrics;
  const results = m.sample.results;
  const earlyEntry = clamp(input.earlyEntryEvidence / 10);
  const realizedProfit = results > 0 ? clamp((m.realized.SOL.wins / results + 0.5) / 1.5) : 0;
  const repeatability = results > 0 ? clamp(results / 20) : 0;
  // Risk uses the realized SOL drawdown relative to realized cost (unknown drawdown earns no credit)
  // and penalises a portfolio concentrated in one open position.
  const ddRatio = m.realizedDrawdownSol === null ? null : m.realizedDrawdownSol / Math.max(1, m.realized.SOL.costMatched);
  const drawdownScore = ddRatio === null ? 0 : clamp(1 - ddRatio);
  const concentrationScore = m.topPositionShare === null ? 0.5 : clamp(1 - m.topPositionShare);
  const risk = 0.7 * drawdownScore + 0.3 * concentrationScore;
  const memeSmallCap = clamp(m.coverage.unmatchedTokens === 0 ? 0.5 : 0.3);
  const exitTiming = input.unrealizedPnlUsd === null ? 0 : clamp((input.unrealizedPnlUsd + 100) / 200);
  const associations = clamp(input.associationEvidence / 10);
  const dataQuality = clamp((m.coverage.notes.length === 0 ? 1 : 0.6) * (m.sample.sufficient ? 1 : 0.6));
  const components: Record<ScoreV2Component, number> = {
    earlyEntry, realizedProfit, repeatability, risk, memeSmallCap, exitTiming, associations, dataQuality,
  };
  const score = Object.entries(config.weights).reduce((sum, [key, weight]) => sum + components[key as ScoreV2Component] * weight, 0);
  const confidence = clamp(
    0.35 * dataQuality + 0.25 * clamp(results / 20) + 0.2 * earlyEntry + 0.2 * associations,
  );
  // Sample-size gates: a single huge win (or a handful of trades) can never reach a high tier.
  const gates = config.gates;
  const reasonCodes: string[] = [];
  let maxTier: ScoreV2Tier =
    results >= gates.minResultsElite && m.sample.sufficient ? "elite"
    : results >= gates.minResultsQualified && m.sample.sufficient ? "qualified"
    : results >= gates.minResultsEmerging ? "emerging"
    : "insufficient";
  if (maxTier === "insufficient") reasonCodes.push("sample_too_small");
  else if (maxTier === "emerging" && results < gates.minResultsQualified) reasonCodes.push("sample_below_qualified_gate");
  else if (maxTier === "qualified" && results < gates.minResultsElite) reasonCodes.push("sample_below_elite_gate");
  // Single-win guard: when one position supplies most of the realized profit the track record is not repeatable.
  const share = input.largestWinShare ?? null;
  const capTier = (limit: ScoreV2Tier, code: string) => {
    if (SCORE_V2_TIER_ORDER.indexOf(maxTier) > SCORE_V2_TIER_ORDER.indexOf(limit)) {
      maxTier = limit;
      reasonCodes.push(code);
    }
  };
  if (share !== null) {
    if (share > config.winShareLimits.blockQualified) capTier("emerging", "single_win_blocks_qualified");
    else if (share > config.winShareLimits.blockElite) capTier("qualified", "single_win_blocks_elite");
  } else if (results > 0) {
    reasonCodes.push("win_concentration_unknown");
  }
  const gated = maxTier !== "elite" && score > gates.gatedScoreCap;
  const finalScore = gated ? gates.gatedScoreCap : score;
  const explanation = [
    `Early-entry evidence: ${input.earlyEntryEvidence}`,
    `Realized results: ${results}`,
    `Open positions: ${input.openPositions}`,
    share === null ? "Largest-win share unknown" : `Largest win = ${Math.round(share * 100)}% of realized profit`,
    gated ? `Score capped at ${gates.gatedScoreCap}: highest supportable tier is ${maxTier} (${reasonCodes.join(", ") || "gate"})` : `Highest supportable tier: ${maxTier}`,
    input.unrealizedPnlUsd === null ? "Unrealized PnL unavailable" : `Unrealized PnL: ${input.unrealizedPnlUsd.toFixed(2)} USD`,
  ].join(" • ");
  return { version: SCORE_V2_VERSION, score: Math.round(finalScore), confidence, components, explanation, gated, maxTier, sampleResults: results, reasonCodes };
}

export const WALLET_LIFECYCLE_STATES = ["new", "investigating", "qualified", "monitoring", "retired"] as const;
export type WalletLifecycleState = (typeof WALLET_LIFECYCLE_STATES)[number];

export type WalletLifecycleEvent = "start_investigation" | "qualify" | "start_monitoring" | "retire" | "reopen";

const TRANSITIONS: Record<WalletLifecycleState, Partial<Record<WalletLifecycleEvent, WalletLifecycleState>>> = {
  new: { start_investigation: "investigating", reopen: "investigating" },
  investigating: { qualify: "qualified", retire: "retired" },
  qualified: { start_monitoring: "monitoring", retire: "retired" },
  monitoring: { retire: "retired" },
  retired: { reopen: "investigating" },
};

/** Lifecycle transitions are explicit and auditable; automation never silently promotes a wallet. */
export function transitionWalletLifecycle(current: WalletLifecycleState, event: WalletLifecycleEvent): WalletLifecycleState {
  const next = TRANSITIONS[current][event];
  if (!next) throw new Error(`Invalid lifecycle transition: ${current} -> ${event}`);
  return next;
}

/**
 * Share (0..1) of total positive realized SOL profit that comes from the single largest winning position.
 * null when there is no positive realized profit to share (then the single-win guard has nothing to measure).
 */
export function largestWinShareOf(positions: readonly Pick<Position, "realized">[]): number | null {
  const wins = positions.map((p) => p.realized.SOL.pnl).filter((x) => x > 0);
  const total = wins.reduce((a, b) => a + b, 0);
  return total > 0 ? Math.max(...wins) / total : null;
}

/** Parses an optional JSON override (e.g. from SMR_SCORE_V2_CONFIG). Empty/undefined = defaults. Throws ScoreV2ConfigError on bad input. */
export function parseScoreV2ConfigJson(raw: string | undefined | null): ScoreV2Config {
  if (!raw?.trim()) return DEFAULT_SCORE_V2_CONFIG;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ScoreV2ConfigError("Score v2 config is not valid JSON");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new ScoreV2ConfigError("Score v2 config must be a JSON object");
  return resolveScoreV2Config(parsed as ScoreV2ConfigInput);
}
