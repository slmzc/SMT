import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { AlchemyProvider } from "../src/lib/alchemy";

const W = "0x" + "a".repeat(40);
const other = "0x" + "b".repeat(40);
const row = (hash: string, from: string, to: string, category: string, value: string, extra: object = {}) => ({ uniqueId: `${hash}:${category}`, hash, from, to, category, blockNum: "0xa", rawContract: { value, address: category === "erc20" ? "0x" + "c".repeat(40) : null, decimal: category === "erc20" ? "0x6" : "0x12" }, ...extra });

function server(reply: (method: string, p: Record<string, unknown>) => { status?: number; body: unknown }) {
  const seen: { url: string; method: string; p: Record<string, unknown> }[] = [];
  const fetchImpl = (async (url: string, init: { body: string }) => {
    const { method, params } = JSON.parse(init.body);
    seen.push({ url, method, p: params[0] });
    const r = reply(method, params[0]);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { seen, fetchImpl };
}

describe("Alchemy adapter", () => {
  it("retries without internal transfers and metadata, then looks up block times", async () => {
    const s = server((method, p) => {
      if (method === "eth_getBlockByNumber") return { body: { result: { timestamp: "0x6a000000" } } };
      if ((p.category as string[]).includes("internal")) return { body: { error: { message: "internal category is not supported" } } };
      if (p.withMetadata) return { body: { error: { message: "withMetadata is not supported on this network" } } };
      return { body: { result: { transfers: p.toAddress ? [row("0x1", other, W, "erc20", "0x1e8480")] : [row("0x1", W, other, "external", "0xde0b6b3a7640000")] } } };
    });
    const a = new AlchemyProvider("bnb", "SECRETKEY", { maxCalls: 20, fetchImpl: s.fetchImpl });
    const r = await a.fetchSwapHistory(W, { maxPages: 2 });
    expect(r).toMatchObject({ reachedEnd: true, rateLimited: false, pagesFetched: 2 });
    expect(a.internalIncluded).toBe(false);
    expect(a.calls).toBe(5);
    expect(s.seen[0]!.url).toContain("bnb-mainnet");
    expect(a.normalize(r.transactions, W).trades).toMatchObject([{ side: "buy", tokenAmount: 2, quoteAmount: 1, quoteKind: "NATIVE" }]);
  });

  it("stops at the call cap and reports partial history", async () => {
    const s = server(() => ({ body: { result: { transfers: [row("0x1", other, W, "erc20", "0x1")], pageKey: "next" } } }));
    const a = new AlchemyProvider("base", "k".repeat(10), { maxCalls: 1, fetchImpl: s.fetchImpl });
    const r = await a.fetchSwapHistory(W, { maxPages: 3 });
    expect(r).toMatchObject({ rateLimited: true, reachedEnd: false, transactions: [] });
    expect(a.calls).toBe(1);
  });

  it("explains a disabled network without leaking the key", async () => {
    const s = server(() => ({ status: 403, body: { message: "not enabled" } }));
    const a = new AlchemyProvider("ethereum", "SECRETKEY", { maxCalls: 5, fetchImpl: s.fetchImpl });
    const error = await a.fetchSwapHistory(W, { maxPages: 1 }).catch((e: Error) => e);
    expect((error as Error).message).toContain("enabled");
    expect((error as Error).message).not.toContain("SECRETKEY");
  });
});
