import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryPerpRepository } from "@smia/shared";

const state = vi.hoisted(() => ({ names: {} as Record<string, string>, repo: null as unknown, sent: [] as string[], settings: {} as Record<string, number>, alertsOn: true }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/runtime-settings", () => ({ getSettingValues: async () => state.settings }));
vi.mock("@/lib/alerts", () => ({ ALERTS_PERPS_KEY: "alertsPerps", alertSettings: async () => ({ enabled: state.alertsOn, ready: true, lang: "en" }) }));
vi.mock("@/lib/holder-names", () => ({ savedNames: async (chain: string, list: string[]) => new Map(chain === "ethereum" ? list.filter((a) => state.names[a]).map((a) => [a, { label: state.names[a]!, category: "x", source: "s", sourceId: "" }]) : []) }));
vi.mock("@/lib/telegram", () => ({ sendTelegram: async (t: string) => { state.sent.push(t); return { ok: true }; } }));
vi.mock("@/lib/repository", () => ({ getConfig: () => ({ mode: "live" }), getPerpRepository: () => state.repo }));

const A = "0x" + "a".repeat(40);
const account = (positions: unknown[]) => ({ marginSummary: { accountValue: "2000000", totalNtlPos: "1000000", totalMarginUsed: "200000" }, withdrawable: "1", time: 1, assetPositions: positions.map((position) => ({ type: "oneWay", position })) });
const btc = (szi: string, value: string) => ({ coin: "BTC", szi, entryPx: "60000", positionValue: value, unrealizedPnl: "10", leverage: { type: "cross", value: 5 } });
const fetcher = (answers: unknown[]) => { let i = 0; return (async () => new Response(JSON.stringify(answers[Math.min(i++, answers.length - 1)]))) as unknown as typeof fetch; };

async function load() { vi.resetModules(); return import("@/lib/perps"); }

describe("smart-money scan", () => {
  beforeEach(async () => {
    Object.assign(state, { names: {}, repo: new MemoryPerpRepository(), sent: [], settings: { alertsPerps: 1 }, alertsOn: true });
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

describe("perps actions", () => {
  it("answers in place with a message instead of navigating", async () => {
    vi.resetModules();
    vi.doMock("next/cache", () => ({ revalidatePath: () => undefined }));
    vi.doMock("@/lib/repository", () => ({ getConfig: () => ({ mode: "live" }), getPerpRepository: () => state.repo }));
    const { addTraderAction } = await import("@/app/perps/actions");
    const f = new FormData(); f.set("addresses", "0x" + "c".repeat(40)); f.set("label", "Pal");
    expect(await addTraderAction(null, f)).toMatchObject({ ok: true, message: "added 1, already followed 0" });
    const bad = new FormData(); bad.set("addresses", "nope"); bad.set("label", "Pal");
    expect(await addTraderAction(null, bad)).toMatchObject({ ok: false, message: expect.stringContaining("None of the entries") });
  });
});

describe("adding a wallet that is already followed", () => {
  it("names the existing entry instead of listing it twice", async () => {
    vi.resetModules();
    const repo = new MemoryPerpRepository();
    const X = "0x" + "9".repeat(40);
    await repo.upsertTraders([{ address: X, label: null, source: "leaderboard", rank: 4, accountValue: 5, pnlMonth: 1, pnlAllTime: 1, roiMonth: 1 }], "t0");
    await repo.setTraderActive(X, false);
    state.repo = repo;
    const { addManualTrader } = await import("@/lib/perps");
    expect(await addManualTrader(X.toUpperCase().replace("0X", "0x"), "My friend")).toEqual({ existed: true });
    const list = await repo.listTraders();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ label: "My friend", source: "leaderboard", rank: 4, active: true });
  });
});

describe("names of followed traders", () => {
  it("fills a missing name from the stored labels, never over the user's name, and not after the user removed it", async () => {
    const repo = new MemoryPerpRepository();
    const [P, Q, R] = ["0x" + "1".repeat(40), "0x" + "2".repeat(40), "0x" + "3".repeat(40)];
    await repo.upsertTraders([P, Q, R].map((address) => ({ address, label: null, source: "leaderboard" as const, rank: 1, accountValue: 1, pnlMonth: 1, pnlAllTime: 1, roiMonth: 1 })), "t0");
    await repo.setTraderLabel(Q, "Mine", "user");
    await repo.setTraderLabel(R, null, "none");
    state.repo = repo;
    state.names = { [P]: "Some Fund", [Q]: "Other name", [R]: "Back again" };
    const { autoNameTraders } = await load();
    expect(await autoNameTraders(repo)).toBe(1);
    const by = Object.fromEntries((await repo.listTraders()).map((t) => [t.address, t]));
    expect(by[P]).toMatchObject({ label: "Some Fund", labelSource: "auto" });
    expect(by[Q]).toMatchObject({ label: "Mine", labelSource: "user" });
    expect(by[R]).toMatchObject({ label: null, labelSource: "none" });
    await repo.upsertTraders([{ address: R, label: "Leaderboard name", source: "leaderboard", rank: 1, accountValue: 1, pnlMonth: 1, pnlAllTime: 1, roiMonth: 1 }], "t1");
    expect((await repo.listTraders()).find((t) => t.address === R)!.label).toBeNull();
  });
});

describe("several wallets of one entity", () => {
  it("adds many at once under one name, counts repeats and skips what is not an address", async () => {
    vi.resetModules();
    const repo = new MemoryPerpRepository();
    state.repo = repo;
    const { addManualTraders } = await import("@/lib/perps");
    const a = "0x" + "a".repeat(40), b = "0x" + "B".repeat(40);
    expect(await addManualTraders(`${a}\n${b}, nope ${a}`, "Fund Z")).toEqual({ added: 2, existed: 0, invalid: ["nope"] });
    expect(await addManualTraders(a, "Fund Z")).toMatchObject({ added: 0, existed: 1 });
    expect((await repo.listTraders()).map((t) => t.label)).toEqual(["Fund Z", "Fund Z"]);
    await expect(addManualTraders("", "x")).rejects.toThrow(/at least one/);
    await expect(addManualTraders(a, " ")).rejects.toThrow(/name/);
  });
});
