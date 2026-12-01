import { describe, expect, it } from "vitest";
import { isProviderId, PROVIDER_IDS } from "../src/providers";

describe("SMR-M1 provider abstraction", () => {
  it("exposes the expected provider ids", () => {
    expect(PROVIDER_IDS).toContain("auto");
    expect(PROVIDER_IDS).toContain("helius");
    expect(PROVIDER_IDS).toContain("dexscreener");
    expect(PROVIDER_IDS).toContain("none");
  });
  it("validates provider ids safely", () => {
    expect(isProviderId("helius")).toBe(true);
    expect(isProviderId("unknown")).toBe(false);
    expect(isProviderId(42)).toBe(false);
  });
});
