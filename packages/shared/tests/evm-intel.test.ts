import { describe, expect, it } from "vitest";
import { evmCounterparties, evmEarlyBuyers, evmRisk, sharedFunders, type EvmTransfer } from "../src";

const a = (c: string) => "0x" + c.repeat(40);
const ZERO = a("0"), TOKEN = a("1"), POOL = a("2"), ROUTER = a("3"), DEV = a("4"), B1 = a("5"), B2 = a("6"), FEE = a("7");
let n = 0;
const t = (hash: string, from: string, to: string, amount: number, token: string | null = TOKEN): EvmTransfer => ({ id: `${n++}`, hash, block: n, at: null, from, to, token, amount });

describe("EVM launch reading", () => {
  const list = [t("m", ZERO, DEV, 1000), t("add", DEV, POOL, 900), t("x", POOL, ROUTER, 10), t("x", ROUTER, B1, 9), t("x", ROUTER, FEE, 1), t("y", POOL, B2, 5), t("z", POOL, B1, 2)];
  it("counts the final receiver once, not the router or fee wallet", () => {
    const r = evmEarlyBuyers(list, { token: TOKEN, pool: POOL });
    expect(r.buyers.map((b) => b.address)).toEqual([B1, B2]);
    expect(r).toMatchObject({ firstMintTo: DEV, poolGuessed: false });
  });
  it("guesses a pool only with enough receivers", () => {
    expect(evmEarlyBuyers(list, { token: TOKEN })).toMatchObject({ pools: [POOL], poolGuessed: true });
    expect(evmEarlyBuyers(list.slice(0, 2), { token: TOKEN }).buyers).toEqual([]);
  });
  it("groups shared funders and sums native counterparties", () => {
    expect(sharedFunders(new Map([[B1, DEV], [B2, DEV], [FEE, POOL]]))).toEqual([{ funder: DEV, wallets: [B1, B2] }]);
    const once = t("p", DEV, B1, 2, null);
    expect(evmCounterparties(B1, [once, once, t("q", B1, DEV, 1, null), t("r", B2, B1, 9)])).toEqual([{ address: DEV, in: 2, out: 1, count: 2 }]);
  });
  it("reports contract facts only", () => {
    expect(evmRisk("0x6340c10f19", "0x" + "0".repeat(64), "0x" + "0".repeat(64))).toEqual({ isContract: true, owner: "renounced", ownerAddress: null, proxy: false, canMint: true, canPause: false });
    expect(evmRisk("0x", null, null)).toMatchObject({ isContract: false, owner: "none" });
  });
});
