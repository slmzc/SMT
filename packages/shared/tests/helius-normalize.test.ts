import { describe, expect, it } from "vitest";
import { SOL_MINT, USDC_MINT, normalizeHeliusBatch, normalizeHeliusSwap } from "../src";

const W = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const TOK = "TokenMint1111111111111111111111111111111111";
const TOK2 = "TokenMint2222222222222222222222222222222222";
const tokLeg = (mint: string, raw: string, decimals: number, user = W) => ({ userAccount: user, tokenAccount: "ta", mint, rawTokenAmount: { tokenAmount: raw, decimals } });
const tx = (swap: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  signature: "SIG1", timestamp: 1_790_000_000, type: "SWAP", source: "JUPITER", events: { swap }, ...extra,
});

describe("normalizeHeliusSwap", () => {
  it("SOL -> token = buy priced in SOL (lamports and decimals converted)", () => {
    const r = normalizeHeliusSwap(tx({ nativeInput: { account: W, amount: "2500000000" }, tokenOutputs: [tokLeg(TOK, "150000000", 6)] }), W);
    expect(r.status).toBe("parsed");
    if (r.status !== "parsed") return;
    expect(r.trades).toHaveLength(1);
    expect(r.trades[0]).toMatchObject({ side: "buy", tokenMint: TOK, tokenAmount: 150, quoteMint: SOL_MINT, quoteAmount: 2.5, quoteKind: "SOL", signature: "SIG1", source: "JUPITER" });
    expect(r.trades[0]!.blockTime).toBe(new Date(1_790_000_000 * 1000).toISOString());
  });

  it("token -> USDC = sell priced in USD", () => {
    const r = normalizeHeliusSwap(tx({ tokenInputs: [tokLeg(TOK, "1000000", 6)], tokenOutputs: [tokLeg(USDC_MINT, "30000000", 6)] }), W);
    expect(r).toMatchObject({ status: "parsed", trades: [{ side: "sell", tokenAmount: 1, quoteAmount: 30, quoteKind: "USD" }] });
  });

  it("treats wrapped SOL as SOL", () => {
    const r = normalizeHeliusSwap(tx({ tokenInputs: [tokLeg(SOL_MINT, "1000000000", 9)], tokenOutputs: [tokLeg(TOK, "5", 0)] }), W);
    expect(r).toMatchObject({ status: "parsed", trades: [{ side: "buy", quoteKind: "SOL", quoteAmount: 1 }] });
  });

  it("token -> token yields two UNPRICED trades", () => {
    const r = normalizeHeliusSwap(tx({ tokenInputs: [tokLeg(TOK, "10", 0)], tokenOutputs: [tokLeg(TOK2, "20", 0)] }), W);
    expect(r.status).toBe("parsed");
    if (r.status !== "parsed") return;
    expect(r.trades.map((t) => [t.side, t.tokenMint, t.quoteKind])).toEqual([["sell", TOK, "OTHER"], ["buy", TOK2, "OTHER"]]);
  });

  it("ignores SOL <-> USDC (not a token trade) and failed transactions", () => {
    const a = normalizeHeliusSwap(tx({ nativeInput: { account: W, amount: "1000000000" }, tokenOutputs: [tokLeg(USDC_MINT, "100000000", 6)] }), W);
    expect(a.status).toBe("ignored");
    const b = normalizeHeliusSwap(tx({}, { transactionError: { InstructionError: [0, "Custom"] } }), W);
    expect(b.status).toBe("ignored");
  });

  it("does not attribute another wallet's legs to this wallet", () => {
    const r = normalizeHeliusSwap(tx({ nativeInput: { account: "SOMEONE_ELSE", amount: "1000000000" }, tokenOutputs: [tokLeg(TOK, "5", 0, "SOMEONE_ELSE")] }), W);
    expect(r.status).toBe("unparsed");
  });

  it("reports multi-asset, malformed and missing-field swaps as UNPARSED (never guessed)", () => {
    expect(normalizeHeliusSwap(tx({ tokenInputs: [tokLeg(TOK, "1", 0), tokLeg(TOK2, "1", 0)], tokenOutputs: [tokLeg(USDC_MINT, "1", 0)] }), W).status).toBe("unparsed");
    expect(normalizeHeliusSwap(tx({ tokenInputs: [{ userAccount: W, mint: TOK }], tokenOutputs: [tokLeg(USDC_MINT, "1", 0)] }), W).status).toBe("unparsed");
    expect(normalizeHeliusSwap({ signature: "S", timestamp: 1, type: "SWAP" }, W).status).toBe("unparsed");
    expect(normalizeHeliusSwap({ type: "SWAP" }, W).status).toBe("unparsed");
    expect(normalizeHeliusSwap(null, W).status).toBe("unparsed");
    expect(normalizeHeliusSwap(tx({ nativeInput: { account: W, amount: "-5" }, tokenOutputs: [tokLeg(TOK, "1", 0)] }), W).status).toBe("unparsed");
  });

  it("ignores non-swap types", () => {
    expect(normalizeHeliusSwap({ signature: "S", timestamp: 1, type: "TRANSFER" }, W).status).toBe("ignored");
  });
});

describe("normalizeHeliusBatch", () => {
  it("summarizes parsed / ignored / unparsed with reasons", () => {
    const good = tx({ nativeInput: { account: W, amount: "1000000000" }, tokenOutputs: [tokLeg(TOK, "5", 0)] });
    const s = normalizeHeliusBatch([good, { ...good, signature: "S2", type: "TRANSFER" }, { signature: "S3", timestamp: 5, type: "SWAP" }, 42], W);
    expect(s).toMatchObject({ parsed: 1, ignored: 1, unparsed: 2 });
    expect(s.trades).toHaveLength(1);
    expect(s.unparsedReasons["no swap event"]).toBe(1);
  });
});
