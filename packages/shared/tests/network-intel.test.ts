import { describe, expect, it } from "vitest";
import { findTeams, judgeTrader, suggestTokens } from "../src/network-intel";
import type { Trade } from "../src/analytics";
import type { RelationshipEdge } from "../src/relationships";

const t = (mint: string, side: "buy" | "sell", sol: number, sec: number): Trade => ({
  signature: `${mint}-${side}-${sec}-${sol}`, blockTime: new Date(Date.UTC(2026, 10, 1, 0, 0, sec)).toISOString(), source: "x",
  side, tokenMint: mint, tokenAmount: 100, quoteMint: "So11111111111111111111111111111111111111112", quoteAmount: sol, quoteKind: "SOL",
});
const edge = (from: string, to: string, type: "funding" | "transfer" = "transfer") => ({ from, to, type } as unknown as RelationshipEdge);
const w = (address: string, trades: Trade[] = []) => ({ address, trades });

describe("team detection", () => {
  it("does not link wallets for a single shared moment", () => {
    expect(findTeams([w("A", [t("M1", "buy", 1, 0)]), w("B", [t("M1", "buy", 1, 3)])], []).teams).toEqual([]);
  });

  it("links wallets that repeatedly buy together", () => {
    const r = findTeams([w("A", [t("M1", "buy", 1, 0), t("M2", "buy", 1, 1000)]), w("B", [t("M1", "buy", 2, 3), t("M2", "buy", 3, 1010)])], []);
    expect(r.teams).toHaveLength(1);
    expect(r.teams[0]!.level).toBe("likely");
    expect(r.teams[0]!.pairs[0]!.clues.map((c) => c.kind)).toEqual(["co-buy"]);
  });

  it("never calls timing alone strong", () => {
    const trades = ["M1", "M2", "M3"].map((m, i) => t(m, "buy", 1, i * 1000));
    expect(findTeams([w("A", trades), w("B", trades)], []).teams[0]!.level).toBe("likely");
  });

  it("links on a common first funder, but never through a service or a hub", () => {
    const edges = [edge("F", "A", "funding"), edge("F", "B", "funding")];
    expect(findTeams([w("A"), w("B")], edges).teams[0]).toMatchObject({ level: "strong", members: ["A", "B"] });
    expect(findTeams([w("A"), w("B")], edges, { isService: (a) => a === "F" }).teams).toEqual([]);
    const many = Array.from({ length: 20 }, (_, i) => `W${i}`);
    const hub = findTeams(many.map((a) => w(a)), many.map((a) => edge("EX", a, "funding")));
    expect(hub.teams).toEqual([]);
    expect(hub.hubs).toEqual(["EX"]);
  });

  it("needs more than one weak sender link", () => {
    const edges = [edge("S", "A"), edge("S", "B")];
    expect(findTeams([w("A"), w("B")], edges).teams).toEqual([]);
    expect(findTeams([w("A", [t("M", "buy", 1, 0)]), w("B", [t("M", "buy", 1, 1)])], edges).teams).toHaveLength(1);
  });
});

describe("trader grade", () => {
  const round = (mint: string, out: number, at: number, hold = 40) => [t(mint, "buy", 2, at), t(mint, "sell", out, at + hold * 60)];
  it("marks a steady record, a losing record and a very fast one differently", () => {
    expect(judgeTrader([...round("a", 6, 0), ...round("b", 5, 5), ...round("c", 3, 10), ...round("d", 1, 15), ...round("e", 1, 20)])).toMatchObject({ grade: "consistent", closed: 5, wins: 3 });
    expect(judgeTrader([...round("a", 4, 0), ...round("b", 0.1, 5), ...round("c", 0.1, 10)]).grade).toBe("net-loss");
    expect(judgeTrader([...round("a", 6, 0, 0.2), ...round("b", 6, 100, 0.3), ...round("c", 6, 200, 0.1)]).grade).toBe("fast-bot");
    expect(judgeTrader([t("a", "buy", 1, 0)])).toMatchObject({ grade: "thin", winRate: null });
  });
});

describe("next tokens", () => {
  it("lists only unknown tokens bought by two or more wallets", () => {
    const list = suggestTokens([w("A", [t("K", "buy", 1, 0), t("N", "buy", 1, 1), t("solo", "buy", 1, 2)]), w("B", [t("K", "buy", 1, 0), t("N", "buy", 1, 9)])], new Set(["K"]));
    expect(list.map((x) => [x.mint, x.wallets.length])).toEqual([["N", 2]]);
  });
});
