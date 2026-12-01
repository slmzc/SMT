import { describe, expect, it } from "vitest";
import {
  EdgeWithoutEvidenceError,
  INFRASTRUCTURE_CONFIDENCE_FACTOR,
  buildGraph,
  edgeConfidence,
  finalizeEdge,
  summarizeEdge,
  type EvidenceRecord,
} from "../src/relationships";
import { SOL_MINT } from "../src/analytics";
import { normalizeHeliusTransfers } from "../src/helius-transfers";
import { addr, nativeTx } from "./helpers-trace";

const ev = (sig: string, day: number, sol = 1, extra: Partial<EvidenceRecord> = {}): EvidenceRecord => ({
  signature: sig,
  blockTime: `2026-11-${String(day).padStart(2, "0")}T10:00:00.000Z`,
  asset: SOL_MINT,
  amount: sol,
  direction: "forward",
  note: "",
  ...extra,
});

describe("edgeConfidence", () => {
  it("is 0 without evidence and grows monotonically with evidence and spread", () => {
    expect(edgeConfidence({ type: "transfer", evidenceCount: 0, distinctDays: 0 })).toBe(0);
    const c1 = edgeConfidence({ type: "transfer", evidenceCount: 1, distinctDays: 1 });
    const c5 = edgeConfidence({ type: "transfer", evidenceCount: 5, distinctDays: 3 });
    const c20 = edgeConfidence({ type: "transfer", evidenceCount: 20, distinctDays: 9 });
    expect(c1).toBeLessThan(c5);
    expect(c5).toBeLessThan(c20);
  });
  it("never exceeds the per-type cap, and inference never outranks observation", () => {
    const big = { evidenceCount: 1000, distinctDays: 365 };
    expect(edgeConfidence({ type: "transfer", ...big })).toBeLessThanOrEqual(0.7);
    expect(edgeConfidence({ type: "shared_counterparty", ...big })).toBeLessThanOrEqual(0.45);
    expect(edgeConfidence({ type: "shared_token", ...big })).toBeLessThanOrEqual(0.3);
    expect(edgeConfidence({ type: "shared_token", ...big })).toBeLessThan(edgeConfidence({ type: "transfer", ...big }));
  });
  it("is cut for shared infrastructure", () => {
    const a = edgeConfidence({ type: "transfer", evidenceCount: 8, distinctDays: 4 });
    const b = edgeConfidence({ type: "transfer", evidenceCount: 8, distinctDays: 4, viaInfrastructure: true });
    expect(b).toBeCloseTo(a * INFRASTRUCTURE_CONFIDENCE_FACTOR, 1);
  });
});

describe("finalizeEdge", () => {
  const base = { chain: "solana" as const, from: addr("A"), to: addr("B"), type: "transfer" as const };
  it("rejects an edge with no evidence", () => {
    expect(() => finalizeEdge(base, [])).toThrow(EdgeWithoutEvidenceError);
  });
  it("dedupes evidence, sorts it and aggregates", () => {
    const e = finalizeEdge(base, [ev("s2", 5, 2), ev("s1", 3, 1), ev("s1", 3, 1)]);
    expect(e.evidenceCount).toBe(2);
    expect(e.evidence.map((x) => x.signature)).toEqual(["s1", "s2"]);
    expect(e.totalSol).toBe(3);
    expect(e.distinctDays).toBe(2);
    expect(e.firstSeen < e.lastSeen).toBe(true);
    expect(e.basis).toBe("observed");
    expect(e.caveat).toMatch(/does not prove/i);
  });
  it("sorts the endpoints of symmetric (inferred) edges and labels them as inference", () => {
    const e = finalizeEdge({ ...base, from: addr("Z"), to: addr("B"), type: "shared_counterparty" }, [ev("s1", 3, 1, { direction: "from_leg", note: "x" })]);
    expect(e.from < e.to).toBe(true);
    expect(e.directed).toBe(false);
    expect(e.basis).toBe("inference");
    expect(e.caveat).toMatch(/not proof/i);
  });
  it("token-only evidence has no SOL total", () => {
    const e = finalizeEdge(base, [ev("s1", 3, 50, { asset: "MintMintMint" })]);
    expect(e.totalSol).toBeNull();
  });
  it("summarises evidence in words", () => {
    expect(summarizeEdge(finalizeEdge(base, [ev("s1", 3, 1), ev("s2", 4, 1)]))).toBe("2 transfers · 2.000 SOL · 2 days");
  });
});

describe("buildGraph", () => {
  it("produces nodes with degree and typed edges", () => {
    const e1 = finalizeEdge({ chain: "solana", from: addr("A"), to: addr("B"), type: "transfer" }, [ev("s1", 3)]);
    const e2 = finalizeEdge({ chain: "solana", from: addr("B"), to: addr("C"), type: "transfer" }, [ev("s2", 3)]);
    const g = buildGraph([e1, e2], (a) => (a === addr("C") ? { label: "Ex", kind: "exchange" } : { label: null, kind: null }));
    expect(g.nodes[0]!.id).toBe(addr("B"));
    expect(g.nodes[0]!.degree).toBe(2);
    expect(g.nodes.find((n) => n.id === addr("C"))!.entityKind).toBe("exchange");
    expect(g.edges).toHaveLength(2);
  });
});

describe("normalizeHeliusTransfers", () => {
  const w = addr("W");
  it("keeps native transfers touching the wallet and converts lamports", () => {
    const s = normalizeHeliusTransfers([nativeTx({ sig: "a", daysAgo: 1, from: addr("F"), to: w, sol: 1.5 })], w);
    expect(s.transfers).toHaveLength(1);
    expect(s.transfers[0]).toMatchObject({ from: addr("F"), to: w, mint: SOL_MINT, amount: 1.5 });
  });
  it("handles SPL token transfers and sums duplicates inside one transaction", () => {
    const tx = {
      signature: "t1", timestamp: 1_700_000_000, nativeTransfers: [],
      tokenTransfers: [
        { fromUserAccount: w, toUserAccount: addr("B"), mint: "Mint1", tokenAmount: 5 },
        { fromUserAccount: w, toUserAccount: addr("B"), mint: "Mint1", tokenAmount: 7 },
      ],
    };
    const s = normalizeHeliusTransfers([tx], w);
    expect(s.transfers).toHaveLength(1);
    expect(s.transfers[0]!.amount).toBe(12);
  });
  it("ignores failed txs, self-transfers and transfers not involving the wallet; counts malformed as unparsed", () => {
    const failed = { ...nativeTx({ sig: "f", daysAgo: 1, from: w, to: addr("B"), sol: 1 }), transactionError: { err: 1 } };
    const self = nativeTx({ sig: "s", daysAgo: 1, from: w, to: w, sol: 1 });
    const other = nativeTx({ sig: "o", daysAgo: 1, from: addr("X"), to: addr("Y"), sol: 1 });
    const s = normalizeHeliusTransfers([failed, self, other, { signature: "m" }, { nativeTransfers: [] }, "junk"], w);
    expect(s.transfers).toHaveLength(0);
    expect(s.ignored).toBe(3);
    expect(s.unparsed).toBe(3);
    expect(Object.keys(s.unparsedReasons).length).toBeGreaterThan(0);
  });
});
