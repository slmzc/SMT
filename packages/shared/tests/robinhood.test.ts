import { describe, expect, it } from "vitest";
import { CHAINS, EVM_CHAINS, WRAPPED_NATIVE, decodeAbiString, dexSlug, explorerTxUrl, isLookAlike, normalizeAddress, normalizeEvmTx } from "../src";

const word = (hex: string) => hex.padEnd(64, "0");
const str = (s: string) => "0x" + (32).toString(16).padStart(64, "0") + s.length.toString(16).padStart(64, "0") + word(Buffer.from(s).toString("hex"));

describe("Robinhood Chain", () => {
  it("is a first-class EVM chain", () => {
    expect(CHAINS).toContain("robinhood");
    expect(EVM_CHAINS).toContain("robinhood");
    expect(normalizeAddress("robinhood", "0x" + "A".repeat(40))).toBe("0x" + "a".repeat(40));
    expect(explorerTxUrl("robinhood", "0xabc")).toBe("https://robinhoodchain.blockscout.com/tx/0xabc");
    expect(dexSlug("robinhood")).toBe("robinhood");
  });
  it("counts wrapped ETH as the native payment", () => {
    const me = "0x" + "1".repeat(40), other = "0x" + "2".repeat(40), token = "0x" + "3".repeat(40);
    const t = (from: string, to: string, tok: string, amount: number) => ({ id: tok + from, hash: "h", block: 1, at: "2026-12-01T00:00:00Z", from, to, token: tok, amount });
    const r = normalizeEvmTx({ chain: "robinhood", hash: "h", transfers: [t(me, other, WRAPPED_NATIVE.robinhood, 1), t(other, me, token, 10)] }, me);
    expect(r).toMatchObject({ status: "parsed", trade: { side: "buy", quoteKind: "NATIVE" } });
  });
});

describe("token strings and look-alikes", () => {
  it("decodes both string forms and rejects other answers", () => {
    expect(decodeAbiString(str("PEPE"))).toBe("PEPE");
    expect(decodeAbiString("0x" + word(Buffer.from("MKR").toString("hex")))).toBe("MKR");
    expect(decodeAbiString("0x")).toBeNull();
    expect(decodeAbiString("0x" + "f".repeat(128))).toBeNull();
  });
  it("does not flag the real EVM stablecoins", () => {
    expect(isLookAlike({ mint: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", symbol: "USDC" })).toBe(false);
    expect(isLookAlike({ mint: "native", symbol: "ETH" })).toBe(false);
    expect(isLookAlike({ mint: "0x" + "9".repeat(40), symbol: "USDC" })).toBe(true);
  });
});
