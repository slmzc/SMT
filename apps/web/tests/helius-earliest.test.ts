import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { HeliusProvider } from "../src/lib/helius";

describe("oldest-first token history", () => {
  it("asks for ascending order, pages forward with after-signature and applies no type filter", async () => {
    const urls: URL[] = [];
    const fake = (async (url: URL) => {
      urls.push(new URL(url));
      const n = urls.length === 1 ? 100 : 3;
      return new Response(JSON.stringify(Array.from({ length: n }, (_, i) => ({ signature: `s${urls.length}-${i}` }))));
    }) as unknown as typeof fetch;
    const r = await new HeliusProvider("k", fake).fetchTokenEarliestHistory("Mint", { maxPages: 5 });
    expect(r).toMatchObject({ pagesFetched: 2, reachedEnd: true });
    expect(urls[0]!.searchParams.get("sort-order")).toBe("asc");
    expect(urls[0]!.searchParams.has("type")).toBe(false);
    expect(urls[1]!.searchParams.get("after-signature")).toBe("s1-99");
  });
});
