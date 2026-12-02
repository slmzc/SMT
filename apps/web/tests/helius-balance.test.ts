import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { HeliusBalanceProvider } from "@/lib/helius-balance";

const KEY = "SECRET-KEY-12345678";
const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const acct = (mint: string, amount: string, decimals = 6) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { amount, decimals } } } } } });

describe("HeliusBalanceProvider", () => {
  it("returns native and token balances, drops zero/invalid rows, sorts by amount", async () => {
    const f = vi.fn(async (_u: unknown, init?: RequestInit) => {
      const m = JSON.parse(String(init?.body)).method;
      return m === "getBalance" ? json({ result: { value: 2_500_000_000 } }) : json({ result: { value: [acct("A", "5"), acct("B", "0"), acct("C", "900"), acct("D", "x1")] } });
    });
    const r = await new HeliusBalanceProvider(KEY, f as unknown as typeof fetch).fetchBalances("solana", WALLET);
    expect(r?.nativeBalance).toBe("2500000000");
    expect(r?.tokenBalances?.map((t) => t.mint)).toEqual(["C", "A"]);
    expect(r?.source).toBe("helius-balance");
  });
  it("returns null for non-Solana chains or invalid addresses without calling the network", async () => {
    const f = vi.fn();
    const p = new HeliusBalanceProvider(KEY, f as unknown as typeof fetch);
    expect(await p.fetchBalances("base", "0xabc")).toBeNull();
    expect(await p.fetchBalances("solana", "not-an-address")).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
  it("maps 429 and 401 to ProviderError with status and never leaks the key", async () => {
    for (const status of [429, 401]) {
      const p = new HeliusBalanceProvider(KEY, (async () => json({}, status)) as unknown as typeof fetch);
      const e = await p.fetchBalances("solana", WALLET).catch((x) => x);
      expect(e).toMatchObject({ name: "ProviderError", status });
      expect(String(e.message)).not.toContain(KEY);
    }
  });
  it("converts network failures to a key-free ProviderError", async () => {
    const p = new HeliusBalanceProvider(KEY, (async () => { throw new Error(`boom https://x?api-key=${KEY}`); }) as unknown as typeof fetch);
    const e = await p.fetchBalances("solana", WALLET).catch((x) => x);
    expect(e.name).toBe("ProviderError");
    expect(String(e.message)).not.toContain(KEY);
  });
});
