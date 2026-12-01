import { describe, expect, it } from "vitest";
import { fieldLimits, isSourceConfigurable, parseSourceForm } from "../src/lib/source-settings";

const form = (o: Record<string, string>) => ({ get: (k: string) => (k in o ? o[k] : null) });
const cur = (config: Record<string, unknown> = {}, enabled = true) => ({ enabled, config });

describe("fieldLimits", () => {
  it("uses each kind's bounds", () => {
    expect(fieldLimits("early-buyers").maxApiCallsPerRun).toEqual({ min: 0, max: 50, default: 10 });
    expect(fieldLimits("large-holders").maxApiCallsPerRun).toEqual({ min: 0, max: 20, default: 5 });
    expect(fieldLimits("funders").maxApiCallsPerRun).toBeNull();
    expect(fieldLimits("funders").minIntervalMinutes).toEqual({ min: 5, max: 10080, default: 60 });
    expect(fieldLimits("top-traders").maxCandidatesPerRun).toEqual({ min: 1, max: 200, default: 50 });
  });
});

describe("parseSourceForm", () => {
  it("builds a patch with the changed parts only", () => {
    const r = parseSourceForm("early-buyers", form({ enabled: "true", minIntervalMinutes: "120", maxCandidatesPerRun: "40", maxApiCallsPerRun: "8" }), cur());
    expect(r).toEqual({ ok: true, changed: true, patch: { config: { minIntervalMinutes: 120, maxCandidatesPerRun: 40, maxApiCallsPerRun: 8 } } });
  });
  it("enabled toggle alone", () => {
    expect(parseSourceForm("funders", form({ enabled: "false" }), cur())).toEqual({ ok: true, changed: true, patch: { enabled: false } });
  });
  it("unchanged save produces no patch (so no audit entry)", () => {
    const r = parseSourceForm("early-buyers", form({ enabled: "true", maxApiCallsPerRun: "8" }), cur({ maxApiCallsPerRun: 8 }));
    expect(r).toEqual({ ok: true, changed: false, patch: {} });
  });
  it("blank = default (key removed) and unrelated keys are preserved", () => {
    const r = parseSourceForm("early-buyers", form({ enabled: "true", maxApiCallsPerRun: "" }), cur({ maxApiCallsPerRun: 8, earlyBuyersK: 25 }));
    expect(r).toEqual({ ok: true, changed: true, patch: { config: { earlyBuyersK: 25 } } });
  });
  it("rejects out-of-bounds, fractional and non-numeric values with field messages", () => {
    const r = parseSourceForm("early-buyers", form({ enabled: "true", minIntervalMinutes: "4", maxCandidatesPerRun: "201", maxApiCallsPerRun: "51" }), cur());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["maxApiCallsPerRun", "maxCandidatesPerRun", "minIntervalMinutes"]);
    for (const bad of ["1.5", "abc", "1e3", "-1", "10081"]) {
      expect(parseSourceForm("early-buyers", form({ enabled: "true", minIntervalMinutes: bad }), cur()).ok).toBe(false);
    }
  });
  it("boundary values are accepted", () => {
    const r = parseSourceForm("early-buyers", form({ enabled: "true", minIntervalMinutes: "5", maxCandidatesPerRun: "200", maxApiCallsPerRun: "0" }), cur());
    expect(r.ok).toBe(true);
  });
  it("large-holders is capped at 20 API calls, token scans at 50", () => {
    expect(parseSourceForm("large-holders", form({ enabled: "true", maxApiCallsPerRun: "21" }), cur()).ok).toBe(false);
    expect(parseSourceForm("large-holders", form({ enabled: "true", maxApiCallsPerRun: "20" }), cur()).ok).toBe(true);
    expect(parseSourceForm("top-traders", form({ enabled: "true", maxApiCallsPerRun: "50" }), cur()).ok).toBe(true);
  });
  it("a source with no provider calls refuses an API-call value", () => {
    const r = parseSourceForm("funders", form({ enabled: "true", maxApiCallsPerRun: "3" }), cur());
    expect(r.ok).toBe(false);
  });
  it("cluster-members cannot be changed", () => {
    expect(isSourceConfigurable("cluster-members")).toBe(false);
    const r = parseSourceForm("cluster-members", form({ enabled: "false" }), cur());
    expect(r).toMatchObject({ ok: false, errors: { form: expect.stringMatching(/M6/) } });
  });
  it("unknown source ids are refused", () => {
    expect(parseSourceForm("nope", form({}), cur()).ok).toBe(false);
  });
});
