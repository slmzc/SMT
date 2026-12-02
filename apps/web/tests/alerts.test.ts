import { MemoryAppSettingsRepository, MemorySignalLogRepository, MemoryWalletRepository, syntheticAddress } from "@smia/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const TOKEN = `123456789:${"a".repeat(35)}`;
const mint = syntheticAddress("al-mint");
const state = vi.hoisted(() => ({
  config: {} as Record<string, unknown>, settings: null as unknown, log: null as unknown, wallets: null as unknown, radar: null as unknown,
  sent: [] as string[], quote: 1 as number | null, warned: [] as unknown[],
}));
vi.mock("@/lib/repository", () => ({
  getConfig: () => state.config,
  getRepository: async () => state.wallets,
  getSignalLogRepository: async () => state.log,
  getAppSettingsRepository: async () => state.settings,
}));
vi.mock("@/lib/runtime-settings", () => ({ getSettingValues: async () => (state.settings as MemoryAppSettingsRepository).get() }));
vi.mock("@/lib/buy-radar", () => ({ loadBuyRadar: async () => state.radar }));
vi.mock("@/lib/market", () => ({ getQuotes: async (m: string[]) => new Map(state.quote === null ? [] : m.map((x) => [x, { priceUsd: state.quote, marketCapUsd: 5000 }])) }));
vi.mock("@/lib/risk", () => ({ getRiskViews: async () => new Map() }));
vi.mock("@/lib/token-names", () => ({ getTokenNames: async () => new Map() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: (...a: unknown[]) => state.warned.push(a), error: () => {}, info: () => {} } }));

const { processSignals, recordMoves, ALERTS_KEY } = await import("@/lib/alerts");
const { sendTelegram } = await import("@/lib/telegram");

const buyer = (n: string) => ({ address: syntheticAddress(n), exited: false });
const radar = () => ({
  synthetic: false, events: [], clusterOf: new Map(),
  tokens: [{ mint, independent: 2, lastBuyAt: new Date().toISOString(), buyers: [buyer("a"), buyer("b")] }],
});
const log = () => state.log as MemorySignalLogRepository;
const turnOn = () => (state.settings as MemoryAppSettingsRepository).save({ [ALERTS_KEY]: 1 }, "test");

beforeEach(() => {
  state.config = { mode: "live", telegramBotToken: TOKEN, telegramChatId: "42" };
  state.settings = new MemoryAppSettingsRepository();
  state.log = new MemorySignalLogRepository();
  state.wallets = new MemoryWalletRepository();
  state.radar = radar();
  state.sent = [];
  state.warned = [];
  state.quote = 1;
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => (state.sent.push(JSON.parse(init.body).text), new Response("{}", { status: 200 }))));
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("alerts", () => {
  it("are OFF until switched on: the signal is recorded and nothing is sent", async () => {
    expect(await processSignals()).toMatchObject({ recorded: 1, sent: 0 });
    expect(state.sent).toHaveLength(0);
    // Switching on later must not send what was already seen.
    await turnOn();
    expect(await processSignals()).toMatchObject({ recorded: 0, sent: 0 });
    expect(state.sent).toHaveLength(0);
  });

  it("send a new signal once when ON", async () => {
    await turnOn();
    expect(await processSignals()).toMatchObject({ recorded: 1, sent: 1 });
    await processSignals();
    expect(state.sent).toHaveLength(1);
    expect(state.sent[0]).toContain("BUYING");
    expect((await log().list())[0]!.notifiedAt).not.toBeNull();
  });

  it("never send invented demo signals or send without a well-formed Telegram setup", async () => {
    await turnOn();
    state.radar = { ...radar(), synthetic: true };
    await processSignals();
    state.log = new MemorySignalLogRepository();
    state.radar = radar();
    state.config = { mode: "live", telegramBotToken: "bad token/../x", telegramChatId: "42" };
    await processSignals();
    expect(state.sent).toHaveLength(0);
  });

  it("reads the price when due and marks it missed when too late", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    state.radar = radar();
    await processSignals();
    state.radar = { ...radar(), tokens: [] };
    vi.setSystemTime(new Date("2026-12-01T01:05:00Z"));
    state.quote = 3;
    await processSignals();
    expect((await log().list())[0]!.outcomes["1h"]).toMatchObject({ status: "ok", priceUsd: 3 });
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
    await processSignals();
    expect((await log().list())[0]!.outcomes["24h"]).toMatchObject({ status: "missed", priceUsd: null });
  });

  it("announce a token move once, only when ON", async () => {
    const move = { from: syntheticAddress("from"), to: syntheticAddress("to"), mint, amount: 100, at: new Date().toISOString(), signature: "mv1" };
    await recordMoves([move]);
    expect(state.sent).toHaveLength(0);
    await turnOn();
    await recordMoves([move, { ...move, signature: "mv2" }]);
    await recordMoves([{ ...move, signature: "mv2" }]);
    expect(state.sent).toHaveLength(1);
    expect(state.sent[0]).toContain("TOKEN MOVED");
  });

  it("never put the bot token in logs or reasons", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { throw new Error(`failed ${url}`); }));
    const r = await sendTelegram("x");
    expect(r.ok).toBe(false);
    expect(JSON.stringify([r, state.warned])).not.toContain(TOKEN);
  });
});
