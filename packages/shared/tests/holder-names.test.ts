import { describe, expect, it } from "vitest";
import { AUTO_LABEL_SOURCE, autoLabelFor, categoryFromTag, classifyHolder, isInfraCategory, limitHolders, poolName, trimHolders, BUILTIN_ENTITIES, type BigHolder } from "../src";

const H = (address: string, o: Partial<BigHolder> = {}): BigHolder => ({ address, amount: 1, pct: 1, kind: "wallet", locked: false, tag: null, accounts: 1, ...o });
const now = new Date("2026-12-04T00:00:00Z");

describe("categories from a source's text", () => {
  it("reads exchanges, bridges, pools and lockers; anything else is other", () => {
    expect(categoryFromTag("Binance 14")).toBe("exchange");
    expect(categoryFromTag("Wormhole: Token Bridge")).toBe("bridge");
    expect(categoryFromTag("Uniswap V2: ABC")).toBe("lp");
    expect(categoryFromTag("UNCX Locker")).toBe("service");
    expect(categoryFromTag("Whale 7")).toBe("other");
    expect([isInfraCategory("lp"), isInfraCategory("team"), isInfraCategory(null)]).toEqual([true, false, false]);
  });
});

describe("classifying a holder", () => {
  it("a saved name wins over a pool address and a tag, and its category decides the group", () => {
    const pool = { name: "Uniswap pool (WETH)", dex: "Uniswap", pair: "0xp" };
    expect(classifyHolder(H("a", { tag: "Binance 1" }), { saved: { label: "My team wallet", category: "team", source: "manual-holders", sourceId: "edit" }, pool })).toMatchObject({ group: "holder", name: "My team wallet", basis: "saved" });
    expect(classifyHolder(H("a"), { saved: { label: "Binance 14", category: "exchange", source: "import", sourceId: "" } })).toMatchObject({ group: "infra", basis: "saved" });
    expect(classifyHolder(H("a", { tag: "Binance 1" }), { pool })).toMatchObject({ group: "infra", name: "Uniswap pool (WETH)", basis: "pool-address", category: "lp" });
  });
  it("a tag names infrastructure; an untagged contract is an unnamed infrastructure row; a wallet is an ordinary holder", () => {
    expect(classifyHolder(H("a", { tag: "Binance 14" }), {})).toMatchObject({ group: "infra", category: "exchange", basis: "source-tag" });
    expect(classifyHolder(H("a", { tag: "Whale 7" }), {})).toMatchObject({ group: "holder", category: "other", name: "Whale 7" });
    expect(classifyHolder(H("a", { kind: "contract" }), {})).toMatchObject({ group: "infra", name: null, basis: null });
    expect(classifyHolder(H("a"), {})).toMatchObject({ group: "holder", name: null });
  });
});

describe("how many other holders are kept", () => {
  const rows = [H("p1", { kind: "contract" }), H("w1"), H("w2"), H("p2", { tag: "Binance 1" }), H("w3")].map((h) => classifyHolder(h, {}));
  it("keeps every exchange and pool and only the first N others", () => {
    const l = limitHolders(rows, 2);
    expect(l.infra.map((r) => r.holder.address)).toEqual(["p1", "p2"]);
    expect(l.holders.map((r) => r.holder.address)).toEqual(["w1", "w2"]);
    expect(l.hidden).toBe(1);
  });
  it("trims the list that is saved, in the original order", () => {
    const data = { holders: rows.map((r) => r.holder), source: "goplus" as const, totalHolders: 10, listedPct: 5 };
    const t = trimHolders(data, rows, 1);
    expect(t.holders.map((h) => h.address)).toEqual(["p1", "w1", "p2"]);
    expect(t.leftOut).toBe(2);
  });
});

describe("pool names and automatic labels", () => {
  it("names a pool from its DEX", () => {
    expect(poolName("uniswap", ["v3"], "WETH")).toEqual({ dex: "Uniswap", name: "Uniswap v3 pool (WETH)" });
    expect(poolName("somedex", [], "")).toEqual({ dex: "Somedex", name: "Somedex pool" });
  });
  it("saves only named infrastructure, at the lowest rank, with its evidence", () => {
    const pool = { name: "Raydium pool (SOL)", dex: "Raydium", pair: "pair1" };
    const n = classifyHolder(H("owner1"), { pool });
    const rec = autoLabelFor("solana", n, pool, "mint1", now)!;
    expect(rec).toMatchObject({ source: AUTO_LABEL_SOURCE, sourceId: "pool-address", sourceClass: "external", category: "lp", confidence: 0.8, status: "active", entityName: "Raydium" });
    expect(rec.evidence).toContain("mint1");
    expect(autoLabelFor("base", classifyHolder(H("a", { tag: "Binance 14" }), {}), null, "0xt", now)).toMatchObject({ category: "exchange", confidence: 0.65, sourceId: "source-tag" });
    expect(autoLabelFor("base", classifyHolder(H("a", { tag: "Whale 7" }), {}), null, "0xt", now)).toBeNull();
    expect(autoLabelFor("base", classifyHolder(H("a", { kind: "contract" }), {}), null, "0xt", now)).toBeNull();
    expect(autoLabelFor("base", classifyHolder(H("a"), { saved: { label: "x", category: "lp", source: "import", sourceId: "" } }), null, "0xt", now)).toBeNull();
  });
});

describe("Raydium vault authorities", () => {
  it("are in the built-in registry", () => {
    const names = BUILTIN_ENTITIES.filter((e) => e.label.startsWith("Raydium")).map((e) => e.address);
    expect(names).toContain("5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1");
    expect(names).toContain("GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL");
  });
});
