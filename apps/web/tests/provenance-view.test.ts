import { describe, expect, it } from "vitest";
import type { DiscoveryEvent } from "@smia/shared";
import { NO_EVIDENCE_TEXT, USER_SUPPLIED_TEXT, parseEvidence, toCandidateSummary, toProvenanceView, toStatusHistory } from "../src/lib/provenance-view";

const SIG = "5".repeat(88);
const MINT = "So11111111111111111111111111111111111111112";
const ev = (source: string, metadata: Record<string, unknown>): DiscoveryEvent => ({ id: "e1", source, reason: "r", dedupeKey: "k", seenAt: "2026-01-01T00:00:00Z", metadata });

describe("parseEvidence", () => {
  it("reads signature, mint, time, amount, note and builds explorer links", () => {
    const [e] = parseEvidence({ evidence: [{ signature: SIG, mint: MINT, time: "2026-01-01T00:00:00Z", amount: 2.5, note: "first buy" }] });
    expect(e).toMatchObject({ signature: SIG, signatureUrl: `https://solscan.io/tx/${SIG}`, mint: MINT, mintUrl: `https://solscan.io/token/${MINT}`, amount: 2.5, note: "first buy" });
  });
  it("never links a malformed signature or a non-solana chain", () => {
    expect(parseEvidence({ evidence: [{ signature: "../x?y", time: "2026-01-01T00:00:00Z" }] })[0]?.signatureUrl).toBeNull();
    expect(parseEvidence({ evidence: [{ signature: SIG }] }, "ethereum")[0]?.signatureUrl).toBeNull();
  });
  it("is defensive about old / odd metadata", () => {
    expect(parseEvidence({})).toEqual([]);
    expect(parseEvidence(undefined)).toEqual([]);
    expect(parseEvidence({ evidence: "x" })).toEqual([]);
    expect(parseEvidence({ evidence: [null, 3, {}, { time: "nope" }] })).toEqual([]);
  });
});

describe("toProvenanceView", () => {
  it("observed evidence", () => {
    const v = toProvenanceView(ev("early-buyers", { evidence: [{ signature: SIG, time: "2026-01-01T00:00:00Z" }] }));
    expect(v.kind).toBe("observed");
    expect(v.kindText).toBeNull();
  });
  it("no evidence is stated, not guessed", () => {
    const v = toProvenanceView(ev("manual", {}));
    expect(v).toMatchObject({ kind: "none", kindText: NO_EVIDENCE_TEXT, evidence: [] });
  });
  it("seed list evidence is user-supplied", () => {
    const v = toProvenanceView(ev("seed:mine", { reasonCode: "seed_list", evidence: [{ note: "supplied by the user", time: "2026-01-01T00:00:00Z" }] }));
    expect(v).toMatchObject({ kind: "user_supplied", kindText: USER_SUPPLIED_TEXT });
  });
  it("synthetic wallets are labelled synthetic", () => {
    expect(toProvenanceView(ev("early-buyers", { evidence: [{ mint: MINT }] }), { synthetic: true }).kind).toBe("synthetic");
  });
});

describe("history + summary", () => {
  const row = (id: number, at: string, from: string | null, to: string, actor = "ingest") => ({ id, candidateId: "c", from, to, reasonCode: null, reason: null, actor, at }) as never;
  it("orders oldest first and names the creation row", () => {
    const h = toStatusHistory([row(3, "2026-01-03", "queued", "investigating", "worker"), row(1, "2026-01-01", null, "new"), row(2, "2026-01-02", "new", "queued"), row(4, "2026-01-04", "investigating", "rejected", "user:radar")]);
    expect(h.map((x) => x.transition)).toEqual(["created → new", "new → queued", "queued → investigating", "investigating → rejected"]);
    expect(h.map((x) => x.actorKind)).toEqual(["automation", "automation", "automation", "user"]);
  });
  it("summary labels priority and the screen", () => {
    const s = toCandidateSummary({ status: "qualified", priority: 64.2, qualificationVersion: "qual-1", reasonCode: null, reason: "ok" } as never);
    expect(s.priorityText).toBe("Priority 64 — processing order only");
    expect(s.status.note).toMatch(/not a score/);
    expect(s.qualificationVersion).toBe("qual-1");
  });
});
