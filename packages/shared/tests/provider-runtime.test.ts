import { describe, expect, it } from "vitest";
import {
  KnownEntityLabelProvider,
  ProviderError,
  ProviderRuntime,
  TtlCache,
  buildEntityIndex,
  buildProviderHealth,
  guardMarketProvider,
  redactSecrets,
  type MarketLiquidityProvider,
} from "../src";

const clock = (start = 1_000_000) => {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
};

describe("redactSecrets", () => {
  it("removes api keys, bearer tokens and URL query strings", () => {
    const out = redactSecrets("fetch https://x.test/rpc?api-key=SUPERSECRET123&a=1 failed; Bearer abcdefghijkl1234");
    expect(out).not.toContain("SUPERSECRET123");
    expect(out).not.toContain("abcdefghijkl1234");
  });
});

describe("TtlCache", () => {
  it("expires entries and evicts the oldest beyond max entries", () => {
    const c = clock();
    const cache = new TtlCache<number>(1000, 2, c.now);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("c", 3);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("c")).toBe(3);
    c.advance(1001);
    expect(cache.get("c")).toBeUndefined();
  });
});

describe("ProviderRuntime", () => {
  it("serves repeat calls from cache and counts cache hits", async () => {
    const c = clock();
    const rt = new ProviderRuntime({ now: c.now });
    let calls = 0;
    const fn = async () => ++calls;
    expect(await rt.call("p", "k", fn)).toBe(1);
    expect(await rt.call("p", "k", fn)).toBe(1);
    const s = rt.recorder.snapshot()[0]!;
    expect(calls).toBe(1);
    expect(s).toMatchObject({ requests: 1, successes: 1, cacheHits: 1 });
  });

  it("enforces the per-minute request limit and recovers after the window", async () => {
    const c = clock();
    const rt = new ProviderRuntime({ maxRequestsPerMinute: 2, now: c.now });
    await rt.call("p", null, async () => 1);
    await rt.call("p", null, async () => 1);
    await expect(rt.call("p", null, async () => 1)).rejects.toMatchObject({ name: "ProviderError", status: 429 });
    expect(rt.recorder.snapshot()[0]).toMatchObject({ limitDenied: 1, rateLimited: 1 });
    c.advance(61_000);
    await expect(rt.call("p", null, async () => 1)).resolves.toBe(1);
  });

  it("times out slow calls and records a redacted error without throwing raw errors", async () => {
    const rt = new ProviderRuntime({ timeoutMs: 20 });
    await expect(rt.call("slow", null, () => new Promise(() => undefined))).rejects.toBeInstanceOf(ProviderError);
    await expect(rt.call("bad", null, async () => { throw new Error("GET https://h.test/x?api-key=TOPSECRET99 failed"); })).rejects.toBeInstanceOf(ProviderError);
    const bad = rt.recorder.snapshot().find((s) => s.provider === "bad")!;
    expect(bad.errors).toBe(1);
    expect(bad.lastError).not.toContain("TOPSECRET99");
  });

  it("guards a provider without changing its interface", async () => {
    const rt = new ProviderRuntime();
    const inner: MarketLiquidityProvider = { id: "m", fetchMarketLiquidity: async (chain, address) => ({ chain, address, priceUsd: 1, source: "m", fetchedAt: "t" }) };
    const g = guardMarketProvider(inner, rt);
    expect(g.id).toBe("m");
    expect((await g.fetchMarketLiquidity("solana", "ADDR"))?.priceUsd).toBe(1);
  });
});

describe("KnownEntityLabelProvider", () => {
  it("labels built-in program addresses with confidence 1 and returns null for unknown addresses", async () => {
    const p = new KnownEntityLabelProvider(buildEntityIndex([{ chain: "solana", address: "UserAddr", kind: "exchange", label: "My CEX", source: "manual" }]));
    expect(await p.fetchLabel("solana", "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4")).toMatchObject({ category: "router", confidence: 1 });
    expect(await p.fetchLabel("solana", "UserAddr")).toMatchObject({ label: "My CEX", confidence: 0.6 });
    expect(await p.fetchLabel("solana", "Unknown")).toBeNull();
  });
});

describe("buildProviderHealth", () => {
  const base = { budget: { dailyCap: 100, usedToday: 10, automationShare: 70 }, limits: { timeoutMs: 1, maxRequestsPerMinute: 1, cacheTtlSeconds: 60, cacheMaxEntries: 100 }, cacheEntries: 0 };
  const stat = (o: Partial<import("../src").ProviderStats>) => ({ provider: "dexscreener", requests: 0, successes: 0, errors: 0, rateLimited: 0, limitDenied: 0, cacheHits: 0, avgLatencyMs: null, lastSuccessAt: null, lastErrorAt: null, lastError: null, ...o });
  const cap = (selected: string, adapters: string[]) => [{ key: "marketLiquidity" as const, label: "Market", selected, adapters }];

  it("reports disabled / unavailable / idle without claiming ok", () => {
    expect(buildProviderHealth({ ...base, capabilities: cap("none", []), stats: [] }).capabilities[0]!.status).toBe("disabled");
    expect(buildProviderHealth({ ...base, capabilities: cap("auto", []), stats: [] }).capabilities[0]!.status).toBe("unavailable");
    expect(buildProviderHealth({ ...base, capabilities: cap("auto", ["dexscreener"]), stats: [] }).capabilities[0]!.status).toBe("idle");
  });
  it("derives ok, degraded and down from accounting", () => {
    const run = (s: Partial<import("../src").ProviderStats>) => buildProviderHealth({ ...base, capabilities: cap("auto", ["dexscreener"]), stats: [stat(s)] });
    expect(run({ requests: 3, successes: 3, lastSuccessAt: "2026-01-01T00:00:01Z" }).capabilities[0]!.status).toBe("ok");
    expect(run({ requests: 4, successes: 3, errors: 1, lastSuccessAt: "2026-01-01T00:00:05Z", lastErrorAt: "2026-01-01T00:00:02Z" }).capabilities[0]!.status).toBe("degraded");
    const down = run({ requests: 2, successes: 0, errors: 2, lastErrorAt: "2026-01-01T00:00:05Z" });
    expect(down.capabilities[0]!.status).toBe("down");
    expect(down.overall).toBe("degraded");
  });
  it("flags an exhausted daily budget", () => {
    const r = buildProviderHealth({ ...base, budget: { dailyCap: 5, usedToday: 5, automationShare: 70 }, capabilities: cap("none", []), stats: [] });
    expect(r.budget.remaining).toBe(0);
    expect(r.overall).toBe("degraded");
  });
});
