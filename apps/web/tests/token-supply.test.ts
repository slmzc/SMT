import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { parseSupplies } = await import("@/lib/token-supply");

const mint = (supply: string, decimals: number) => ({ data: { parsed: { type: "mint", info: { supply, decimals } } } });

describe("total supply from mint accounts", () => {
  it("applies the decimals and leaves out what is not a mint", () => {
    const out = parseSupplies([mint("999999999000000", 6), null, { data: { parsed: { type: "account", info: {} } } }, mint("not a number", 6)], ["a", "b", "c", "d"]);
    expect([...out]).toEqual([["a", { supply: 999_999_999, decimals: 6 }]]);
  });
});
