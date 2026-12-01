import { describe, expect, it } from "vitest";
import { InvalidAddressError, isValidAddress, normalizeAddress, shortAddress } from "../src";

const SOL = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

describe("normalizeAddress", () => {
  it("keeps Solana addresses case-sensitive and trims whitespace", () => {
    expect(normalizeAddress("solana", `  ${SOL} `)).toBe(SOL);
    expect(normalizeAddress("solana", SOL)).toBe(SOL); // no case folding
  });
  it("lower-cases EVM addresses so checksum casing is not identity", () => {
    const mixed = "0xAbCDEF0123456789abcdef0123456789ABCDEF01";
    expect(normalizeAddress("base", mixed)).toBe(mixed.toLowerCase());
  });
  it("rejects invalid addresses with chain context", () => {
    expect(() => normalizeAddress("solana", "")).toThrow(InvalidAddressError);
    expect(() => normalizeAddress("solana", "0x" + "a".repeat(40))).toThrow(InvalidAddressError);
    expect(() => normalizeAddress("ethereum", SOL)).toThrow(InvalidAddressError);
    expect(() => normalizeAddress("solana", "0OIl" + "1".repeat(40))).toThrow(InvalidAddressError); // 0,O,I,l not base58
    expect(isValidAddress("bnb", "0x123")).toBe(false);
  });
  it("shortens long addresses only", () => {
    expect(shortAddress(SOL)).toBe("9WzD…AWWM");
    expect(shortAddress("abc")).toBe("abc");
  });
});
