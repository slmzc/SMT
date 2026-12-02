import { describe, expect, it } from "vitest";
import { parseTokenSettingsForm } from "../src/lib/token-settings-form";

const form = (o: Record<string, string>) => ({ get: (k: string) => (k in o ? o[k] : null) });
// Unchecked checkboxes are absent from FormData; defaults are both `true`, so the baseline form checks them.
const base = { failOnActiveMintAuthority: "on", failOnActiveFreezeAuthority: "on" };

describe("token settings form", () => {
  it("blank fields and default values store nothing", () => {
    const r = parseTokenSettingsForm(form({ ...base, minLiquidityUsd: "5000" }), {});
    expect(r).toEqual({ ok: true, changed: false, values: {} });
  });
  it("stores only values that differ from the defaults, and unchecking a boolean is a change", () => {
    const r = parseTokenSettingsForm(form({ failOnActiveMintAuthority: "on", minLiquidityUsd: "8000", minUniqueBuyers: "15" }), {});
    expect(r).toMatchObject({ ok: true, changed: true, values: { minLiquidityUsd: 8000, minUniqueBuyers: 15, failOnActiveFreezeAuthority: false } });
  });
  it("rejects bad numbers and contradictory combinations per field", () => {
    const bad = parseTokenSettingsForm(form({ ...base, minLiquidityUsd: "abc", minUniqueBuyers: "2.5" }), {});
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(["minLiquidityUsd", "minUniqueBuyers"]);
    const combo = parseTokenSettingsForm(form({ ...base, failLiquidityUsd: "9000" }), {});
    expect(combo.ok).toBe(false);
    if (!combo.ok) expect(combo.errors.failLiquidityUsd).toBeTruthy();
  });
  it("reports no change when the submitted values equal what is stored", () => {
    const r = parseTokenSettingsForm(form({ ...base, minLiquidityUsd: "8000" }), { minLiquidityUsd: 8000 });
    expect(r).toMatchObject({ ok: true, changed: false });
  });
});
