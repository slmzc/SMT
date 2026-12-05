import { describe, expect, it } from "vitest";
import { MemoryPerpRepository, perpEntityCards, splitAddressList, aggregateByCoin, diffPositions, parseLeaderboard, parsePerpAccount, selectSmartTraders, type PerpPosition } from "../src";

const A = "0x" + "1".repeat(40);
const pos = (coin: string, side: "long" | "short", size: number, value: number, extra: Partial<PerpPosition> = {}): PerpPosition => ({
  coin, side, size, entryPx: 100, positionValue: value, unrealizedPnl: 0, roe: 0, leverageType: "cross", leverage: 5, liquidationPx: null, marginUsed: value / 5, ...extra,
});

describe("parsePerpAccount", () => {
  const body = {
    marginSummary: { accountValue: "1000000.5", totalNtlPos: "300000", totalMarginUsed: "60000" }, withdrawable: "900", time: 1700000000000,
    assetPositions: [
      { type: "oneWay", position: { coin: "ETH", szi: "-50.5", entryPx: "3000", positionValue: "150000", unrealizedPnl: "1200", returnOnEquity: "0.12", leverage: { type: "cross", value: 5 }, liquidationPx: "3900", marginUsed: "30000" } },
      { type: "oneWay", position: { coin: "BTC", szi: "2", entryPx: "60000", positionValue: "200000", unrealizedPnl: "-50", leverage: { type: "isolated", value: 10 } } },
      { type: "oneWay", position: { coin: "ZERO", szi: "0", positionValue: "0" } },
      { type: "oneWay", position: { coin: "BAD", szi: "x", positionValue: "5" } },
    ],
  };
  it("reads sides and sizes, drops empty or broken rows and sorts by value", () => {
    const a = parsePerpAccount(A, body)!;
    expect(a.positions.map((p) => [p.coin, p.side, p.size])).toEqual([["BTC", "long", 2], ["ETH", "short", 50.5]]);
    expect(a.positions[1]!.liquidationPx).toBe(3900);
    expect(a.accountValue).toBe(1000000.5);
  });
  it("returns null for answers that are not an account", () => {
    expect(parsePerpAccount(A, null)).toBeNull();
    expect(parsePerpAccount(A, { marginSummary: {} })).toBeNull();
    expect(parsePerpAccount(A, "error")).toBeNull();
  });
});

describe("diffPositions", () => {
  it("tells opened, closed, increased, reduced, flipped and leverage changes", () => {
    const before = [pos("BTC", "long", 10, 600000), pos("ETH", "short", 100, 300000), pos("SOL", "long", 1000, 200000), pos("DOGE", "long", 1, 100000), pos("AVAX", "long", 10, 100000, { leverage: 3 })];
    const after = [pos("BTC", "long", 15, 900000), pos("ETH", "long", 80, 240000), pos("SOL", "long", 500, 100000), pos("HYPE", "short", 5, 80000), pos("AVAX", "long", 10, 100000, { leverage: 6 })];
    const kinds = Object.fromEntries(diffPositions(before, after).map((c) => [c.coin, c.kind]));
    expect(kinds).toEqual({ BTC: "increased", ETH: "flipped", SOL: "reduced", DOGE: "closed", HYPE: "opened", AVAX: "leverage" });
  });
  it("ignores small positions and small size changes", () => {
    expect(diffPositions([pos("X", "long", 1, 1000)], [])).toEqual([]);
    expect(diffPositions([pos("BTC", "long", 100, 600000)], [pos("BTC", "long", 103, 618000)])).toEqual([]);
    expect(diffPositions([pos("BTC", "long", 100, 60000)], [], { minNotional: 10_000 })).toHaveLength(1);
  });
  it("flags a closed position that sat next to its liquidation price", () => {
    const [c] = diffPositions([pos("BTC", "long", 10, 600000, { liquidationPx: 59000, unrealizedPnl: -8000 })], []);
    expect(c).toMatchObject({ kind: "closed", nearLiquidation: true, lastUnrealizedPnl: -8000 });
    expect(diffPositions([pos("BTC", "long", 10, 600000, { liquidationPx: 30000 })], [])[0]!.nearLiquidation).toBe(false);
  });
});

describe("leaderboard and selection", () => {
  const row = (n: number, av: number, month: number, all: number, roi = 0.1) => ({
    ethAddress: "0x" + n.toString(16).padStart(40, "0"), accountValue: String(av), displayName: n === 1 ? "whale‮" : null,
    windowPerformances: [["day", { pnl: "1", roi: "0.01", vlm: "5" }], ["month", { pnl: String(month), roi: String(roi), vlm: "9" }], ["allTime", { pnl: String(all), roi: "1", vlm: "9" }]],
  });
  it("keeps only large, profitable accounts, ranked by the month's profit", () => {
    const rows = parseLeaderboard({ leaderboardRows: [row(1, 5e6, 1e6, 3e6), row(2, 9e6, 3e6, 1e6), row(3, 1000, 9e6, 9e6), row(4, 5e6, -5, 9e6), row(5, 5e6, 2e6, -1), { ethAddress: "nope", accountValue: "1" }] });
    expect(rows).toHaveLength(5);
    const picks = selectSmartTraders(rows, { top: 5, minAccountValue: 250_000 });
    expect(picks.map((p) => p.address.slice(-1))).toEqual(["2", "1"]);
    expect(picks[1]!.label).toBe("whale");
    expect(selectSmartTraders(rows, { top: 1, minAccountValue: 0 })).toHaveLength(1);
  });
  it("returns nothing for a wrong file", () => { expect(parseLeaderboard({})).toEqual([]); });
});

describe("aggregateByCoin", () => {
  it("sums long and short value and counts traders", () => {
    const [b] = aggregateByCoin([{ ...pos("BTC", "long", 1, 300), address: "a" }, { ...pos("BTC", "short", 1, 100), address: "b" }, { ...pos("ETH", "long", 1, 50), address: "a" }]);
    expect(b).toMatchObject({ coin: "BTC", longValue: 300, shortValue: 100, longTraders: 1, shortTraders: 1, longPct: 75 });
  });
});

describe("MemoryPerpRepository", () => {
  it("keeps first-seen when a position continues, resets it on a flip, and removes a trader with everything", async () => {
    const r = new MemoryPerpRepository();
    await r.upsertTraders([{ address: A, label: null, source: "leaderboard", rank: 1, accountValue: 1, pnlMonth: 1, pnlAllTime: 1, roiMonth: 1 }], "t0");
    await r.replacePositions(A, [pos("BTC", "long", 1, 100)], "t1");
    await r.replacePositions(A, [pos("BTC", "long", 2, 200)], "t2");
    expect((await r.listPositions(A))[0]).toMatchObject({ firstSeenAt: "t1", updatedAt: "t2", size: 2 });
    await r.replacePositions(A, [pos("BTC", "short", 2, 200)], "t3");
    expect((await r.listPositions(A))[0]!.firstSeenAt).toBe("t3");
    await r.addEvents([{ ...diffPositions([], [pos("BTC", "long", 1, 100000)])[0]!, address: A, observedAt: "t3" }]);
    await r.removeTrader(A);
    expect(await r.listTraders()).toEqual([]);
    expect(await r.listEvents()).toEqual([]);
  });
});

describe("perpEntityCards", () => {
  it("puts named traders first and adds up each trader's positions", async () => {
    const r = new MemoryPerpRepository();
    const [X, Y] = ["0x" + "5".repeat(40), "0x" + "6".repeat(40)];
    await r.upsertTraders([{ address: X, label: null, source: "leaderboard", rank: 1, accountValue: 9_000_000, pnlMonth: 1, pnlAllTime: 1, roiMonth: 1 }, { address: Y, label: "Named", source: "leaderboard", rank: 2, accountValue: 1_000_000, pnlMonth: 1, pnlAllTime: 1, roiMonth: 1 }], "t0");
    const cards = perpEntityCards(await r.listTraders(), [{ ...pos("BTC", "long", 2, 200_000, { unrealizedPnl: 50 }), address: Y }, { ...pos("ETH", "short", 10, 30_000, { unrealizedPnl: -10 }), address: Y }]);
    expect(cards.map((c) => c.address)).toEqual([Y, X]);
    expect(cards[0]).toMatchObject({ named: true, totalNotional: 230_000, unrealizedPnl: 40 });
    expect(cards[0]!.positions[0]).toMatchObject({ coin: "BTC", markPx: 100_000 });
    expect(cards[1]!.named).toBe(false);
  });
});

describe("one entity with several wallets", () => {
  it("shows traders that share a name as one card with all their positions", async () => {
    const r = new MemoryPerpRepository();
    const [X, Y, Z] = ["0x" + "7".repeat(40), "0x" + "8".repeat(40), "0x" + "9".repeat(40)];
    const t = (address: string, label: string | null, av: number) => ({ address, label, source: "manual" as const, rank: null, accountValue: av, pnlMonth: null, pnlAllTime: null, roiMonth: null });
    await r.upsertTraders([t(X, null, 5), t(Y, null, 100), t(Z, null, 50)], "t0");
    await r.setTraderLabel(Y, "Fund One", "user"); await r.setTraderLabel(Z, "fund one ", "user");
    const cards = perpEntityCards(await r.listTraders(), [{ ...pos("BTC", "long", 1, 1000), address: Y }, { ...pos("ETH", "long", 1, 500), address: Z }]);
    expect(cards.map((c) => [c.name, c.addresses.length, c.accountValue, c.totalNotional])).toEqual([["Fund One", 2, 150, 1500], [null, 1, 5, 0]]);
    expect(cards[0]!.positions.map((p) => p.address)).toEqual([Y, Z]);
    expect(cards[0]!.address).toBe(Y);
  });
  it("splits a pasted list of addresses", () => {
    expect(splitAddressList("a, b\nc;a  d\t")).toEqual(["a", "b", "c", "d"]);
    expect(splitAddressList("")).toEqual([]);
    expect(splitAddressList("x y z", 2)).toEqual(["x", "y"]);
  });
});
