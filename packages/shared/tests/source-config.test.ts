import { describe, expect, it } from "vitest";
import { DISCOVERY_DEFAULTS, DISCOVERY_HARD_MAX, DISCOVERY_SOURCE_KINDS, SourceConfigError, resolveSourceConfig, sourceConfigSchema } from "../src";

describe("resolveSourceConfig defaults (plan section 6)", () => {
  it("token-scan sources: 10 API calls, 6h interval, 50 candidates per run", () => {
    for (const k of ["early-buyers", "launch-participants", "top-traders"] as const) {
      const c = resolveSourceConfig(k, {});
      expect(c.maxApiCallsPerRun).toBe(10);
      expect(c.minIntervalMinutes).toBe(360);
      expect(c.maxCandidatesPerRun).toBe(DISCOVERY_DEFAULTS.maxCandidatesPerRunPerSource);
    }
  });

  it("holders: 5 calls / 24h; internal sources: 0 calls / 1h", () => {
    expect(resolveSourceConfig("large-holders")).toMatchObject({ maxApiCallsPerRun: 5, minIntervalMinutes: 1440 });
    for (const k of ["seed", "monitored-counterparties", "funders", "cluster-members", "recurrence"] as const) {
      expect(resolveSourceConfig(k)).toMatchObject({ maxApiCallsPerRun: 0, minIntervalMinutes: 60 });
    }
  });

  it("K / window / N / thresholds and inference default", () => {
    const c = resolveSourceConfig("early-buyers");
    expect([c.earlyBuyersK, c.launchWindowMinutes, c.topTradersN, c.holdersN]).toEqual([30, 60, 20, 20]);
    expect([c.minEvidenceCount, c.minConfidence, c.includeInference]).toEqual([3, 0.4, false]);
  });

  it("knows every registered source kind", () => {
    for (const k of DISCOVERY_SOURCE_KINDS) expect(() => resolveSourceConfig(k)).not.toThrow();
  });

  it("applies overrides within bounds", () => {
    const c = resolveSourceConfig("top-traders", { topTradersN: 50, maxApiCallsPerRun: 20, minIntervalMinutes: 30 });
    expect([c.topTradersN, c.maxApiCallsPerRun, c.minIntervalMinutes]).toEqual([50, 20, 30]);
  });
});

describe("resolveSourceConfig bounds", () => {
  const bad = (kind: Parameters<typeof resolveSourceConfig>[0], cfg: unknown) => expect(() => resolveSourceConfig(kind, cfg)).toThrow(SourceConfigError);

  it("rejects values above the hard maxima", () => {
    bad("early-buyers", { earlyBuyersK: DISCOVERY_HARD_MAX.earlyBuyersK + 1 });
    bad("top-traders", { topTradersN: DISCOVERY_HARD_MAX.topTradersN + 1 });
    bad("early-buyers", { maxCandidatesPerRun: DISCOVERY_HARD_MAX.maxCandidatesPerRun + 1 });
    bad("early-buyers", { maxApiCallsPerRun: DISCOVERY_HARD_MAX.maxApiCallsPerRun + 1 });
    bad("early-buyers", { launchWindowMinutes: DISCOVERY_HARD_MAX.launchWindowMinutes + 1 });
    bad("early-buyers", { minIntervalMinutes: DISCOVERY_HARD_MAX.minIntervalMinutes + 1 });
  });

  it("rejects values below the minimum, non-integers and wrong types", () => {
    bad("early-buyers", { earlyBuyersK: 0 });
    bad("early-buyers", { minIntervalMinutes: 4 });
    bad("early-buyers", { earlyBuyersK: 1.5 });
    bad("early-buyers", { earlyBuyersK: "30" });
    bad("funders", { minConfidence: 1.2 });
    bad("funders", { includeInference: "no" });
  });

  it("rejects unknown keys (strict) and non-objects", () => {
    bad("seed", { surprise: 1 });
    bad("seed", "nope");
    bad("seed", [1, 2]);
  });

  it("zero-call sources cannot be given a provider budget; holders are capped at 20", () => {
    bad("seed", { maxApiCallsPerRun: 1 });
    bad("recurrence", { maxApiCallsPerRun: 5 });
    bad("large-holders", { maxApiCallsPerRun: 21 });
    expect(resolveSourceConfig("large-holders", { maxApiCallsPerRun: 20 }).maxApiCallsPerRun).toBe(20);
  });

  it("error text names the field and never echoes the value", () => {
    try {
      resolveSourceConfig("early-buyers", { earlyBuyersK: 99999 });
      throw new Error("should have thrown");
    } catch (e) {
      expect((e as Error).message).toContain("earlyBuyersK");
      expect((e as Error).message).not.toContain("99999");
    }
  });

  it("schema alone accepts a partial valid object", () => {
    expect(sourceConfigSchema.safeParse({ holdersN: 10 }).success).toBe(true);
    expect(sourceConfigSchema.safeParse({}).success).toBe(true);
  });
});
