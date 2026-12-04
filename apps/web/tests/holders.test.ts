import { describe, expect, it, vi } from "vitest";
import { solanaHolders } from "@smia/shared";

vi.mock("server-only", () => ({}));

describe("Solana holder reads", () => {
  it("asks for the mint, the largest accounts, their owners, then what the owners are", async () => {
    const { SolanaTokenRiskProvider } = await import("@/lib/token-risk");
    const calls: string[] = [];
    const answer: Record<string, unknown> = {
      getAccountInfo: { value: { data: { parsed: { type: "mint", info: { supply: "1000", mintAuthority: null, freezeAuthority: null } } } } },
      getTokenLargestAccounts: { value: [{ address: "ta1", amount: "400", decimals: 0 }, { address: "ta2", amount: "100", decimals: 0 }] },
    };
    let multi = 0;
    const fake = (async (_url: string, init: { body: string }) => {
      const { method } = JSON.parse(init.body);
      calls.push(method);
      const result = method === "getMultipleAccounts"
        ? (multi++ === 0 ? { value: [{ data: { parsed: { info: { owner: "alice" } } } }, { data: { parsed: { info: { owner: "vault" } } } }] } : { value: [{ owner: "11111111111111111111111111111111" }, { owner: "SomeProgram" }] })
        : answer[method];
      return { ok: true, json: async () => ({ result }) };
    }) as unknown as typeof fetch;
    const raw = await new SolanaTokenRiskProvider("k", fake).fetchHolders("mint");
    expect(calls).toEqual(["getAccountInfo", "getTokenLargestAccounts", "getMultipleAccounts", "getMultipleAccounts"]);
    const data = solanaHolders(raw!);
    expect(data.holders.map((h) => [h.address, h.pct, h.kind])).toEqual([["alice", 40, "wallet"], ["vault", 10, "contract"]]);
  });

  it("returns nothing when no token accounts are listed", async () => {
    const { SolanaTokenRiskProvider } = await import("@/lib/token-risk");
    const fake = (async () => ({ ok: true, json: async () => ({ result: { value: [] } }) })) as unknown as typeof fetch;
    expect(await new SolanaTokenRiskProvider("k", fake).fetchHolders("mint")).toBeNull();
  });
});
