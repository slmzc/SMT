import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryPerpRepository } from "@smia/shared";

const state = vi.hoisted(() => ({ repo: null as unknown, sent: [] as string[], settings: {} as Record<string, number>, alertsOn: true }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/runtime-settings", () => ({ getSettingValues: async () => state.settings }));
vi.mock("@/lib/alerts", () => ({ ALERTS_PERPS_KEY: "alertsPerps", alertSettings: async () => ({ enabled: state.alertsOn, ready: true, lang: "en" }) }));
vi.mock("@/lib/telegram", () => ({ sendTelegram: async (t: string) => { state.sent.push(t); return { ok: true }; } }));
vi.mock("@/lib/repository", () => ({ getConfig: () => ({ mode: "live" }), getPerpRepository: () => state.repo }));

const A = "0x" + "a".repeat(40);
const account = (positions: unknown[]) => ({ marginSummary: { accountValue: "2000000", totalNtlPos: "1000000", totalMarginUsed: "200000" }, withdrawable: "1", time: 1, assetPositions: positions.map((position) => ({ type: "oneWay", position })) });
const btc = (szi: string, value: string) => ({ coin: "BTC", szi, entryPx: "60000", positionValue: value, unrealizedPnl: "10", leverage: { type: "cross", value: 5 } });
const fetcher = (answers: unknown[]) => { let i = 0; return (async () => new Response(JSON.stringify(answers[Math.min(i++, answers.length - 1)]))) as unknown as typeof fetch; };

async function load() { vi.resetModules(); return import("@/lib/perps"); }

describe("smart-money scan", () => {
  beforeEach(async () => {
    Object.assign(state, { repo: new MemoryPerpRepository(), sent: [], settings: { alertsPerps: 1 }, alertsOn: true });
    await (state.repo as MemoryPerpRepository).upsertTraders([{ address: A, label: "W", source: "manual", rank: null, accountValue: null, pnlMonth: null, pnlAllTime: null, roiMonth: null }], "t0");
  });

  it("makes the first reading a baseline, then tells and stores each change", async () => {
    const { runPerpScan } = await load();
    const repo = state.repo as MemoryPerpRepository;
    const r1 = await runPerpScan({ fetchImpl: fetcher([account([btc("10", "600000")])]) });
    expect(r1).toMatchObject({ checked: 1, events: 0, sent: 0 });
    expect(await repo.listPositions(A)).toHaveLength(1);
    const r2 = await runPerpScan({ fetchImpl: fetcher([account([btc("20", "1200000")])]) });
    expect(r2).toMatchObject({ checked: 1, events: 1, sent: 1 });
    expect(state.sent[0]).toContain("INCREASED");
    const r3 = await runPerpScan({ fetchImpl: fetcher([account([])]) });
    expect(r3.events).toBe(1);
    expect((await repo.listEvents()).map((e) => e.kind).sort()).toEqual(["closed", "increased"]);
    expect(await repo.listPositions(A)).toEqual([]);
    expect(await repo.listHistory(A)).toHaveLength(3);
  });

  it("sends no message while the smart-money alerts are off, but still stores the events", async () => {
    state.settings = {};
    const { runPerpScan } = await load();
    await runPerpScan({ fetchImpl: fetcher([account([])]) });
    await runPerpScan({ fetchImpl: fetcher([account([btc("10", "600000")])]) });
    expect(state.sent).toEqual([]);
    expect(await (state.repo as MemoryPerpRepository).listEvents()).toHaveLength(1);
  });

  it("records a failed read without a URL and keeps going; a rate limit says so", async () => {
    const { runPerpScan } = await load();
    const r = await runPerpScan({ fetchImpl: (async () => new Response("slow down", { status: 429 })) as unknown as typeof fetch });
    expect(r).toMatchObject({ checked: 0, failed: 1 });
    const t = (await (state.repo as MemoryPerpRepository).listTraders())[0]!;
    expect(t.lastError).toMatch(/rate limit/);
    expect(t.lastError).not.toMatch(/https?:/);
    expect(t.baselineDone).toBe(false);
  });

  it("rejects an address that is not a wallet", async () => {
    const { addManualTrader } = await load();
    await expect(addManualTrader("nope", null)).rejects.toThrow(/not a wallet address/);
    await addManualTrader("0x" + "B".repeat(40), "  Big‮ whale ");
    expect((await (state.repo as MemoryPerpRepository).listTraders()).map((t) => [t.address.slice(0, 4), t.label])).toContainEqual(["0xbb", "Big whale"]);
  });
});
