import { describe, expect, it } from "vitest";
import { MemoryBtcRepository, btcEntityCards, btcAddressType, normalizeBtcAddress, parseBtcAddressStats, parseBtcTx, summarizeFlows, type BtcStoredTx } from "../src";

describe("btcAddressType", () => {
  it("accepts real mainnet addresses of each kind", () => {
    expect(btcAddressType("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa")).toBe("p2pkh");
    expect(btcAddressType("3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy")).toBe("p2sh");
    expect(btcAddressType("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4")).toBe("p2wpkh");
    expect(btcAddressType("BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4")).toBe("p2wpkh");
    expect(btcAddressType("bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297")).toBe("p2tr");
  });
  it("refuses a wrong checksum, mixed case, test-network and other chains' addresses", () => {
    expect(btcAddressType("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb")).toBeNull();
    expect(btcAddressType("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5")).toBeNull();
    expect(btcAddressType("bc1qW508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4")).toBeNull();
    expect(btcAddressType("tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx")).toBeNull();
    expect(btcAddressType("0x" + "a".repeat(40))).toBeNull();
    expect(btcAddressType("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM")).toBeNull();
    expect(btcAddressType("")).toBeNull();
  });
  it("lower-cases only bech32 addresses", () => {
    expect(normalizeBtcAddress("BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4")).toBe("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4");
    expect(normalizeBtcAddress(" 1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa ")).toBe("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa");
  });
});

const ME = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa";
const tx = (vin: [string, number][], vout: [string, number][], extra: Record<string, unknown> = {}) => ({
  txid: "b".repeat(64), fee: 250, status: { confirmed: true, block_height: 800000, block_time: 1_700_000_000 },
  vin: vin.map(([a, v]) => ({ prevout: { scriptpubkey_address: a, value: v } })), vout: vout.map(([a, v]) => ({ scriptpubkey_address: a, value: v })), ...extra,
});

describe("parseBtcTx", () => {
  it("reads a payment received", () => {
    const e = parseBtcTx(ME, tx([["bc1qsender", 300_000_000]], [[ME, 100_000_000], ["bc1qsender", 199_999_750]]))!;
    expect(e).toMatchObject({ direction: "in", inSats: 100_000_000, outSats: 0, netSats: 100_000_000, feeSats: 250, confirmed: true, blockHeight: 800000 });
    expect(e.counterparties[0]).toEqual({ address: "bc1qsender", sats: 300_000_000 });
  });
  it("counts change that returns to the sender, so only the net movement is the payment", () => {
    const e = parseBtcTx(ME, tx([[ME, 500_000_000]], [["bc1qshop", 120_000_000], [ME, 379_999_750]]))!;
    expect(e).toMatchObject({ direction: "out", inSats: 379_999_750, outSats: 500_000_000, netSats: -120_000_250 });
    expect(e.counterparties).toEqual([{ address: "bc1qshop", sats: 120_000_000 }]);
  });
  it("treats an unconfirmed transaction as pending and flags batches", () => {
    const outs: [string, number][] = Array.from({ length: 20 }, (_, i) => [`bc1qout${i}`, 1000]);
    const e = parseBtcTx(ME, tx([[ME, 100_000]], outs, { status: { confirmed: false } }))!;
    expect(e).toMatchObject({ confirmed: false, blockTime: null, batch: true, direction: "out", counterpartyCount: 20 });
    expect(e.counterparties).toHaveLength(8);
  });
  it("ignores transactions that do not touch the address and malformed ones", () => {
    expect(parseBtcTx(ME, tx([["x", 5]], [["y", 4]]))).toBeNull();
    expect(parseBtcTx(ME, { txid: "short" })).toBeNull();
    expect(parseBtcTx(ME, null)).toBeNull();
  });
});

describe("parseBtcAddressStats", () => {
  it("adds the pending movement to the confirmed balance", () => {
    expect(parseBtcAddressStats({ chain_stats: { funded_txo_sum: 1000, spent_txo_sum: 400, tx_count: 3 }, mempool_stats: { funded_txo_sum: 0, spent_txo_sum: 100, tx_count: 1 } })).toEqual({ balanceSats: 500, txCount: 4, pendingNetSats: -100 });
    expect(parseBtcAddressStats({})).toBeNull();
  });
});

const row = (category: "whale" | "exchange", net: number, hoursAgo: number) => ({ category, address: "a", netSats: net, inSats: Math.max(net, 0), outSats: Math.max(-net, 0), seenAt: new Date(Date.parse("2026-12-05T12:00:00Z") - hoursAgo * 3_600_000).toISOString() });
describe("summarizeFlows", () => {
  it("splits by window and category", () => {
    const f = summarizeFlows([row("whale", 500, 2), row("exchange", -200, 30), row("whale", -50, 400), row("exchange", 10, 800)], new Date("2026-12-05T12:00:00Z"));
    expect(f["24h"].whale).toMatchObject({ inSats: 500, netSats: 500, txCount: 1 });
    expect(f["24h"].exchange.txCount).toBe(0);
    expect(f["7d"].all.netSats).toBe(300);
    expect(f["30d"].whale).toMatchObject({ inSats: 500, outSats: 50, netSats: 450, txCount: 2 });
    expect(f["30d"].all.txCount).toBe(3);
  });
});

describe("MemoryBtcRepository", () => {
  const stored = (txid: string, net: number): BtcStoredTx => ({ ...parseBtcTx(ME, { ...tx([["s", 10]], [[ME, net]]), txid })!, address: ME, firstSeenAt: "2026-12-05T00:00:00Z", btcUsd: null, isNew: false, notifiedAt: null });
  it("names an existing wallet instead of adding it twice, keeps old transactions when a seen one confirms, and cascades on remove", async () => {
    const r = new MemoryBtcRepository();
    expect(await r.upsertWallet({ address: ME, label: "A", category: "whale" }, "t0")).toEqual({ existed: false });
    expect(await r.upsertWallet({ address: ME, label: "B", category: "exchange" }, "t1")).toEqual({ existed: true });
    expect((await r.listWallets())).toHaveLength(1);
    expect((await r.listWallets())[0]).toMatchObject({ label: "B", category: "exchange" });
    const first = await r.saveTxs([stored("c".repeat(64), 100)]);
    expect(first).toHaveLength(1);
    expect(await r.saveTxs([{ ...stored("c".repeat(64), 100), confirmed: false }])).toHaveLength(0);
    expect(await r.listTxs({ address: ME })).toHaveLength(1);
    expect(await r.listTxs({ minAbsSats: 1000 })).toHaveLength(0);
    await r.removeWallet(ME);
    expect(await r.listTxs()).toEqual([]);
  });
});

describe("btcEntityCards", () => {
  const w = (address: string, label: string, category: "whale" | "exchange", bal: number | null) => ({ address, label, category, active: true, addedAt: "t", lastCheckedAt: bal === null ? null : "2026-12-05T00:00:00Z", lastError: null, balanceSats: bal, txCount: 0, baselineDone: true });
  it("groups wallets that share a name into one entity and adds the balances", () => {
    const cards = btcEntityCards([w("a", "Big Exchange", "exchange", 500), w("b", "big exchange ", "exchange", 700), w("c", "Whale", "whale", 2000), w("d", "Fresh", "whale", null)]);
    expect(cards.map((c) => [c.name, c.wallets.length, c.balanceSats, c.incomplete])).toEqual([["Whale", 1, 2000, false], ["Big Exchange", 2, 1200, false], ["Fresh", 1, 0, true]]);
    expect(cards[1]!.wallets[0]!.address).toBe("b");
  });
});
