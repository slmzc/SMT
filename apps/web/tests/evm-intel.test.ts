import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { readLaunch, readMoney } from "@/lib/evm-intel";

const a = (c: string) => "0x" + c.repeat(40);
const row = (hash: string, from: string, to: string, category = "erc20") => ({ uniqueId: `${hash}${from}${to}`, hash, from, to, category, blockNum: "0x1", rawContract: { value: "0xde0b6b3a7640000", address: category === "erc20" ? a("1") : null, decimal: "0x12" } });

describe("EVM intel reads", () => {
  it("finds buyers of the listed pool and their shared funder, retrying without metadata", async () => {
    const asked: Record<string, unknown>[] = [];
    const rpc = async (_m: string, p: unknown[]) => {
      const q = p[0] as Record<string, unknown>;
      asked.push(q);
      if (q.withMetadata) throw new Error("withMetadata is not supported");
      if (q.contractAddresses) return { transfers: [row("x", a("2"), a("5")), row("y", a("2"), a("6"))] };
      return { transfers: [row(`f${q.toAddress}`, a("9"), q.toAddress as string, "external")] };
    };
    const r = await readLaunch(rpc, a("1"), a("2"));
    expect(r.buyers.map((b) => b.address)).toEqual([a("5"), a("6")]);
    expect(r.groups).toEqual([{ funder: a("9"), wallets: [a("5"), a("6")] }]);
    expect(asked[0]).toMatchObject({ order: "asc", contractAddresses: [a("1")] });
  });
  it("reads the first funding and counterparties", async () => {
    const r = await readMoney(async (_m, p) => ((p[0] as { toAddress?: string }).toAddress ? { transfers: [row("i", a("9"), a("5"), "external")] } : { transfers: [row("o", a("5"), a("8"), "external")] }), a("5"));
    expect(r.first).toMatchObject({ from: a("9"), amount: 1 });
    expect(r.parties.map((p) => p.address).sort()).toEqual([a("8"), a("9")]);
  });
});
