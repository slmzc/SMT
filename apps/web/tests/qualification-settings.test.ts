import { describe, expect, it } from "vitest";
import { parseQualificationForm } from "../src/lib/qualification-settings";

const form = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });

describe("parseQualificationForm", () => {
  it("blank = defaults (empty rules); unchanged vs stored = no change", () => {
    expect(parseQualificationForm(form({}), {})).toEqual({ ok: true, changed: false, rules: {} });
    expect(parseQualificationForm(form({ minSwaps: "5" }), { minSwaps: 5 })).toMatchObject({ ok: true, changed: false });
  });
  it("accepts values inside bounds, inclusive; clearing a stored value counts as a change", () => {
    expect(parseQualificationForm(form({ minSwaps: "1", minDistinctTokens: "100", minActiveDays: "365" }), {})).toEqual({ ok: true, changed: true, rules: { minSwaps: 1, minDistinctTokens: 100, minActiveDays: 365 } });
    expect(parseQualificationForm(form({}), { minSwaps: 5 })).toMatchObject({ ok: true, changed: true, rules: {} });
  });
  it("rejects 0, above hard max and non-numbers with field errors", () => {
    const r = parseQualificationForm(form({ minSwaps: "0", minDistinctTokens: "101", minActiveDays: "abc" }), {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["minActiveDays", "minDistinctTokens", "minSwaps"]);
    expect(parseQualificationForm(form({ minSwaps: "1001" }), {}).ok).toBe(false);
    expect(parseQualificationForm(form({ minSwaps: "-3" }), {}).ok).toBe(false);
    expect(parseQualificationForm(form({ minSwaps: "5.5" }), {}).ok).toBe(false);
  });
});
