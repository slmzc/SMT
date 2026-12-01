import { describe, expect, it } from "vitest";
import type { DiscoveryRunRecord } from "@smia/shared";
import { durationText, parseRejectionFilter, toAuditRow, toRunRow } from "../src/lib/history-view";

const run = (over: Partial<DiscoveryRunRecord> = {}): DiscoveryRunRecord => ({
  id: "r1", trigger: "manual", status: "partial", actor: "user:radar", startedAt: "2026-01-01T00:00:00Z", finishedAt: "2026-01-01T00:01:05Z",
  sourceStats: [
    { source: "early-buyers", outcome: "ran", candidates: 10, created: 4, alreadyKnown: 5, rejected: 1, dropped: 0, apiCalls: 3 },
    { source: "funders", outcome: "skipped_cadence", candidates: 0, created: 0, alreadyKnown: 0, rejected: 0, dropped: 0, apiCalls: 0, note: "ran 5 min ago" },
  ],
  apiCalls: 3, errors: [{ source: "large-holders", code: "rate_limited", message: "HTTP 429" }], partialReasons: ["daily budget reached"], ...over,
});

describe("parseRejectionFilter", () => {
  it("accepts a pre-wallet code, drops anything else", () => {
    expect(parseRejectionFilter({ reason: "known_entity" })).toEqual({ reasonCode: "known_entity" });
    expect(parseRejectionFilter({ reason: ["missing_evidence", "x"] })).toEqual({ reasonCode: "missing_evidence" });
    expect(parseRejectionFilter({ reason: "manual" })).toEqual({});
    expect(parseRejectionFilter({ reason: "" })).toEqual({});
    expect(parseRejectionFilter({})).toEqual({});
  });
});

describe("toRunRow", () => {
  it("totals, duplicates, partial reasons and errors", () => {
    const r = toRunRow(run());
    expect(r.tone).toBe("warn");
    expect(r.duration).toBe("1m 5s");
    expect(r.totals).toEqual({ created: 4, duplicate: 5, rejected: 1 });
    expect(r.sources[0]).toMatchObject({ source: "early-buyers", duplicate: 5, tone: "good" });
    expect(r.sources[1]?.note).toBe("ran 5 min ago");
    expect(r.problems).toEqual(["daily budget reached", "large-holders: rate_limited — HTTP 429"]);
  });
  it("finishedAt null: running vs never closed, no invented duration", () => {
    const a = toRunRow(run({ status: "running", finishedAt: null }));
    expect(a.finishedText).toBe("running…");
    expect(a.duration).toBe("—");
    expect(toRunRow(run({ status: "failed", finishedAt: null })).finishedText).toBe("—");
  });
  it("no source stats / errors", () => {
    const r = toRunRow(run({ sourceStats: [], errors: [], partialReasons: [], status: "complete" }));
    expect(r.sources).toEqual([]);
    expect(r.problems).toEqual([]);
    expect(r.tone).toBe("good");
  });
});

describe("durationText / toAuditRow", () => {
  it("handles seconds, negatives and nulls", () => {
    expect(durationText("2026-01-01T00:00:00Z", "2026-01-01T00:00:09Z")).toBe("9s");
    expect(durationText("2026-01-01T00:00:10Z", "2026-01-01T00:00:00Z")).toBe("—");
    expect(durationText("2026-01-01T00:00:00Z", null)).toBe("—");
  });
  it("truncates detail and hides empty detail", () => {
    expect(toAuditRow({ at: "t", actor: "user", action: "discovery.pause", detail: {} }).detail).toBe("");
    const long = toAuditRow({ at: "t", actor: "user", action: "a", detail: { x: "y".repeat(500) } }, 50);
    expect(long.detail.length).toBe(50);
    expect(long.detail.endsWith("…")).toBe(true);
  });
});
