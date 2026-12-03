import { describe, expect, it } from "vitest";
import { SOL_MINT, TRAIL_MAX, USDC_MINT, exploreHref, linkedAddresses, parseTrail, trailWith, type Transfer } from "../src";

const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";

describe("explore trail", () => {
  it("keeps only valid pairs from the URL", () => {
    expect(parseTrail(`base:${A},nochain:${A},base:xyz,ethereum:${B}`)).toEqual([{ chain: "base", address: A }, { chain: "ethereum", address: B }]);
    expect(parseTrail(undefined)).toEqual([]);
  });

  it("cuts the path when going back, and stays bounded", () => {
    const t = [{ chain: "base" as const, address: A }, { chain: "base" as const, address: B }];
    expect(trailWith(t, { chain: "base", address: A })).toEqual([{ chain: "base", address: A }]);
    expect(trailWith(t, { chain: "ethereum", address: A })).toHaveLength(3);
    const long = Array.from({ length: 20 }, (_, i) => ({ chain: "base" as const, address: `0x${String(i).padStart(40, "0")}` }));
    expect(trailWith(long, { chain: "base", address: A })).toHaveLength(TRAIL_MAX);
  });

  it("writes a link that reads back", () => {
    const url = new URL(exploreHref({ chain: "base", address: B }, [{ chain: "base", address: A }], { links: "1" }), "http://x");
    expect(url.searchParams.get("q")).toBe(B);
    expect(url.searchParams.get("links")).toBe("1");
    expect(parseTrail(url.searchParams.get("trail"))).toEqual([{ chain: "base", address: A }]);
  });
});

describe("linked addresses", () => {
  const t = (signature: string, from: string, to: string, mint: string, amount: number, at = "2026-01-01T00:00:00.000Z"): Transfer => ({ signature, from, to, mint, amount, blockTime: at });

  it("separates coin, verified coins and other tokens, and puts dust last", () => {
    const rows = linkedAddresses("solana", "me", [
      t("1", "me", "friend", SOL_MINT, 2),
      t("2", "friend", "me", SOL_MINT, 0.5, "2026-02-01T00:00:00.000Z"),
      t("2", "friend", "me", USDC_MINT, 10),
      t("3", "spam", "me", SOL_MINT, 0.000001),
      t("4", "airdrop", "me", "SomeUnknownMint", 1000),
      t("5", "me", "me", SOL_MINT, 9),
      t("6", "x", "y", SOL_MINT, 9),
    ]);
    expect(rows.map((r) => r.address)).toEqual(["friend", "airdrop", "spam"]);
    expect(rows[0]).toMatchObject({ coinOut: 2, coinIn: 0.5, transactions: 2, dust: false, lastAt: "2026-02-01T00:00:00.000Z", coins: [{ mint: USDC_MINT, in: 10, out: 0 }], tokens: [] });
    expect(rows[1]).toMatchObject({ tokens: ["SomeUnknownMint"], dust: false });
    expect(rows[2]!.dust).toBe(true);
  });
});
