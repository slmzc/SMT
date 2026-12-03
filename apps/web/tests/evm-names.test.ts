import { afterAll, describe, expect, it, vi } from "vitest";
import { MemoryAnalysisSnapshotRepository, MemoryTokenIdentityRepository } from "@smia/shared";

vi.mock("server-only", () => ({}));
const TOKEN = "0x" + "7".repeat(40);
const LOGO = "https://static.alchemyapi.io/images/assets/1.png";
const store = new MemoryTokenIdentityRepository();
const snapshots = new MemoryAnalysisSnapshotRepository();
const metadata = vi.fn(async () => new Map([[TOKEN, { symbol: "TST", name: "Test", logoUrl: LOGO }]]));
const market = vi.fn(async () => new Map());
vi.mock("../src/lib/repository", () => ({
  getConfig: () => ({ mode: "live" }), getTokenIdentityRepository: async () => store, getTokenRepository: async () => ({}), getSnapshotRepository: async () => snapshots,
}));
vi.mock("../src/lib/evm-market", () => ({ getEvmMarket: market, publicBatch: async () => [] }));
vi.mock("../src/lib/evm-read", () => ({ getEvmMetadata: metadata }));
vi.mock("../src/lib/provider-budget", () => ({ leaseHelius: async () => ({ granted: 0 }) }));

afterAll(() => vi.restoreAllMocks());

describe("EVM token names and icons", () => {
  it("takes the icon from token metadata and keeps it per chain", async () => {
    const { getEvmTokenNames } = await import("../src/lib/token-names");
    expect((await getEvmTokenNames("base", [TOKEN])).get(TOKEN)).toMatchObject({ symbol: "TST", logoUrl: LOGO });
    expect((await store.getMany([`base:${TOKEN}`]))[0]).toMatchObject({ symbol: "TST", logoUrl: LOGO });
    // A new server instance finds it stored and asks nobody.
    vi.resetModules();
    metadata.mockClear();
    market.mockClear();
    const again = await (await import("../src/lib/token-names")).getEvmTokenNames("base", [TOKEN]);
    expect(again.get(TOKEN)?.logoUrl).toBe(LOGO);
    expect(metadata).not.toHaveBeenCalled();
    expect(market).not.toHaveBeenCalled();
  });
});

describe("stored chain reads", () => {
  it("reads once, serves the stored result, and keeps it when a later read fails", async () => {
    const { loadOrRead } = await import("../src/lib/evm-snapshot");
    const read = vi.fn(async (): Promise<{ n: number } | null> => ({ n: 1 }));
    expect((await loadOrRead("evm_launch", "base", TOKEN, read))?.data).toEqual({ n: 1 });
    expect((await loadOrRead("evm_launch", "base", TOKEN, read))?.data).toEqual({ n: 1 });
    expect(read).toHaveBeenCalledTimes(1);
    expect((await loadOrRead("evm_launch", "base", TOKEN, async () => null, true))?.data).toEqual({ n: 1 });
    expect((await loadOrRead("evm_launch", "base", TOKEN, async () => ({ n: 2 }), true))?.data).toEqual({ n: 2 });
  });
});
