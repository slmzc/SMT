import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { HeliusProvider } from "@/lib/helius";

const KEY = "SECRET-KEY-12345678";
const page = (n: number, start = 0) => Array.from({ length: n }, (_, i) => ({ signature: `sig${start + i}` }));
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("HeliusProvider", () => {
  it("paginates with `before` until a short page (history reached)", async () => {
    const urls: string[] = [];
    const f = vi.fn(async (u: URL | string) => {
      urls.push(String(u));
      return urls.length === 1 ? json(page(100)) : json(page(30, 100));
    });
    const r = await new HeliusProvider(KEY, f as unknown as typeof fetch).fetchSwapHistory("ADDR", { maxPages: 5 });
    expect(r).toMatchObject({ pagesFetched: 2, reachedEnd: true, rateLimited: false });
    expect(r.transactions).toHaveLength(130);
    expect(urls[1]).toContain("before=sig99");
    expect(urls[0]).toContain("type=SWAP");
  });

  it("stops at the page cap and reports history NOT reached", async () => {
    const f = vi.fn(async () => json(page(100)));
    const r = await new HeliusProvider(KEY, f as unknown as typeof fetch).fetchSwapHistory("ADDR", { maxPages: 2 });
    expect(f).toHaveBeenCalledTimes(2);
    expect(r).toMatchObject({ pagesFetched: 2, reachedEnd: false });
  });

  it("returns partial data flagged rateLimited on HTTP 429", async () => {
    let n = 0;
    const f = vi.fn(async () => (++n === 1 ? json(page(100)) : new Response("slow down", { status: 429 })));
    const r = await new HeliusProvider(KEY, f as unknown as typeof fetch).fetchSwapHistory("ADDR", { maxPages: 5 });
    expect(r).toMatchObject({ pagesFetched: 1, rateLimited: true, reachedEnd: false });
  });

  it("never leaks the API key in errors", async () => {
    for (const status of [401, 500]) {
      const f = vi.fn(async () => new Response("nope", { status }));
      const err = await new HeliusProvider(KEY, f as unknown as typeof fetch).fetchSwapHistory("ADDR", { maxPages: 1 }).catch((e: Error) => e);
      expect(String((err as Error).message)).not.toContain(KEY);
      expect(String((err as Error).message)).not.toContain("api-key");
    }
    const netErr = await new HeliusProvider(KEY, (async () => { throw new Error(`fail https://x?api-key=${KEY}`); }) as unknown as typeof fetch)
      .fetchSwapHistory("ADDR", { maxPages: 1 }).catch((e: Error) => e);
    expect(String((netErr as Error).message)).not.toContain(KEY);
  });

  it("rejects unexpected response shapes", async () => {
    const f = vi.fn(async () => json({ error: "x" }));
    await expect(new HeliusProvider(KEY, f as unknown as typeof fetch).fetchSwapHistory("ADDR", { maxPages: 1 })).rejects.toThrow(/unexpected response shape/);
  });
});

describe("HeliusProvider.fetchTransferHistory (M3)", () => {
  it("requests TRANSFER transactions, pages like swaps and never exceeds the page cap", async () => {
    const urls: string[] = [];
    const f = vi.fn(async (u: URL | string) => {
      urls.push(String(u));
      return json(page(100, urls.length * 100));
    });
    const r = await new HeliusProvider(KEY, f as unknown as typeof fetch).fetchTransferHistory("ADDR", { maxPages: 3 });
    expect(f).toHaveBeenCalledTimes(3);
    expect(r).toMatchObject({ pagesFetched: 3, reachedEnd: false });
    expect(urls.every((u) => u.includes("type=TRANSFER"))).toBe(true);
  });

  it("flags rate limiting and never leaks the key", async () => {
    const limited = vi.fn(async () => new Response("slow", { status: 429 }));
    expect(await new HeliusProvider(KEY, limited as unknown as typeof fetch).fetchTransferHistory("ADDR", { maxPages: 2 })).toMatchObject({ rateLimited: true, reachedEnd: false, pagesFetched: 0 });
    const bad = vi.fn(async () => new Response("nope", { status: 500 }));
    await expect(new HeliusProvider(KEY, bad as unknown as typeof fetch).fetchTransferHistory("ADDR", { maxPages: 2 })).rejects.toThrow(/HTTP 500/);
    try {
      await new HeliusProvider(KEY, bad as unknown as typeof fetch).fetchTransferHistory("ADDR", { maxPages: 2 });
    } catch (e) {
      expect(String(e)).not.toContain(KEY);
    }
  });
});

describe("HeliusProvider.fetchTokenSwapHistory (M4.4)", () => {
  it("requests SWAP transactions for a mint address, pages with before, and respects maxPages", async () => {
    const urls: string[] = [];
    const f = vi.fn(async (u: URL | string) => {
      urls.push(String(u));
      return urls.length === 1 ? json(page(100)) : json(page(12, 100));
    });
    const r = await new HeliusProvider(KEY, f as unknown as typeof fetch).fetchTokenSwapHistory("MINT_ADDR", { maxPages: 4 });
    expect(r).toMatchObject({ pagesFetched: 2, reachedEnd: true, rateLimited: false });
    expect(r.transactions).toHaveLength(112);
    expect(urls[0]).toContain("/MINT_ADDR/transactions");
    expect(urls[0]).toContain("type=SWAP");
    expect(urls[1]).toContain("before=sig99");
  });

  it("stops at maxPages with reachedEnd=false and handles 429 without leaking key", async () => {
    const capped = vi.fn(async () => json(page(100)));
    const res = await new HeliusProvider(KEY, capped as unknown as typeof fetch).fetchTokenSwapHistory("MINT_ADDR", { maxPages: 2 });
    expect(res).toMatchObject({ pagesFetched: 2, reachedEnd: false, rateLimited: false });

    const limited = vi.fn(async () => new Response("rate limit", { status: 429 }));
    const rl = await new HeliusProvider(KEY, limited as unknown as typeof fetch).fetchTokenSwapHistory("MINT_ADDR", { maxPages: 2 });
    expect(rl).toMatchObject({ pagesFetched: 0, reachedEnd: false, rateLimited: true });

    const unauthorized = vi.fn(async () => new Response("bad key", { status: 401 }));
    const err = await new HeliusProvider(KEY, unauthorized as unknown as typeof fetch).fetchTokenSwapHistory("MINT_ADDR", { maxPages: 1 }).catch((e: Error) => e);
    expect(String((err as Error).message)).not.toContain(KEY);
  });

  it("fetchTopHolders sorts token accounts descending by amount and handles 429/401", async () => {
    const okFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: "smia-holders",
          result: {
            total: 2,
            token_accounts: [
              { address: "ta1", owner: "ownerSmall", amount: "100", decimals: 6 },
              { address: "ta2", owner: "ownerBig", amount: "999999", decimals: 6 },
            ],
          },
        }),
        { status: 200 },
      ),
    );
    const res = await new HeliusProvider(KEY, okFetch as unknown as typeof fetch).fetchTopHolders("MINT_ADDR", { limit: 10 });
    expect(res.complete).toBe(true);
    expect(res.rateLimited).toBe(false);
    expect(res.holders.map((h) => h.owner)).toEqual(["ownerBig", "ownerSmall"]);

    const limited = vi.fn(async () => new Response("rate limit", { status: 429 }));
    const rl = await new HeliusProvider(KEY, limited as unknown as typeof fetch).fetchTopHolders("MINT_ADDR", { limit: 10 });
    expect(rl).toMatchObject({ holders: [], complete: false, rateLimited: true });

    const unauthorized = vi.fn(async () => new Response("bad key", { status: 401 }));
    const err = await new HeliusProvider(KEY, unauthorized as unknown as typeof fetch).fetchTopHolders("MINT_ADDR", { limit: 10 }).catch((e: Error) => e);
    expect(String((err as Error).message)).not.toContain(KEY);
  });
});

describe("HeliusProvider cursor resume (SMR-M5)", () => {
  it("starts from `before` and returns the cursor of the next older page when the page cap stops it", async () => {
    const urls: string[] = [];
    const f = vi.fn(async (u: URL | string) => {
      urls.push(String(u));
      return json(page(100, urls.length * 100));
    });
    const r = await new HeliusProvider(KEY, f as unknown as typeof fetch).fetchTokenSwapHistory("MINT", { maxPages: 2, before: "sig-start" });
    expect(urls[0]).toContain("before=sig-start");
    expect(urls[1]).toContain("before=sig199");
    expect(r).toMatchObject({ pagesFetched: 2, reachedEnd: false, nextCursor: "sig299" });
  });

  it("returns no cursor once the start of history is reached", async () => {
    const f = vi.fn(async () => json(page(30)));
    const r = await new HeliusProvider(KEY, f as unknown as typeof fetch).fetchTokenSwapHistory("MINT", { maxPages: 3, before: "sig-start" });
    expect(r).toMatchObject({ reachedEnd: true, nextCursor: null });
  });

  it("keeps the starting cursor when the very first resumed request is rate limited", async () => {
    const f = vi.fn(async () => new Response("slow", { status: 429 }));
    const r = await new HeliusProvider(KEY, f as unknown as typeof fetch).fetchTokenSwapHistory("MINT", { maxPages: 3, before: "sig-start" });
    expect(r).toMatchObject({ pagesFetched: 0, rateLimited: true, reachedEnd: false, nextCursor: "sig-start" });
  });

  it("offers no cursor when a full page has no signature to continue from", async () => {
    const f = vi.fn(async () => json(Array.from({ length: 100 }, () => ({ nope: true }))));
    const r = await new HeliusProvider(KEY, f as unknown as typeof fetch).fetchTokenSwapHistory("MINT", { maxPages: 3 });
    expect(r).toMatchObject({ pagesFetched: 1, reachedEnd: false, nextCursor: null });
  });

  it("a fresh scan (no cursor) sends no `before` and still reports where to continue", async () => {
    const urls: string[] = [];
    const f = vi.fn(async (u: URL | string) => { urls.push(String(u)); return json(page(100)); });
    const r = await new HeliusProvider(KEY, f as unknown as typeof fetch).fetchTokenSwapHistory("MINT", { maxPages: 1 });
    expect(urls[0]).not.toContain("before=");
    expect(r.nextCursor).toBe("sig99");
  });

  it("wallet swap history is unchanged and also reports a cursor", async () => {
    const f = vi.fn(async () => json(page(100)));
    const r = await new HeliusProvider(KEY, f as unknown as typeof fetch).fetchSwapHistory("ADDR", { maxPages: 1 });
    expect(r).toMatchObject({ pagesFetched: 1, reachedEnd: false, nextCursor: "sig99" });
  });
});
