import { describe, expect, it } from "vitest";
import {
  COMPONENT_LABELS,
  DEFAULT_PENALTY_CAPS,
  DEFAULT_SCORE_WEIGHTS,
  DEFAULT_SCORING_CONFIG,
  DEFAULT_TIER_THRESHOLDS,
  PENALTY_LABELS,
  SCORE_COMPONENT_KEYS,
  SCORE_MAX,
  SCORE_PENALTY_KEYS,
  SCORING_VERSION,
  TIER_LABELS,
  ScoringConfigError,
  classifyTier,
  resolveScoringConfig,
  scoringConfigId,
} from "../src/scoring-config";

describe("M5a scoring config: defaults", () => {
  it("has the eight roadmap components with weights 20/15/15/15/10/10/10/5 summing to 100", () => {
    expect(SCORE_COMPONENT_KEYS).toHaveLength(8);
    expect(SCORE_COMPONENT_KEYS.map((k) => DEFAULT_SCORE_WEIGHTS[k])).toEqual([20, 15, 15, 15, 10, 10, 10, 5]);
    expect(SCORE_COMPONENT_KEYS.reduce((a, k) => a + DEFAULT_SCORE_WEIGHTS[k], 0)).toBe(SCORE_MAX);
  });

  it("has the seven separate penalties, each with a label and a cap", () => {
    expect(SCORE_PENALTY_KEYS).toHaveLength(7);
    for (const k of SCORE_PENALTY_KEYS) {
      expect(PENALTY_LABELS[k]).toBeTruthy();
      expect(DEFAULT_PENALTY_CAPS[k]).toBeGreaterThan(0);
    }
    for (const k of SCORE_COMPONENT_KEYS) expect(COMPONENT_LABELS[k]).toBeTruthy();
  });

  it("default config resolves, is frozen and carries version + id", () => {
    expect(DEFAULT_SCORING_CONFIG.version).toBe(SCORING_VERSION);
    expect(DEFAULT_SCORING_CONFIG.id).toMatch(/^score-1:[0-9a-f]{8}$/);
    expect(Object.isFrozen(DEFAULT_SCORING_CONFIG)).toBe(true);
    expect(Object.isFrozen(DEFAULT_SCORING_CONFIG.weights)).toBe(true);
    expect(DEFAULT_SCORING_CONFIG.tierThresholds).toEqual(DEFAULT_TIER_THRESHOLDS);
  });

  it("no label promises results (AGENTS.md: no 'guaranteed' / 'profitable' wording)", () => {
    const all = [...Object.values(TIER_LABELS), ...Object.values(COMPONENT_LABELS), ...Object.values(PENALTY_LABELS)].join(" ").toLowerCase();
    expect(all).not.toMatch(/\b(guarantee[ds]?|profitable|safe|sure|will win)\b/);
  });
});

describe("M5a scoring config: determinism and identity", () => {
  it("same input => same id; the id does not depend on key order", () => {
    const a = resolveScoringConfig({ tierThresholds: { S: 90, A: 75 } });
    const b = resolveScoringConfig({ tierThresholds: { A: 75, S: 90 } });
    expect(a.id).toBe(b.id);
    expect(resolveScoringConfig({}).id).toBe(DEFAULT_SCORING_CONFIG.id);
    expect(resolveScoringConfig(undefined).id).toBe(DEFAULT_SCORING_CONFIG.id);
    expect(resolveScoringConfig(null).id).toBe(DEFAULT_SCORING_CONFIG.id);
  });

  it("any rule change => different id (so a stored score can name the exact rules it used)", () => {
    const base = DEFAULT_SCORING_CONFIG.id;
    expect(resolveScoringConfig({ tierThresholds: { S: 86 } }).id).not.toBe(base);
    expect(resolveScoringConfig({ penaltyCaps: { drawdown: 11 } }).id).not.toBe(base);
    expect(resolveScoringConfig({ totalPenaltyCap: 41 }).id).not.toBe(base);
    expect(resolveScoringConfig({ weights: { consistency: 25, earlyEntry: 10 } }).id).not.toBe(base);
  });

  it("scoringConfigId recomputes the stored id", () => {
    expect(scoringConfigId(DEFAULT_SCORING_CONFIG)).toBe(DEFAULT_SCORING_CONFIG.id);
  });

  it("an override never mutates the defaults", () => {
    resolveScoringConfig({ weights: { consistency: 25, earlyEntry: 10 }, tierThresholds: { S: 95 } });
    expect(DEFAULT_SCORE_WEIGHTS.consistency).toBe(20);
    expect(DEFAULT_TIER_THRESHOLDS.S).toBe(85);
  });
});

describe("M5a scoring config: validation", () => {
  it("accepts a rebalanced weight set that still sums to 100 (including decimals)", () => {
    const c = resolveScoringConfig({ weights: { consistency: 22.5, earlyEntry: 12.5 } });
    expect(c.weights.consistency).toBe(22.5);
    expect(c.weights.earlyEntry).toBe(12.5);
    expect(SCORE_COMPONENT_KEYS.reduce((a, k) => a + c.weights[k], 0)).toBe(100);
  });

  it("rejects weights that do not sum to 100", () => {
    expect(() => resolveScoringConfig({ weights: { consistency: 21 } })).toThrow(/sum to 100 \(got 101\)/);
    expect(() => resolveScoringConfig({ weights: { consistency: 19 } })).toThrow(ScoringConfigError);
  });

  it("rejects out-of-bounds, negative, NaN and non-numeric values, naming the field", () => {
    expect(() => resolveScoringConfig({ weights: { consistency: 41 } })).toThrow(/weights\.consistency/);
    expect(() => resolveScoringConfig({ weights: { consistency: -1 } })).toThrow(/weights\.consistency/);
    expect(() => resolveScoringConfig({ weights: { consistency: Number.NaN } })).toThrow(ScoringConfigError);
    expect(() => resolveScoringConfig({ weights: { consistency: "20" } })).toThrow(/weights\.consistency/);
    expect(() => resolveScoringConfig({ penaltyCaps: { drawdown: 31 } })).toThrow(/penaltyCaps\.drawdown/);
    expect(() => resolveScoringConfig({ totalPenaltyCap: 61 })).toThrow(/totalPenaltyCap/);
    expect(() => resolveScoringConfig({ tierThresholds: { C: 5 } })).toThrow(/tierThresholds\.C/);
    expect(() => resolveScoringConfig({ tierThresholds: { S: 101 } })).toThrow(/tierThresholds\.S/);
  });

  it("rejects unknown keys at every level (a typo never falls back to a default)", () => {
    expect(() => resolveScoringConfig({ wieghts: {} })).toThrow(/Unrecognized key/);
    expect(() => resolveScoringConfig({ weights: { consistancy: 20 } })).toThrow(/Unrecognized key/);
    expect(() => resolveScoringConfig({ tierThresholds: { D: 20 } })).toThrow(/Unrecognized key/);
    expect(() => resolveScoringConfig("nope")).toThrow(ScoringConfigError);
  });

  it("requires tier thresholds strictly descending S > A > B > C", () => {
    expect(() => resolveScoringConfig({ tierThresholds: { A: 85 } })).toThrow(/S \(85\) must be at least 1 above A \(85\)/);
    expect(() => resolveScoringConfig({ tierThresholds: { B: 71 } })).toThrow(/A \(70\) must be at least 1 above B \(71\)/);
    expect(() => resolveScoringConfig({ tierThresholds: { C: 60 } })).toThrow(/B \(55\) must be at least 1 above C \(60\)/);
    expect(resolveScoringConfig({ tierThresholds: { S: 80, A: 65, B: 50, C: 35 } }).tierThresholds).toEqual({ S: 80, A: 65, B: 50, C: 35 });
  });

  it("reports every cross-field problem at once", () => {
    try {
      resolveScoringConfig({ weights: { consistency: 25 }, tierThresholds: { A: 90 } });
      throw new Error("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(ScoringConfigError);
      expect((e as Error).message).toMatch(/weights/);
      expect((e as Error).message).toMatch(/tierThresholds/);
    }
  });
});

describe("M5a classifyTier", () => {
  it("classifies with inclusive boundaries", () => {
    expect(classifyTier(100)).toBe("S");
    expect(classifyTier(85)).toBe("S");
    expect(classifyTier(84.99)).toBe("A");
    expect(classifyTier(70)).toBe("A");
    expect(classifyTier(69.99)).toBe("B");
    expect(classifyTier(55)).toBe("B");
    expect(classifyTier(54.99)).toBe("C");
    expect(classifyTier(40)).toBe("C");
    expect(classifyTier(39.99)).toBe("unrated");
    expect(classifyTier(0)).toBe("unrated");
    expect(classifyTier(-5)).toBe("unrated");
  });

  it("never gives a high tier to a non-finite score", () => {
    expect(classifyTier(Number.NaN)).toBe("unrated");
    expect(classifyTier(Number.POSITIVE_INFINITY)).toBe("unrated");
  });

  it("uses configured thresholds", () => {
    const t = resolveScoringConfig({ tierThresholds: { S: 95, A: 80, B: 60, C: 45 } }).tierThresholds;
    expect(classifyTier(90, t)).toBe("A");
    expect(classifyTier(90)).toBe("S");
    expect(classifyTier(44, t)).toBe("unrated");
  });

  it("is deterministic for the same input", () => {
    for (const s of [0, 12.3, 40, 55.5, 70, 99.9]) expect(classifyTier(s)).toBe(classifyTier(s));
  });
});
