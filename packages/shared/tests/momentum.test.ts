import { describe, expect, it } from "vitest";
import { FEED_HOURS, judgeMomentum, parseGeckoPools, priceChange, updateFeed, verifiedOnChain, type PoolSnapshot } from "../src";

const now = new Date("2026-06-01T12:00:00Z");
const TOKEN = "0x" + "a".repeat(40);
const pool = (over: Partial<PoolSnapshot> = {}): PoolSnapshot => ({
  chain: "base", pool: "p", token: TOKEN, symbol: "X", name: null, logoUrl: null, priceUsd: 1, marketCapUsd: null, fdvUsd: 1_000_000,
  liquidityUsd: 80_000, createdAt: "2026-05-30T00:00:00Z",
  change: { m5: 8, h1: 20, h24: 30 }, volume: { m5: 20_000, h1: 60_000, h24: 100_000 },
  flow: { m5: { buys: 60, sells: 20, buyers: 45, sellers: 15 }, h1: { buys: 200, sells: 90, buyers: 120, sellers: 60 } },
  ...over,
});

describe("momentum", () => {
  it("calls a sharp speed-up with more buyers than sellers 'starting'", () => {
    const m = judgeMomentum(pool(), now);
    // 20k in 5 minutes against 40k over the 55 before: 5.5 times the usual rate.
    expect(m).toMatchObject({ stage: "starting", speed: 5.5, warnings: [] });
    expect(m.strength).toBeGreaterThan(50);
  });

  it("stays quiet without enough activity or without the speed-up", () => {
    expect(judgeMomentum(pool({ liquidityUsd: 5_000 }), now).stage).toBe("quiet");
    expect(judgeMomentum(pool({ volume: { m5: 5_000, h1: 60_000, h24: 100_000 } }), now).stage).toBe("quiet");
    expect(judgeMomentum(pool({ flow: { m5: { buys: 20, sells: 60, buyers: 15, sellers: 45 }, h1: pool().flow.h1 } }), now).stage).toBe("quiet");
  });

  it("separates already-running and fading moves", () => {
    expect(judgeMomentum(pool({ change: { m5: 8, h1: 150, h24: 200 } }), now).stage).toBe("running");
    expect(judgeMomentum(pool({ change: { m5: -12, h1: 40, h24: 200 } }), now).stage).toBe("fading");
  });

  it("warns about signs of staged or unsellable trading and lowers the strength", () => {
    const bad = judgeMomentum(pool({ liquidityUsd: 15_000, flow: { m5: { buys: 90, sells: 1, buyers: 12, sellers: 1 }, h1: { buys: 300, sells: 2, buyers: 40, sellers: 2 } } }), now);
    expect(bad.warnings).toEqual(["thin", "noSells", "repeat", "shallow"]);
    expect(bad.strength).toBeLessThan(judgeMomentum(pool(), now).strength);
  });

  it("reads pool lists, dropping money coins and keeping the deepest pool", () => {
    const usdc = verifiedOnChain("base").find((c) => c.symbol === "USDC")!.address;
    const row = (token: string, reserve: string, address: string) => ({
      type: "pool", attributes: { address, name: "ABC / WETH", base_token_price_usd: "0.5", reserve_in_usd: reserve, price_change_percentage: { m5: "4.5" }, transactions: { m5: { buys: 3, sells: 1, buyers: 2, sellers: 1 } }, volume_usd: { m5: "10" } },
      relationships: { base_token: { data: { id: `base_${token}` } } },
    });
    const out = parseGeckoPools("base", { data: [row(TOKEN, "10", "p1"), row(TOKEN, "99", "p2"), row(usdc, "1000", "p3"), row("junk", "1", "p4")], included: [{ type: "token", id: `base_${TOKEN}`, attributes: { address: TOKEN, symbol: "ABC‮", name: "Abc", image_url: "javascript:x" } }] });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ pool: "p2", symbol: "ABC", logoUrl: null, priceUsd: 0.5, change: { m5: 4.5, h1: null }, flow: { m5: { buyers: 2 } } });
    expect(parseGeckoPools("base", null)).toEqual([]);
  });

  it("remembers first sighting, follows later prices and forgets old entries", () => {
    const first = updateFeed([], [pool()], now);
    expect(first[0]).toMatchObject({ token: TOKEN, firstPriceUsd: 1, notifiedAt: null });
    const later = new Date(now.getTime() + 600_000);
    const second = updateFeed(first, [pool({ priceUsd: 3, change: { m5: -20, h1: 200, h24: 200 } })], later);
    const third = updateFeed(second, [pool({ priceUsd: 0.5 })], new Date(later.getTime() + 600_000));
    expect(third[0]).toMatchObject({ firstSeenAt: now.toISOString(), firstPriceUsd: 1, lastPriceUsd: 0.5, peakPriceUsd: 3 });
    expect(priceChange(1, 0.5)).toBe(-50);
    expect(priceChange(null, 1)).toBeNull();
    expect(updateFeed(third, [], new Date(now.getTime() + (FEED_HOURS + 1) * 3_600_000))).toEqual([]);
  });
});
