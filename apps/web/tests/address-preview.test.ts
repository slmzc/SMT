import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const released: number[] = [];
let granted = 5;
vi.mock("../src/lib/runtime-settings", () => ({ getRuntimeConfig: async () => ({ mode: "live", heliusKey: "k", dailyApiCap: 100 }) }));
vi.mock("../src/lib/repository", () => ({
  getRepository: async () => ({
    reserveProviderUsage: async () => ({ granted, used: 0 }),
    releaseProviderUsage: async (_p: string, _d: string, n: number) => { released.push(n); return n; },
    addProviderUsage: async () => 0,
  }),
}));

import { previewAddress } from "../src/lib/address-preview";

const MINT = "BWXrrYFhT7bMHmNBFoQFWdsSgA3yXoAnMhDK6Fn1eSEn";
const WALLET = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const json = (body: unknown) => new Response(JSON.stringify(body));

beforeEach(() => { released.length = 0; granted = 5; });

describe("address preview", () => {
  it("shows a token from its market, spending at most the one total-supply request", async () => {
    granted = 1;
    vi.stubGlobal("fetch", vi.fn(async () => json({ pairs: [{ chainId: "solana", dexId: "pumpswap", priceUsd: "0.002", marketCap: 2000, liquidity: { usd: 500 }, baseToken: { address: MINT, symbol: "HADES" } }] })));
    expect(await previewAddress(MINT)).toMatchObject({ kind: "token", symbol: "HADES", priceUsd: 0.002, marketCapUsd: 2000, dex: "pumpswap", totalSupply: null });
    // The one reserved call is used and counted, so nothing is handed back.
    expect(released.reduce((a, b) => a + b, 0)).toBe(0);
  });

  it("makes no paid call when the budget is used up", async () => {
    granted = 0;
    const fetch = vi.fn(async () => json({ pairs: null }));
    vi.stubGlobal("fetch", fetch);
    expect(await previewAddress(WALLET)).toMatchObject({ kind: "unknown" });
    // Only the keyless market services are asked; nothing that uses a key or the budget.
    expect((fetch.mock.calls as unknown as [string][]).map(([u]) => new URL(u).hostname)).toEqual(["api.dexscreener.com", "api.geckoterminal.com"]);
  });

  it("shows a wallet's balance and keeps the used calls reserved", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("dexscreener")) return json({ pairs: null });
      const method = init?.body ? (JSON.parse(String(init.body)) as { method: string }).method : "";
      if (method === "getBalance") return json({ result: { value: 2_500_000_000 } });
      if (method === "getTokenAccountsByOwner") return json({ result: { value: [] } });
      if (method) return json({ result: null });
      return json([]);
    }));
    expect(await previewAddress(WALLET)).toMatchObject({ kind: "wallet", sol: 2.5, holdingCount: 0, trades: [] });
    // All five reserved calls were used, so none is handed back.
    expect(released.reduce((a, b) => a + b, 0)).toBe(0);
  });
});
