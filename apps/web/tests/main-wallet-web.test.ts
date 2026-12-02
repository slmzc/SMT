import { describe, expect, it } from "vitest";
import { repeatWinners } from "@/lib/repeat-winners";

const win = (address: string, mint: string) => ({ address, event: { metadata: { mint } } });

describe("follow only wallets that won more than once", () => {
  it("needs two different tokens; the same token twice is one win", () => {
    expect(repeatWinners([win("a", "m1"), win("a", "m1"), win("b", "m1"), win("b", "m2"), win("c", "m3")])).toEqual(["b"]);
  });
});
