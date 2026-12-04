import { describe, expect, it } from "vitest";
import { matchEarlyBuyers, parseGoPlusHolders, solanaHolders } from "../src";

describe("solana holders", () => {
  it("groups token accounts by owner, sorts, and tells wallets from programs", () => {
    const data = solanaHolders({
      largest: [{ address: "t1", amount: "300", decimals: 2 }, { address: "t2", amount: "500", decimals: 2 }, { address: "t3", amount: "100", decimals: 2 }, { address: "t4", amount: "50", decimals: 2 }],
      owners: ["alice", "pool", "alice", null],
      ownerProgram: new Map([["alice", "system"], ["pool", "program"]]),
      supply: "2000",
      entityLabel: (a) => (a === "pool" ? "Some pool" : null),
    });
    expect(data.holders.map((h) => [h.address, h.pct, h.kind, h.accounts])).toEqual([["pool", 25, "contract", 1], ["alice", 20, "wallet", 2], ["t4", 2.5, "unknown", 1]]);
    expect(data.holders[0]).toMatchObject({ amount: 5, tag: "Some pool" });
    expect(data.listedPct).toBe(47.5);
  });

  it("leaves percentages empty when the supply is unknown", () => {
    const data = solanaHolders({ largest: [{ address: "t", amount: "5", decimals: 0 }], owners: ["a"], ownerProgram: new Map(), supply: null });
    expect(data.holders[0]).toMatchObject({ pct: null, kind: "unknown" });
    expect(data.listedPct).toBeNull();
  });
});

describe("GoPlus holders", () => {
  const token = "0x" + "a".repeat(40);
  const A = "0x" + "1".repeat(40);
  const body = { code: 1, result: { [token]: { holder_count: "1234", holders: [
    { address: A, balance: "10", percent: "0.05", is_contract: 0, is_locked: 0, tag: "" },
    { address: "0x" + "2".repeat(40), balance: "40", percent: "0.2", is_contract: "1", is_locked: 1, tag: "Pool‮" },
    { address: "junk", percent: "0.9" },
  ] } } };

  it("reads, sorts and drops what is not an address", () => {
    const d = parseGoPlusHolders("base", body, token)!;
    expect(d.holders.map((h) => [h.pct, h.kind, h.locked, h.tag])).toEqual([[20, "contract", true, "Pool"], [5, "wallet", false, null]]);
    expect(d).toMatchObject({ totalHolders: 1234, listedPct: 25, source: "goplus" });
  });

  it("returns nothing for other answers", () => {
    expect(parseGoPlusHolders("base", { code: 0 }, token)).toBeNull();
    expect(parseGoPlusHolders("base", { code: 1, result: { [token]: {} } }, token)).toBeNull();
  });
});

describe("matching early buyers", () => {
  it("lists the early buyers still among the big holders", () => {
    const holders = [{ address: "a", pct: 10 }, { address: "b", pct: 5 }, { address: "c", pct: null }].map((h) => ({ ...h, amount: 1, kind: "wallet" as const, locked: false, tag: null, accounts: 1 }));
    const m = matchEarlyBuyers(holders, [{ address: "b", rank: 3 }, { address: "x", rank: 1 }]);
    expect(m.matches).toEqual([{ address: "b", rank: 3, pct: 5 }]);
    expect(m.heldPct).toBe(5);
    expect(matchEarlyBuyers(holders, [{ address: "c", rank: 1 }]).heldPct).toBeNull();
    expect(matchEarlyBuyers(holders, []).matches).toEqual([]);
  });
});
