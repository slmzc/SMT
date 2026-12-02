import { describe, expect, it } from "vitest";
import {
  MemoryTokenIdentityRepository, SOL_MINT, buildFlowGraph, finalizeEdge, isLookAlike, makeIdentity, parseDexScreenerTokens,
  parseHeliusAssets, pickFocus, resolveTokenIdentities, safeLogoUrl, type RelationshipEdge, type TokenIdentitySource,
} from "../src";

const NOW = new Date("2026-12-02T10:00:00Z");
const iso = NOW.toISOString();

describe("token identity", () => {
  it("strips disguising characters and only allows DexScreener logos", () => {
    const rlo = String.fromCharCode(0x202e), zw = String.fromCharCode(0x200b);
    expect(makeIdentity("m", { symbol: `US${rlo}DC${zw}`, name: "  x  " }, "t", iso)).toMatchObject({ symbol: "USDC", name: "x" });
    expect(safeLogoUrl("https://evil.example/a.png")).toBeNull();
    expect(safeLogoUrl("javascript:alert(1)")).toBeNull();
    expect(safeLogoUrl("https://dd.dexscreener.com/a.png")).toBe("https://dd.dexscreener.com/a.png");
  });
  it("flags look-alikes of SOL / USDC / USDT", () => {
    expect(isLookAlike({ mint: "fake", symbol: "usdc" })).toBe(true);
    expect(isLookAlike({ mint: SOL_MINT, symbol: "SOL" })).toBe(false);
    expect(isLookAlike({ mint: "x", symbol: "BONK" })).toBe(false);
  });
  it("reads the deepest base pair and Helius assets, ignoring what was not asked for", () => {
    const pairs = [
      { baseToken: { address: "A", symbol: "SMALL" }, liquidity: { usd: 1 } },
      { baseToken: { address: "A", symbol: "BIG" }, liquidity: { usd: 9 } },
      { baseToken: { address: "Z", symbol: "NO" } },
    ];
    expect(parseDexScreenerTokens(pairs, ["A"], iso).map((t) => t.symbol)).toEqual(["BIG"]);
    expect(parseDexScreenerTokens({ error: 1 }, ["A"], iso)).toEqual([]);
    expect(parseHeliusAssets([null, { id: "B", content: { metadata: { name: "Bee" } } }], ["B"], iso)[0]).toMatchObject({ name: "Bee", source: "helius" });
  });
  it("uses the cache, falls through sources, and remembers unknown mints only after a clean lookup", async () => {
    const repo = new MemoryTokenIdentityRepository();
    const asked: string[][] = [];
    const source = (id: string, answers: Record<string, string>, fail = false): TokenIdentitySource => ({
      id, batchSize: 30,
      fetch: async (mints) => {
        asked.push([id, ...mints]);
        if (fail) throw new Error("down");
        return mints.flatMap((m) => (answers[m] ? [makeIdentity(m, { symbol: answers[m] }, id, iso)] : []));
      },
    });
    const sources = [source("one", { A: "AAA" }), source("two", { B: "BBB" })];
    const first = await resolveTokenIdentities([SOL_MINT, "A", "B", "C", "A"], { repo, sources, now: NOW });
    expect([...first.values()].map((t) => t.symbol).sort()).toEqual(["AAA", "BBB", "SOL"]);
    expect(asked).toEqual([["one", "A", "B", "C"], ["two", "B", "C"]]);
    asked.length = 0;
    await resolveTokenIdentities(["A", "B", "C"], { repo, sources, now: NOW });
    expect(asked).toEqual([]);
    await resolveTokenIdentities(["D"], { repo, sources: [source("down", {}, true)], now: NOW });
    expect(await repo.getMany(["D"])).toEqual([]);
    expect((await repo.search("bb"))[0]!.mint).toBe("B");
  });
});

const edge = (from: string, to: string, type: RelationshipEdge["type"], sol: number, n = 1) =>
  finalizeEdge({ chain: "solana", from, to, type, isSynthetic: true }, Array.from({ length: n }, (_, i) => ({
    signature: `synthetic-${from}-${to}-${type}-${i}`, blockTime: new Date(NOW.getTime() - i * 86_400_000).toISOString(), asset: SOL_MINT, amount: sol, direction: type.startsWith("shared") ? "from_leg" as const : "forward" as const, note: "",
  })), { viaInfrastructure: false });

describe("money-flow graph", () => {
  const edges = [edge("F", "ME", "funding", 3), edge("ME", "B", "transfer", 1, 3), edge("B", "ME", "transfer", 0.1), edge("ME", "S", "shared_token", 1), edge("X", "Y", "transfer", 1)];
  it("places senders, receivers and shared links, in plain words", () => {
    const g = buildFlowGraph(edges, "ME");
    expect(Object.fromEntries(g.nodes.map((n) => [n.address, n.side]))).toEqual({ F: "in", B: "out", S: "shared" });
    expect(g.nodes.find((n) => n.address === "B")).toMatchObject({ bothWays: true });
    expect(g.nodes.find((n) => n.address === "F")!.sentences[0]).toContain("earliest observed funds");
    for (const n of g.nodes) expect(n.sentences.join(" ")).not.toMatch(/same (owner|person)/i);
  });
  it("does not count a first funding twice", () => {
    const g = buildFlowGraph([edge("F", "ME", "funding", 3), edge("F", "ME", "transfer", 3)], "ME");
    expect(g.nodes[0]!.totalSol).toBe(3);
  });
  it("limits each side, counts what is hidden, and picks a busy centre", () => {
    const many = Array.from({ length: 5 }, (_, i) => edge("ME", `R${i}`, "transfer", 1));
    expect(buildFlowGraph(many, "ME", 2)).toMatchObject({ hidden: { out: 3 } });
    expect(pickFocus(edges)).toBe("ME");
    expect(pickFocus(edges, (a) => a === "ME")).toBe("B");
    expect(pickFocus([])).toBeNull();
  });
});
