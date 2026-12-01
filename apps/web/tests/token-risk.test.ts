import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { SolanaTokenRiskProvider, concentration, parseMintAuthorities } from "../src/lib/token-risk";

const mintAcc = (mintAuthority: string | null, freezeAuthority: string | null, supply = "1000") => ({ value: { data: { parsed: { type: "mint", info: { mintAuthority, freezeAuthority, supply, decimals: 6 } } } } });

describe("token risk parsing", () => {
  it("maps null authority to revoked and an address to active", () => {
    expect(parseMintAuthorities(mintAcc(null, "X"))).toMatchObject({ mintAuthority: "revoked", freezeAuthority: "active", supply: "1000" });
  });
  it("returns null for non-mint accounts", () => {
    expect(parseMintAuthorities({ value: { data: { parsed: { type: "account", info: {} } } } })).toBeNull();
    expect(parseMintAuthorities(null)).toBeNull();
  });
  it("computes top-1/top-10 shares with bigint safety", () => {
    const r = concentration(["500", "100", "100", "100", "100", "100", "100", "100", "100", "100", "50"], "2000");
    expect(r.top1).toBe(25);
    expect(r.top10).toBe(70);
    expect(concentration([], "1000")).toEqual({ top1: null, top10: null });
    expect(concentration(["1"], null)).toEqual({ top1: null, top10: null });
    expect(concentration(["1"], "0")).toEqual({ top1: null, top10: null });
  });
});

describe("SolanaTokenRiskProvider", () => {
  const rpc = (handlers: Record<string, () => unknown>) => vi.fn(async (_u: unknown, init?: { body?: string }) => {
    const { method } = JSON.parse(String(init?.body));
    const h = handlers[method];
    if (!h) return new Response("boom", { status: 500 });
    return new Response(JSON.stringify({ result: h() }), { status: 200 });
  }) as unknown as typeof fetch;

  it("returns evidence from getAccountInfo + getTokenLargestAccounts", async () => {
    const f = rpc({ getAccountInfo: () => mintAcc(null, null, "1000"), getTokenLargestAccounts: () => ({ value: [{ amount: "300" }, { amount: "200" }] }) });
    const r = await new SolanaTokenRiskProvider(undefined, f).fetchRisk("solana", "Mint");
    expect(r).toEqual({ mintAuthority: "revoked", freezeAuthority: "revoked", top1HolderPct: 30, top10HolderPct: 50 });
  });
  it("RPC failure yields unknown fields, not a pass, and never leaks the key", async () => {
    const f = rpc({});
    const r = await new SolanaTokenRiskProvider("SECRETKEY123", f).fetchRisk("solana", "Mint");
    expect(r).toEqual({ mintAuthority: "unknown", freezeAuthority: "unknown", top1HolderPct: null, top10HolderPct: null });
    expect(JSON.stringify(r)).not.toContain("SECRETKEY123");
  });
  it("is not attempted for other chains", async () => {
    expect(await new SolanaTokenRiskProvider().fetchRisk("base", "0xabc")).toBeNull();
  });
});
