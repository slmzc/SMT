import { describe, expect, it } from "vitest";
import { CANDIDATE_STATUSES, type CandidateRecord, type DiscoveryEvent, type WalletDetail } from "@smia/shared";
import {
  QUALIFIED_LABEL,
  candidateEmptyView,
  candidateHref,
  candidateStatusView,
  priorityText,
  priorityTitle,
  toCandidateRow,
  truncateReason,
} from "../src/lib/candidate-view";

const cand = (over: Partial<CandidateRecord> = {}): CandidateRecord => ({
  id: "c1", walletId: "w1", status: "queued", reasonCode: null, reason: null, priority: 71.6, priorityVersion: "prio-1",
  priorityComponents: { corroboration: 10, base: 40 }, attempts: 0, nextAttemptAt: null, leaseUntil: null, lastError: null,
  qualificationVersion: null, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-02T00:00:00Z", statusChangedAt: "2026-01-02T00:00:00Z", ...over,
});
const ev = (source: string, seenAt: string, reason = `found by ${source}`): DiscoveryEvent => ({ id: source + seenAt, source, reason, dedupeKey: source, seenAt, metadata: {} });
const wallet = (provenance: DiscoveryEvent[], synthetic = false): WalletDetail =>
  ({ id: "w1", address: "So11111111111111111111111111111111111111112", isSynthetic: synthetic, provenance } as unknown as WalletDetail);

describe("labels", () => {
  it("priority is always labelled as processing order only", () => {
    expect(priorityText(71.6)).toBe("Priority 72 — processing order only");
    expect(priorityTitle(70, "prio-1", { b: 2, a: 10 })).toBe("Processing order only, not a score (prio-1). Components: a +10, b +2.");
    expect(priorityTitle(70, null, {})).toBe("Processing order only, not a score.");
  });
  it("qualified is a preliminary screen, other statuses carry no note", () => {
    expect(candidateStatusView("qualified").note).toBe(QUALIFIED_LABEL);
    for (const s of CANDIDATE_STATUSES.filter((x) => x !== "qualified")) expect(candidateStatusView(s).note).toBeNull();
  });
  it("never says smart money", () => {
    const all = [QUALIFIED_LABEL, priorityText(5), candidateEmptyView(true).body, candidateEmptyView(false).body, ...CANDIDATE_STATUSES.map((s) => candidateStatusView(s).text)];
    for (const t of all) expect(t.toLowerCase()).not.toContain("smart money");
  });
  it("truncates reasons", () => {
    expect(truncateReason("  a   b\n c ")).toBe("a b c");
    expect(truncateReason("x".repeat(300)).length).toBe(160);
    expect(truncateReason(null)).toBe("");
  });
});

describe("toCandidateRow", () => {
  it("uses the discovery reason and first two sources + count", () => {
    const r = toCandidateRow(cand(), wallet([ev("seed:a", "2026-01-03"), ev("early-buyers", "2026-01-01"), ev("funders", "2026-01-02"), ev("funders", "2026-01-04")]));
    expect(r.reason).toBe("found by early-buyers");
    expect(r.reasonIsDecision).toBe(false);
    expect(r.sources).toEqual(["early-buyers", "funders"]);
    expect(r.sourceCount).toBe(3);
    expect(r.moreSources).toBe(1);
    expect(r.priorityText).toContain("processing order only");
  });
  it("prefers the decision reason and keeps the code", () => {
    const r = toCandidateRow(cand({ status: "rejected", reasonCode: "insufficient_activity", reason: "only 4 swaps" }), wallet([ev("funders", "2026-01-01")], true));
    expect(r.reason).toBe("only 4 swaps");
    expect(r.reasonIsDecision).toBe(true);
    expect(r.reasonCode).toBe("insufficient_activity");
    expect(r.synthetic).toBe(true);
  });
  it("survives a missing wallet", () => {
    const r = toCandidateRow(cand(), null);
    expect(r.address).toBeNull();
    expect(r.sourceCount).toBe(0);
    expect(r.reason).toBe("No reason stored");
  });
});

describe("empty state + href", () => {
  it("tells filtered from empty", () => {
    expect(candidateEmptyView(true).title).toBe("No candidates match");
    expect(candidateEmptyView(false).title).toBe("No candidates yet");
  });
  it("omits defaults and keeps filters", () => {
    expect(candidateHref("/radar/candidates", {})).toBe("/radar/candidates");
    expect(candidateHref("/radar/candidates", { status: "qualified", source: "funders", sort: "priority", token: "T".repeat(30) }, { page: 3 })).toBe(
      `/radar/candidates?status=qualified&source=funders&token=${"T".repeat(30)}&page=3`,
    );
    expect(candidateHref("/radar/candidates", { sort: "updated", page: 1 })).toBe("/radar/candidates?sort=updated");
  });
});
