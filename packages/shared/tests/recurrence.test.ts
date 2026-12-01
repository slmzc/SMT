import { describe, expect, it } from "vitest";
import {
  buildRecurrenceInput,
  extractRecurrenceCandidates,
  recurrenceInputFromEvents,
  type RawCandidate,
} from "../src";

const MINT_A = "MintAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const MINT_B = "MintBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
const MINT_C = "MintCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC";
const W1 = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const W2 = "DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK";
const W3 = "5ZWj7a1f8tWkjBESHKgrLmXshuXxqeY9SYcfbshpAqPG";

const mkCand = (address: string, mint: string, source: "early-buyers" | "launch-participants" | "top-traders", sig: string): RawCandidate => ({
  chain: "solana",
  address,
  source,
  reasonCode: source === "early-buyers" ? "early_buyer" : source === "launch-participants" ? "launch_participant" : "top_trader",
  reason: `${source} on ${mint}`,
  dedupeKey: `${source}:${mint}:${address}`,
  seenAt: "2026-11-29T12:00:00.000Z",
  evidence: [{ signature: sig, mint, time: "2026-11-29T12:00:00.000Z", note: source }],
  hints: { mint },
});

describe("cross-token recurrence (M4.5, 0 API calls)", () => {
  it("requires >= 2 DISTINCT mints; same mint twice is NOT recurrence", () => {
    const candidates: RawCandidate[] = [
      // W1 appeared on MINT_A twice (early-buyers + top-traders) -> NOT recurrence (1 distinct mint)
      mkCand(W1, MINT_A, "early-buyers", "sig-w1-a1"),
      mkCand(W1, MINT_A, "top-traders", "sig-w1-a2"),
      // W2 appeared on MINT_A and MINT_B -> 2 distinct mints -> recurrence
      mkCand(W2, MINT_A, "early-buyers", "sig-w2-a"),
      mkCand(W2, MINT_B, "top-traders", "sig-w2-b"),
      // W3 appeared on 3 distinct mints -> ranked first
      mkCand(W3, MINT_A, "launch-participants", "sig-w3-a"),
      mkCand(W3, MINT_B, "early-buyers", "sig-w3-b"),
      mkCand(W3, MINT_C, "top-traders", "sig-w3-c"),
    ];

    const input = buildRecurrenceInput(candidates);
    const out = extractRecurrenceCandidates(input, { seenAt: "2026-11-29T13:00:00.000Z" });

    expect(out.map((c) => c.address)).toEqual([W3, W2]);
    expect(out[0]!.hints?.distinctMints).toBe(3);
    expect(out[1]!.hints?.distinctMints).toBe(2);

    for (const c of out) {
      expect(c.source).toBe("recurrence");
      expect(c.reasonCode).toBe("recurrence");
      expect(c.reason.toLowerCase()).not.toContain("profitable");
      expect(c.evidence.length).toBeGreaterThanOrEqual(2);
      expect(c.evidence.every((e) => e.mint && e.signature)).toBe(true);
    }
  });
});

describe("recurrenceInputFromEvents (M4.10a)", () => {
  const ev = (address: string, source: string, mints: Array<string | null>, isSynthetic = false) => ({
    walletId: address, chain: "solana" as const, address, isSynthetic,
    event: { id: `e-${address}-${source}-${mints.join("")}`, source, reason: "r", dedupeKey: "k", seenAt: "2026-11-30T09:00:00Z", metadata: { evidence: mints.map((m) => (m ? { mint: m, signature: "sig", time: "2026-11-30T08:00:00Z" } : { note: "no mint" })) } },
  });
  it("counts only token-scan sources and evidence that carries a mint; never guesses", () => {
    const i = recurrenceInputFromEvents([ev("A", "early-buyers", ["M1", null]), ev("A", "seed:x", ["M2"]), ev("A", "top-traders", ["M3"])]);
    expect(i.walletOccurrences.get("A")!.map((o) => o.mint)).toEqual(["M1", "M3"]);
  });
  it("ignores wallets of the other data mode (synthetic never mixes with live)", () => {
    const events = [ev("S", "early-buyers", ["M1"], true), ev("L", "early-buyers", ["M1"], false)];
    expect([...recurrenceInputFromEvents(events, { synthetic: false }).walletOccurrences.keys()]).toEqual(["L"]);
    expect([...recurrenceInputFromEvents(events, { synthetic: true }).walletOccurrences.keys()]).toEqual(["S"]);
  });
});
