import { z } from "zod";

/**
 * M5a — Wallet scoring configuration (score-1). Pure: no I/O, no clock, no randomness.
 *
 * Scope of this file: component weights, penalty caps, tier thresholds and their validation ONLY.
 * Component calculation (M5b-d), penalties (M5e), confidence (M5f) and `scoreWallet()` (M5g) come later.
 *
 * AGENTS.md rules encoded here:
 *  - score, confidence and risk are separate concepts; this file configures the SCORE scale and TIERS only.
 *  - a tier is a classification of the score, never a promise ("guaranteed" / "profitable" wording is forbidden;
 *    a test scans every label in this file).
 *  - the model is PROVISIONAL (roadmap section 7): it must be validated on historical outcomes (M11) before it is trusted.
 */

/** Version label of the default model. A different weight/threshold set is a different config id (see `scoringConfigId`). */
export const SCORING_VERSION = "score-1";

/** The eight positive components, in roadmap order (roadmap section 7). */
export const SCORE_COMPONENT_KEYS = [
  "consistency",
  "earlyEntry",
  "riskAdjustedPerformance",
  "relationshipQuality",
  "tokenOverlap",
  "realizedExits",
  "dataCompleteness",
  "behaviouralConsistency",
] as const;
export type ScoreComponentKey = (typeof SCORE_COMPONENT_KEYS)[number];

/** The seven separate penalties (roadmap section 7). Penalties subtract; they are never folded into a component. */
export const SCORE_PENALTY_KEYS = [
  "concentration",
  "drawdown",
  "suspicious",
  "washTrading",
  "scamExposure",
  "unexplainedFunding",
  "incompleteData",
] as const;
export type ScorePenaltyKey = (typeof SCORE_PENALTY_KEYS)[number];

/** Score tiers. `unrated` = below the lowest threshold (not a negative verdict; it can also mean too little evidence). */
export const SCORE_TIERS = ["S", "A", "B", "C", "unrated"] as const;
export type ScoreTier = (typeof SCORE_TIERS)[number];
/** Tiers that carry a threshold. */
export type ThresholdTier = Exclude<ScoreTier, "unrated">;

/** Total points available before penalties. */
export const SCORE_MAX = 100;

export const COMPONENT_LABELS: Readonly<Record<ScoreComponentKey, string>> = {
  consistency: "Performance consistency",
  earlyEntry: "Early-entry behaviour",
  riskAdjustedPerformance: "Risk-adjusted performance",
  relationshipQuality: "Relationship quality",
  tokenOverlap: "Token overlap",
  realizedExits: "Realized exits",
  dataCompleteness: "Activity / data completeness",
  behaviouralConsistency: "Behavioural consistency",
};

export const PENALTY_LABELS: Readonly<Record<ScorePenaltyKey, string>> = {
  concentration: "Concentration",
  drawdown: "Extreme drawdown",
  suspicious: "Suspicious patterns",
  washTrading: "Wash-trading indicators",
  scamExposure: "Scam exposure",
  unexplainedFunding: "Unexplained funding",
  incompleteData: "Incomplete data",
};

/** Neutral descriptions: a tier says how the evidence scored under this model version, nothing about future results. */
export const TIER_LABELS: Readonly<Record<ScoreTier, string>> = {
  S: "Highest score band under this model",
  A: "High score band under this model",
  B: "Middle score band under this model",
  C: "Low score band under this model",
  unrated: "Below the lowest band (or too little evidence)",
};

export type ScoreWeights = Record<ScoreComponentKey, number>;
export type PenaltyCaps = Record<ScorePenaltyKey, number>;
export type TierThresholds = Record<ThresholdTier, number>;

/** Initial provisional weights (roadmap section 7): 20 / 15 / 15 / 15 / 10 / 10 / 10 / 5 = 100. */
export const DEFAULT_SCORE_WEIGHTS: Readonly<ScoreWeights> = {
  consistency: 20,
  earlyEntry: 15,
  riskAdjustedPerformance: 15,
  relationshipQuality: 15,
  tokenOverlap: 10,
  realizedExits: 10,
  dataCompleteness: 10,
  behaviouralConsistency: 5,
};

/** Maximum points each penalty may subtract. Defaults are provisional; every one is configurable within bounds. */
export const DEFAULT_PENALTY_CAPS: Readonly<PenaltyCaps> = {
  concentration: 10,
  drawdown: 10,
  suspicious: 15,
  washTrading: 15,
  scamExposure: 15,
  unexplainedFunding: 5,
  incompleteData: 10,
};

/** Cap on the SUM of all penalties, so stacked penalties cannot push the score below zero by themselves. */
export const DEFAULT_TOTAL_PENALTY_CAP = 40;

/** Minimum score (after penalties) for each tier. Must be strictly descending S > A > B > C. */
export const DEFAULT_TIER_THRESHOLDS: Readonly<TierThresholds> = { S: 85, A: 70, B: 55, C: 40 };

/** Hard bounds enforced for every configuration, whoever supplies it. */
export const SCORING_BOUNDS = {
  weightMin: 0,
  weightMax: 40,
  penaltyCapMin: 0,
  penaltyCapMax: 30,
  totalPenaltyCapMin: 0,
  totalPenaltyCapMax: 60,
  /** Tier thresholds are scores on the 0-100 scale; C may not be set so low that nearly everything is rated. */
  thresholdMin: 10,
  thresholdMax: 100,
  /** Smallest gap between neighbouring tier thresholds, so tiers stay distinguishable. */
  minTierGap: 1,
} as const;

const weightField = z.number().min(SCORING_BOUNDS.weightMin).max(SCORING_BOUNDS.weightMax);
const penaltyField = z.number().min(SCORING_BOUNDS.penaltyCapMin).max(SCORING_BOUNDS.penaltyCapMax);
const thresholdField = z.number().min(SCORING_BOUNDS.thresholdMin).max(SCORING_BOUNDS.thresholdMax);

/**
 * Partial override accepted from storage / the settings UI (M5j). Strict: unknown keys are rejected, so a typo can never
 * silently fall back to a default. Cross-field rules (weights sum to 100, thresholds descending) are checked after the merge
 * in `resolveScoringConfig`, because a partial override is only meaningful against the defaults.
 */
export const scoringConfigSchema = z
  .object({
    weights: z.object(Object.fromEntries(SCORE_COMPONENT_KEYS.map((k) => [k, weightField])) as Record<ScoreComponentKey, typeof weightField>).partial().strict(),
    penaltyCaps: z.object(Object.fromEntries(SCORE_PENALTY_KEYS.map((k) => [k, penaltyField])) as Record<ScorePenaltyKey, typeof penaltyField>).partial().strict(),
    totalPenaltyCap: z.number().min(SCORING_BOUNDS.totalPenaltyCapMin).max(SCORING_BOUNDS.totalPenaltyCapMax),
    tierThresholds: z.object({ S: thresholdField, A: thresholdField, B: thresholdField, C: thresholdField }).partial().strict(),
  })
  .partial()
  .strict();

export type ScoringConfigInput = z.infer<typeof scoringConfigSchema>;

/** Fully resolved, validated configuration. Immutable by convention (frozen). */
export interface ScoringConfig {
  /** Model version label, e.g. "score-1". */
  version: string;
  /** `version` + fingerprint of every number below: identical id => identical rules. Store this with every score. */
  id: string;
  weights: Readonly<ScoreWeights>;
  penaltyCaps: Readonly<PenaltyCaps>;
  totalPenaltyCap: number;
  tierThresholds: Readonly<TierThresholds>;
}

export class ScoringConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScoringConfigError";
  }
}

/** Float-safe sum (weights may be decimals such as 12.5). */
function sum(values: number[]): number {
  return Math.round(values.reduce((a, b) => a + b, 0) * 1e6) / 1e6;
}

/** 32-bit FNV-1a over a string, as 8 hex chars. Deterministic and dependency-free (not a security hash). */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** Stable text of the rule-defining numbers, in fixed key order (never depends on object insertion order). */
function canonicalRules(c: Pick<ScoringConfig, "weights" | "penaltyCaps" | "totalPenaltyCap" | "tierThresholds">): string {
  return [
    SCORE_COMPONENT_KEYS.map((k) => `${k}=${c.weights[k]}`).join(","),
    SCORE_PENALTY_KEYS.map((k) => `${k}=${c.penaltyCaps[k]}`).join(","),
    `total=${c.totalPenaltyCap}`,
    `S=${c.tierThresholds.S},A=${c.tierThresholds.A},B=${c.tierThresholds.B},C=${c.tierThresholds.C}`,
  ].join("|");
}

/** Identifier of a rule set: "score-1:<8 hex>". Same version + same numbers => same id. */
export function scoringConfigId(c: Pick<ScoringConfig, "version" | "weights" | "penaltyCaps" | "totalPenaltyCap" | "tierThresholds">): string {
  return `${c.version}:${fnv1a(canonicalRules(c))}`;
}

/**
 * Validate a (partial) override against the defaults and return the full configuration.
 * Throws ScoringConfigError naming the offending field; never echoes anything but the numbers in question.
 * Rules checked: field bounds, no unknown keys, weights sum to exactly 100, tier thresholds strictly descending
 * with at least `minTierGap` between neighbours.
 */
export function resolveScoringConfig(raw: unknown = {}): ScoringConfig {
  const parsed = scoringConfigSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    throw new ScoringConfigError(`Invalid scoring config: ${parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`);
  }
  const p = parsed.data;
  const weights = { ...DEFAULT_SCORE_WEIGHTS, ...(p.weights ?? {}) } as ScoreWeights;
  const penaltyCaps = { ...DEFAULT_PENALTY_CAPS, ...(p.penaltyCaps ?? {}) } as PenaltyCaps;
  const tierThresholds = { ...DEFAULT_TIER_THRESHOLDS, ...(p.tierThresholds ?? {}) } as TierThresholds;
  const totalPenaltyCap = p.totalPenaltyCap ?? DEFAULT_TOTAL_PENALTY_CAP;

  const problems: string[] = [];
  const total = sum(SCORE_COMPONENT_KEYS.map((k) => weights[k]));
  if (total !== SCORE_MAX) problems.push(`weights: must sum to ${SCORE_MAX} (got ${total})`);
  const order: ThresholdTier[] = ["S", "A", "B", "C"];
  for (let i = 0; i < order.length - 1; i++) {
    const hi = order[i]!;
    const lo = order[i + 1]!;
    if (tierThresholds[hi] - tierThresholds[lo] < SCORING_BOUNDS.minTierGap) {
      problems.push(`tierThresholds: ${hi} (${tierThresholds[hi]}) must be at least ${SCORING_BOUNDS.minTierGap} above ${lo} (${tierThresholds[lo]})`);
    }
  }
  if (problems.length) throw new ScoringConfigError(`Invalid scoring config: ${problems.join("; ")}`);

  const base = { version: SCORING_VERSION, weights, penaltyCaps, totalPenaltyCap, tierThresholds };
  return Object.freeze({
    ...base,
    id: scoringConfigId(base),
    weights: Object.freeze({ ...weights }),
    penaltyCaps: Object.freeze({ ...penaltyCaps }),
    tierThresholds: Object.freeze({ ...tierThresholds }),
  });
}

/** The default rule set (frozen). */
export const DEFAULT_SCORING_CONFIG: ScoringConfig = resolveScoringConfig({});

/**
 * Tier for a final score (0-100, after penalties). Boundaries are inclusive: a score equal to a threshold gets that tier.
 * A non-finite score is "unrated" (never a high tier by accident). This classifies the SCORE only: confidence and risk are separate.
 */
export function classifyTier(score: number, thresholds: Readonly<TierThresholds> = DEFAULT_TIER_THRESHOLDS): ScoreTier {
  if (!Number.isFinite(score)) return "unrated";
  if (score >= thresholds.S) return "S";
  if (score >= thresholds.A) return "A";
  if (score >= thresholds.B) return "B";
  if (score >= thresholds.C) return "C";
  return "unrated";
}
