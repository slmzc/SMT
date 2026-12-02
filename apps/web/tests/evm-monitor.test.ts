import { beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ enabled: true, snapshots: [] as { source: string; capturedAt: string }[], trades: [] as Record<string, unknown>[], send: vi.fn(async () => ({ ok: true })) }));
const addTrade = (signature: string) => s.trades.push({ signature, tokenMint: "0xt", side: "buy", quoteAmount: 1, quoteKind: "NATIVE", blockTime: new Date().toISOString() });

vi.mock("server-only", () => ({}));
vi.mock("@/lib/alerts", () => ({ alertSettings: async () => ({ enabled: s.enabled, ready: true }) }));
vi.mock("@/lib/telegram", () => ({ sendTelegram: s.send }));
vi.mock("@/lib/runtime-settings", () => ({ getRuntimeConfig: async () => ({ mode: "live", alchemyKeys: { ethereum: "k" }, dailyApiCap: 500, automationShare: 50, heliusMaxPages: 3 }) }));
vi.mock("@/lib/evm-history", () => ({ refreshEvmWallet: async () => { addTrade(`n${s.trades.length}`); return { ok: true, message: "" }; } }));
vi.mock("@/lib/repository", () => ({
  getRepository: async () => ({
    listWallets: async ({ chain }: { chain: string }) => ({ items: chain === "ethereum" ? [{ id: "w" }] : [] }),
    getWallet: async () => ({ id: "w", chain: "ethereum", address: "0x" + "a".repeat(40), isSynthetic: false, displayLabel: null, metricsSnapshots: s.snapshots }),
    listTrades: async () => [...s.trades],
  }),
}));

import { runEvmMonitor } from "@/lib/evm-monitor";

beforeEach(() => { s.enabled = true; s.snapshots = []; s.trades = []; s.send.mockClear(); });

describe("EVM monitoring", () => {
  it("sends nothing for the first read of a wallet", async () => {
    expect(await runEvmMonitor(true)).toMatchObject({ checked: 1, newTrades: 1, sent: 0 });
  });
  it("announces only new trades once the wallet has been read", async () => {
    addTrade("old");
    s.snapshots = [{ source: "alchemy", capturedAt: "2026-01-01T00:00:00Z" }];
    expect(await runEvmMonitor(true)).toMatchObject({ newTrades: 1, sent: 1 });
    expect(s.send).toHaveBeenCalledTimes(1);
  });
  it("stays silent while alerts are OFF", async () => {
    s.enabled = false;
    s.snapshots = [{ source: "alchemy", capturedAt: "2026-01-01T00:00:00Z" }];
    expect((await runEvmMonitor(false)).sent).toBe(0);
    expect(s.send).not.toHaveBeenCalled();
  });
});
