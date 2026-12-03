import { describe, expect, it, vi } from "vitest";
import { WRAPPED_NATIVE } from "@smia/shared";

vi.mock("server-only", () => ({}));
const { EvmTransferProvider } = await import("../src/lib/evm-transfers");

const ME = "0x" + "a".repeat(40);
const PERSON = "0x" + "b".repeat(40);
const DELEGATED = "0x" + "c".repeat(40);
const CONTRACT = "0x" + "d".repeat(40);
const SPAM = "0x" + "e".repeat(40);

const row = (hash: string, from: string, to: string, token: string | null, value: number) => ({
  hash, from, to, value, category: token ? "erc20" : "external", blockNum: "0x10",
  rawContract: token ? { address: token, decimal: "0x12" } : { address: null, decimal: "0x12" },
  metadata: { blockTimestamp: "2026-11-20T10:00:00.000Z" },
});

describe("EvmTransferProvider", () => {
  it("keeps coin movements between ordinary accounts; drops contracts and unknown tokens", async () => {
    const rows = {
      toAddress: [row("0x1", PERSON, ME, null, 1), row("0x2", CONTRACT, ME, null, 1), row("0x3", PERSON, ME, SPAM, 1000)],
      fromAddress: [row("0x4", ME, DELEGATED, WRAPPED_NATIVE.base, 2)],
    };
    const alchemy = {
      calls: 0,
      transfersPage: async (q: Record<string, unknown>) => ({ rows: "toAddress" in q ? rows.toAddress : rows.fromAddress }),
      batch: async (calls: [string, unknown[]][]) => calls.map(([, p]) => (p[0] === CONTRACT ? "0x6001" : p[0] === DELEGATED ? "0xef0100" + "1".repeat(40) : "0x")),
      addTimestamps: async () => {},
    };
    const p = new EvmTransferProvider("base", alchemy as never);
    const raw = await p.fetchTransferHistory(ME, { maxPages: 4 });
    const n = p.normalizeTransfers(raw.transactions);
    expect(n.transfers.map((t) => [t.signature, t.mint])).toEqual([["0x1", "native"], ["0x4", "native"]]);
    expect(raw.reachedEnd).toBe(true);
  });
});
