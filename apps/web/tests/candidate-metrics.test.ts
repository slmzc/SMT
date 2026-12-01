import { describe, expect, it } from "vitest";
import { NOT_INVESTIGATED_TEXT, UNREADABLE_METRICS_TEXT, coverageLabel, groupRejected, reasonNote, toMetricsView } from "../src/lib/candidate-view";

const snap = (complete: boolean, extra: Record<string, unknown> = {}) => ({
  capturedAt: "2026-01-02T00:00:00Z",
  source: "helius",
  metrics: { trades: { total: 12, tokens: 4 }, activity: { activeDays: 5 } } as Record<string, unknown>,
  coverage: { historyComplete: complete, pagesFetched: 2, ...extra } as Record<string, unknown>,
});

describe("coverageLabel", () => {
  it("is PARTIAL unless the history is complete", () => {
    expect(coverageLabel(true)).toBe("COMPLETE");
    expect(coverageLabel(false)).toBe("PARTIAL");
  });
});

describe("toMetricsView", () => {
  it("no snapshot -> explicit state, no numbers", () => {
    const v = toMetricsView(undefined);
    expect(v).toEqual({ state: "none", text: NOT_INVESTIGATED_TEXT });
    expect(JSON.stringify(toMetricsView(null))).not.toMatch(/\d/);
  });
  it("complete and partial snapshots", () => {
    const c = toMetricsView(snap(true));
    expect(c).toMatchObject({ state: "stored", swaps: 12, tokens: 4, activeDays: 5, coverage: "COMPLETE", pagesFetched: 2 });
    const p = toMetricsView(snap(false));
    expect(p).toMatchObject({ state: "stored", coverage: "PARTIAL" });
    expect(p.state === "stored" && p.coverageHint).toMatch(/PARTIAL/);
    expect(p.state === "stored" && p.coverageHint).toMatch(/understate/);
  });
  it("malformed snapshot -> unreadable, no numbers", () => {
    const bad = { ...snap(true), metrics: { trades: { total: "x" } } };
    expect(toMetricsView(bad)).toEqual({ state: "unreadable", text: UNREADABLE_METRICS_TEXT });
    expect(toMetricsView({ ...snap(true), coverage: {} }).state).toBe("unreadable");
  });
});

describe("reasonNote", () => {
  it("explains insufficient_observed_data as not weak, and retry_exhausted as not a judgement", () => {
    expect(reasonNote("insufficient_observed_data")).toMatch(/not mean the wallet is weak/);
    expect(reasonNote("insufficient_observed_data")).toMatch(/more history pages/);
    expect(reasonNote("retry_exhausted")).toMatch(/not a judgement/);
    expect(reasonNote("manual")).toBeNull();
    expect(reasonNote(null)).toBeNull();
  });
});

describe("groupRejected", () => {
  const r = (reasonCode: string | null, id: string) => ({ reasonCode, id });
  it("puts retry_exhausted first and groups the rest by size then code", () => {
    const g = groupRejected([r("manual", "1"), r("insufficient_activity", "2"), r("retry_exhausted", "3"), r("insufficient_activity", "4"), r(null, "5"), r("insufficient_activity", "6")]);
    expect(g.map((x) => x.code)).toEqual(["retry_exhausted", "insufficient_activity", "manual", "unspecified"]);
    expect(g[0]?.separate).toBe(true);
    expect(g[1]?.rows.map((x) => x.id)).toEqual(["2", "4", "6"]);
    expect(g.slice(1).every((x) => !x.separate)).toBe(true);
  });
  it("empty in, empty out", () => expect(groupRejected([])).toEqual([]));
});
