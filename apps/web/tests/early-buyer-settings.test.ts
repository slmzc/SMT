import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("../src/lib/repository", () => ({}));
vi.mock("../src/lib/helius", () => ({ HeliusProvider: class {} }));
import { earlyBuyerSettingsFromEnv } from "../src/lib/token-extraction";

describe("early buyer env settings", () => {
  it("reads valid values", () => expect(earlyBuyerSettingsFromEnv({ SMR_EARLY_BUYER_TOP_N: "30", SMR_EARLY_BUYER_WINDOW_MINUTES: "60" })).toEqual({ topN: 30, windowMinutes: 60 }));
  it("ignores invalid values so defaults apply", () => {
    expect(earlyBuyerSettingsFromEnv({ SMR_EARLY_BUYER_TOP_N: "0", SMR_EARLY_BUYER_WINDOW_MINUTES: "-5" })).toEqual({});
    expect(earlyBuyerSettingsFromEnv({ SMR_EARLY_BUYER_TOP_N: "abc" })).toEqual({});
    expect(earlyBuyerSettingsFromEnv({})).toEqual({});
  });
  it("allows window 0 (disabled)", () => expect(earlyBuyerSettingsFromEnv({ SMR_EARLY_BUYER_WINDOW_MINUTES: "0" })).toEqual({ windowMinutes: 0 }));
});

import { extractionLimitsFromEnv } from "../src/lib/token-extraction";

describe("resumable extraction env limits (SMR-M5)", () => {
  it("reads valid values", () =>
    expect(extractionLimitsFromEnv({ SMR_EXTRACTION_MAX_PAGES_PER_RUN: "5", SMR_EXTRACTION_MAX_PAGES_TOTAL: "40", SMR_EXTRACTION_MAX_FAILURES: "2" })).toEqual({ maxPagesPerRun: 5, maxPagesTotal: 40, maxConsecutiveFailures: 2 }));
  it("ignores invalid and out-of-range values so defaults apply", () => {
    expect(extractionLimitsFromEnv({ SMR_EXTRACTION_MAX_PAGES_PER_RUN: "0", SMR_EXTRACTION_MAX_PAGES_TOTAL: "201", SMR_EXTRACTION_MAX_FAILURES: "abc" })).toEqual({});
    expect(extractionLimitsFromEnv({ SMR_EXTRACTION_MAX_PAGES_TOTAL: "1.5" })).toEqual({});
    expect(extractionLimitsFromEnv({})).toEqual({});
  });
  it("accepts the bounds", () =>
    expect(extractionLimitsFromEnv({ SMR_EXTRACTION_MAX_PAGES_PER_RUN: "50", SMR_EXTRACTION_MAX_PAGES_TOTAL: "1", SMR_EXTRACTION_MAX_FAILURES: "10" })).toEqual({ maxPagesPerRun: 50, maxPagesTotal: 1, maxConsecutiveFailures: 10 }));
});
