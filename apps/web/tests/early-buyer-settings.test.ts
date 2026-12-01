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
