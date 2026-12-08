import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PoolSnapshot } from "@smia/shared";

const state = vi.hoisted(() => ({ mode: "live", trend: false, sent: [] as string[], stored: new Map<string, unknown>(), pools: [] as unknown[], readFails: false, writes: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/runtime-settings", () => ({ getRuntimeConfig: async () => ({ mode: state.mode }) }));
vi.mock("@/lib/market-switches", () => ({ getMarketSwitches: async () => ({ geckoterminal: true }) }));
vi.mock("@/lib/geckoterminal", () => ({ geckoPools: async (chain: string) => (chain === "base" ? state.pools : []) }));
vi.mock("@/lib/alerts", () => ({ alertSettings: async () => ({ enabled: true, trend: state.trend, ready: true, lang: "en" }) }));
vi.mock("@/lib/telegram", () => ({ sendTelegram: async (text: string) => { state.sent.push(text); return { ok: true }; } }));
vi.mock("@/lib/repository", () => ({
  getSnapshotRepository: async () => ({
    get: async (_k: string, chain: string) => {
      if (state.readFails) throw new Error("down");
      return state.stored.has(chain) ? { data: state.stored.get(chain) } : null;
    },
    save: async (s: { chain: string; data: unknown }) => { state.writes++; state.stored.set(s.chain, s.data); },
  }),
}));

const rising: PoolSnapshot = {
  chain: "base", pool: "p", token: "0x" + "a".repeat(40), symbol: "UP", name: null, logoUrl: null, priceUsd: 1, marketCapUsd: null, fdvUsd: 900_000,
  liquidityUsd: 80_000, createdAt: "2026-01-01T00:00:00Z", change: { m5: 9, h1: 20, h24: 20 }, volume: { m5: 20_000, h1: 60_000, h24: 90_000 },
  flow: { m5: { buys: 60, sells: 20, buyers: 45, sellers: 15 }, h1: { buys: 200, sells: 90, buyers: 120, sellers: 60 } },
};

async function load() {
  vi.resetModules();
  return import("@/lib/trending");
}

describe("trend scan", () => {
  beforeEach(() => Object.assign(state, { mode: "live", trend: false, sent: [], stored: new Map(), pools: [rising], readFails: false, writes: 0 }));

  it("sends nothing while trend alerts are off, but remembers the token", async () => {
    const { runTrendScan } = await load();
    expect(await runTrendScan()).toMatchObject({ starting: 1, sent: 0 });
    expect((await runTrendScan()).read).toBeGreaterThanOrEqual(5);
    expect(state.sent).toEqual([]);
    expect((state.stored.get("base") as { items: unknown[] }).items).toHaveLength(1);
  });

  it("sends one message per token when switched on", async () => {
    state.trend = true;
    const { runTrendScan } = await load();
    expect((await runTrendScan()).sent).toBe(1);
    expect((await runTrendScan()).sent).toBe(0);
    expect(state.sent).toHaveLength(1);
    expect(state.sent[0]).toContain("UP");
    expect(state.sent[0]).toContain("not advice");
  });

  it("never writes over a list it could not read", async () => {
    state.readFails = true;
    const { scanChain } = await load();
    expect((await scanChain("base")).saved).toBe(false);
    expect(state.writes).toBe(0);
  });
});
