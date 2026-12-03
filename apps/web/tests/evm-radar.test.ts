import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const NOW = new Date("2026-12-01T12:00:00Z");
const TOKEN = "0x" + "7".repeat(40);
const FUNDER = "0x" + "f".repeat(40);
const wallet = (id: string, c: string) => ({ id, chain: "base", address: "0x" + c.repeat(40), displayLabel: id, isSynthetic: false });
const wallets = [wallet("w1", "1"), wallet("w2", "2"), wallet("w3", "3")];
const buy = (signature: string) => ({ signature, blockTime: "2026-12-01T11:00:00.000Z", source: "x", side: "buy", tokenMint: TOKEN, tokenAmount: 100, quoteMint: "native", quoteAmount: 0.5, quoteKind: "NATIVE" });

vi.mock("../src/lib/evm-monitor", () => ({ monitoredEvmWallets: async () => wallets }));
vi.mock("../src/lib/token-names", () => ({ getEvmTokenNames: async () => new Map([[TOKEN, { symbol: "TST" }]]) }));
vi.mock("../src/lib/repository", () => ({
  getRepository: async () => ({
    listTrades: async (id: string) => [buy(`0x${id}`)],
    // w1 and w2 were paid by the same address.
    listRelationships: async () => [wallets[0], wallets[1]].map((w) => ({ from: FUNDER, to: w!.address, viaInfrastructure: false })),
    listKnownEntities: async () => [],
  }),
}));

const { loadEvmRadar } = await import("../src/lib/evm-radar");

describe("EVM buy radar", () => {
  it("counts wallets with the same funder as one buyer and sums the chain's coin", async () => {
    const view = await loadEvmRadar("6h", NOW);
    expect(view.followed).toBe(3);
    expect(view.rows).toHaveLength(1);
    expect(view.rows[0]).toMatchObject({ chain: "base", symbol: "TST", holders: 3, independent: 2, boughtNative: 1.5 });
  });
});
