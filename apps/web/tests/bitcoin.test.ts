import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBtcRepository } from "@smia/shared";

const state = vi.hoisted(() => ({ repo: null as unknown, sent: [] as string[], settings: {} as Record<string, number> }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/runtime-settings", () => ({ getSettingValues: async () => state.settings }));
vi.mock("@/lib/alerts", () => ({ ALERTS_BTC_KEY: "alertsBitcoin", alertSettings: async () => ({ enabled: true, ready: true, lang: "en" }) }));
vi.mock("@/lib/telegram", () => ({ sendTelegram: async (t: string) => { state.sent.push(t); return { ok: true }; } }));
vi.mock("@/lib/repository", () => ({ getConfig: () => ({ mode: "live" }), getBtcRepository: () => state.repo }));

const ME = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa";
const tx = (id: string, inSats: number, confirmed = true) => ({
  txid: id.repeat(64), fee: 200, status: confirmed ? { confirmed: true, block_height: 1, block_time: 1_700_000_000 } : { confirmed: false },
  vin: [{ prevout: { scriptpubkey_address: "bc1qsender", value: inSats + 200 } }], vout: [{ scriptpubkey_address: ME, value: inSats }],
});
const explorer = (txs: unknown[], balance: number, status = 200) => (async (url: string | URL | Request) => {
  const u = String(url);
  if (status !== 200) return new Response("no", { status });
  if (u.includes("/v1/prices")) return new Response(JSON.stringify({ USD: 100000 }));
  if (u.endsWith(`/address/${ME}`)) return new Response(JSON.stringify({ chain_stats: { funded_txo_sum: balance, spent_txo_sum: 0, tx_count: txs.length }, mempool_stats: { funded_txo_sum: 0, spent_txo_sum: 0, tx_count: 0 } }));
  return new Response(JSON.stringify(txs));
}) as unknown as typeof fetch;

async function load() { vi.resetModules(); return import("@/lib/bitcoin"); }

describe("bitcoin scan", () => {
  beforeEach(async () => {
    Object.assign(state, { repo: new MemoryBtcRepository(), sent: [], settings: { alertsBitcoin: 1, btcAlertMinBtc: 10 } });
    await (state.repo as MemoryBtcRepository).upsertWallet({ address: ME, label: "Whale", category: "whale" }, "t0");
  });

  it("stores the first reading as a starting point, then reports and alerts only on new big movements", async () => {
    const { runBtcScan } = await load();
    const repo = state.repo as MemoryBtcRepository;
    const r1 = await runBtcScan({ fetchImpl: explorer([tx("a", 5_000_000_000)], 5_000_000_000) });
    expect(r1).toMatchObject({ checked: 1, newTxs: 0, sent: 0 });
    expect((await repo.listTxs())[0]).toMatchObject({ isNew: false, netSats: 5_000_000_000 });
    const r2 = await runBtcScan({ fetchImpl: explorer([tx("c", 2_000_000_000), tx("d", 100_000_000, false), tx("a", 5_000_000_000)], 7_100_000_000) });
    expect(r2).toMatchObject({ checked: 1, newTxs: 2, sent: 1 });
    expect(state.sent[0]).toContain("RECEIVED 20.000 BTC");
    expect(state.sent[0]).not.toContain("1.000 BTC");
    expect((await repo.listBalances(ME)).map((b) => b.balanceSats)).toEqual([7_100_000_000, 5_000_000_000]);
    expect((await repo.listWallets())[0]).toMatchObject({ balanceSats: 7_100_000_000, baselineDone: true });
  });

  it("does not report a transaction twice, and updates one that confirms", async () => {
    const { runBtcScan } = await load();
    const repo = state.repo as MemoryBtcRepository;
    await runBtcScan({ fetchImpl: explorer([], 0) });
    expect((await runBtcScan({ fetchImpl: explorer([tx("e", 3_000_000_000, false)], 3_000_000_000) })).newTxs).toBe(1);
    expect((await runBtcScan({ fetchImpl: explorer([tx("e", 3_000_000_000, true)], 3_000_000_000) })).newTxs).toBe(0);
    expect((await repo.listTxs())[0]).toMatchObject({ confirmed: true });
    expect(state.sent).toHaveLength(1);
  });

  it("sends nothing while Bitcoin alerts are off, and records a failure without a URL", async () => {
    state.settings = {};
    const { runBtcScan } = await load();
    await runBtcScan({ fetchImpl: explorer([], 0) });
    await runBtcScan({ fetchImpl: explorer([tx("f", 9_000_000_000)], 9_000_000_000) });
    expect(state.sent).toEqual([]);
    const bad = await runBtcScan({ fetchImpl: explorer([], 0, 429) });
    expect(bad).toMatchObject({ checked: 0, failed: 1 });
    const w = (await (state.repo as MemoryBtcRepository).listWallets())[0]!;
    expect(w.lastError).toMatch(/rate limit/);
    expect(w.lastError).not.toMatch(/https?:/);
  });

  it("refuses a bad address and names a wallet that is already followed", async () => {
    const { addBtcWallet } = await load();
    await expect(addBtcWallet("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb", "x", "whale")).rejects.toThrow(/not a valid Bitcoin address/);
    await expect(addBtcWallet(ME, "  ", "whale")).rejects.toThrow(/name/);
    expect(await addBtcWallet(ME, "Renamed", "institution")).toEqual({ existed: true });
    expect((await (state.repo as MemoryBtcRepository).listWallets())[0]).toMatchObject({ label: "Renamed", category: "institution" });
  });
});

describe("several addresses of one entity", () => {
  it("adds many at once under one name and type", async () => {
    const { addBtcWallets, addedMessage } = await load();
    const r = await addBtcWallets(`${ME}\nbc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4, bad, 3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy`, "Big Fund", "institution");
    expect(r).toEqual({ added: 2, existed: 1, invalid: ["bad"] });
    expect(addedMessage(r)).toBe("added 2, already followed 1, not valid 1 (bad)");
    const list = await (state.repo as MemoryBtcRepository).listWallets();
    expect(list.map((w) => [w.label, w.category])).toEqual([["Big Fund", "institution"], ["Big Fund", "institution"], ["Big Fund", "institution"]]);
    await expect(addBtcWallets("", "x", "whale")).rejects.toThrow(/at least one/);
  });
});
