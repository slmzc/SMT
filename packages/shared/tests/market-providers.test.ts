import { describe, expect, it } from "vitest";
import { parseAlchemyPrices, parseGeckoTokenWithPools, parseGeckoTokens, parseGoPlus } from "../src/market-providers";

const A = "0x" + "a".repeat(40);

describe("market provider answers", () => {
  it("reads GeckoTerminal tokens, keyed as asked, and refuses foreign image hosts", () => {
    const body = { data: [{ attributes: { address: A.toUpperCase().replace("0X", "0x"), symbol: "T", name: "Tee", price_usd: "2.5", total_reserve_in_usd: "5000.1", image_url: "https://evil.example/x.png" } }, { attributes: { address: "0xother" } }] };
    const out = parseGeckoTokens("base", body, [A]);
    expect([...out.keys()]).toEqual([A]);
    expect(out.get(A)).toMatchObject({ priceUsd: 2.5, liquidityUsd: 5000.1, logoUrl: null });
    expect(parseGeckoTokens("base", { errors: [] }, [A]).size).toBe(0);
  });
  it("takes the deepest pool", () => {
    const pool = (address: string, reserve: string) => ({ type: "pool", attributes: { address, reserve_in_usd: reserve } });
    expect(parseGeckoTokenWithPools({ data: { attributes: { symbol: "T" } }, included: [pool("p1", "10"), pool("p2", "90")] })?.poolAddress).toBe("p2");
    expect(parseGeckoTokenWithPools({ errors: [{ status: "404" }] })).toBeNull();
  });
  it("reads Alchemy USD prices and skips errors", () => {
    expect([...parseAlchemyPrices({ data: [{ address: A, prices: [{ currency: "usd", value: "1.5" }] }, { address: "0xb", prices: [], error: "not found" }] })]).toEqual([[A, 1.5]]);
  });
  it("keeps unreported GoPlus fields unknown, never safe", () => {
    const r = parseGoPlus({ code: 1, result: { [A]: { is_honeypot: "1", buy_tax: "", sell_tax: "0.99", holder_count: "12" } } }, A)!;
    expect(r).toMatchObject({ honeypot: true, buyTax: null, sellTax: 0.99, holders: 12, cannotBuy: null, openSource: null });
    expect(parseGoPlus({ code: 2, result: {} }, A)).toBeNull();
    expect(parseGoPlus({ code: 1, result: { [A]: {} } }, A)).toBeNull();
  });
});
