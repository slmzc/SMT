import { describe, expect, it } from "vitest";
import { CANDIDATE_DEFAULT_PAGE_SIZE, eventMints, parseCandidateQuery } from "../src";

const MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

describe("parseCandidateQuery (M4.9a)", () => {
  it("returns safe defaults for empty input", () => {
    expect(parseCandidateQuery({})).toEqual({ sort: "priority", page: 1, pageSize: CANDIDATE_DEFAULT_PAGE_SIZE });
  });

  it("accepts valid values and trims them", () => {
    expect(parseCandidateQuery({ status: "queued", source: " seed:my-list ", token: MINT, sort: "discovered", page: "3", pageSize: "50" })).toEqual({
      status: "queued",
      source: "seed:my-list",
      token: MINT,
      sort: "discovered",
      page: 3,
      pageSize: 50,
    });
  });

  it.each([
    ["unknown status", { status: "smart-money" }, "status"],
    ["status in wrong case", { status: "QUEUED" }, "status"],
    ["source with spaces", { source: "bad source" }, "source"],
    ["source with injection characters", { source: "a,b);--" }, "source"],
    ["over-long source", { source: "x".repeat(101) }, "source"],
    ["short token", { token: "abc" }, "token"],
    ["token with a non-base58 character (0)", { token: "0".repeat(40) }, "token"],
  ])("drops %s and keeps the rest", (_n, params, key) => {
    const out = parseCandidateQuery({ ...params, status: key === "status" ? (params as { status: string }).status : "new" });
    expect(out).not.toHaveProperty(key === "status" ? "nothing" : key);
    if (key === "status") expect(out.status).toBeUndefined();
    else expect(out.status).toBe("new");
  });

  it("falls back to priority for an unknown sort", () => {
    expect(parseCandidateQuery({ sort: "score" }).sort).toBe("priority");
  });

  it.each([
    ["0", 1],
    ["-4", 1],
    ["1.5", 1],
    ["abc", 1],
    ["100001", 1],
    ["7", 7],
  ])("page=%s -> %s", (v, expected) => {
    expect(parseCandidateQuery({ page: v }).page).toBe(expected);
  });

  it.each([
    ["0", CANDIDATE_DEFAULT_PAGE_SIZE],
    ["101", CANDIDATE_DEFAULT_PAGE_SIZE],
    ["x", CANDIDATE_DEFAULT_PAGE_SIZE],
    ["1", 1],
    ["100", 100],
  ])("pageSize=%s -> %s", (v, expected) => {
    expect(parseCandidateQuery({ pageSize: v }).pageSize).toBe(expected);
  });

  it("uses the first value of a repeated param", () => {
    expect(parseCandidateQuery({ status: ["rejected", "queued"] }).status).toBe("rejected");
  });
});

describe("eventMints", () => {
  it("reads evidence mints and ignores malformed metadata", () => {
    expect(eventMints({ evidence: [{ mint: MINT }, { signature: "s" }, null, { mint: 5 }] as never })).toEqual([MINT]);
    expect(eventMints({})).toEqual([]);
    expect(eventMints({ evidence: "x" })).toEqual([]);
  });
});
