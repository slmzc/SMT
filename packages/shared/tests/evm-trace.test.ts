import { describe, expect, it } from "vitest";
import { tokenResults } from "../src/token-analysis";
import { computeUnrealizedPnl } from "../src/unrealized-pnl";
import { chainTraceDefaults, resolveLimits, traceRelationships } from "../src/tracer";
import { buildEntityIndex } from "../src/known-entities";
import { summarizeEdge } from "../src/relationships";
import type { TransferHistoryProvider } from "../src/providers";
import type { Transfer } from "../src/helius-transfers";

const ROOT = "0x" + "1".repeat(40);
const OTHER = "0x" + "2".repeat(40);
const NOW = new Date("2026-12-01T00:00:00Z");

const tx = (signature: string, from: string, to: string, mint: string, amount: number): Transfer => ({
  signature, blockTime: "2026-11-20T10:00:00.000Z", from, to, mint, amount,
});

function provider(rows: Transfer[]): TransferHistoryProvider {
  return {
    id: "alchemy:base",
    chains: ["base"],
    fetchTransferHistory: async (address) => ({
      transactions: rows.filter((r) => r.from === address || r.to === address), pagesFetched: 1, reachedEnd: true, rateLimited: false,
    }),
    normalizeTransfers: (t) => ({ transfers: t as Transfer[], parsed: t.length, ignored: 0, unparsed: 0, unparsedReasons: {} }),
  };
}

describe("EVM relationship tracing", () => {
  it("builds funding and transfer links in the chain's own coin, with coin-sized thresholds", async () => {
    const rows = [tx("0xa", OTHER, ROOT, "native", 0.2), tx("0xb", ROOT, OTHER, "native", 0.05), tx("0xc", ROOT, OTHER, "native", 0.00001)];
    const { limits, notes } = resolveLimits({ ...chainTraceDefaults("base"), maxHops: 1, apiCallsAvailable: 50 });
    const r = await traceRelationships({ chain: "base", root: ROOT, provider: provider(rows), limits, limitNotes: notes, entities: buildEntityIndex([]), isExcluded: () => false, now: () => NOW });
    const funding = r.edges.find((e) => e.type === "funding")!;
    expect(funding).toMatchObject({ chain: "base", from: OTHER, to: ROOT, totalSol: 0.2 });
    expect(summarizeEdge(funding)).toContain("ETH");
    expect(summarizeEdge(funding)).not.toContain("SOL");
    expect(r.funding[0]!.note).toContain("ETH");
    expect(r.funding[0]!.isFirstEver).toBe(true);
    // The 0.00001 transfer is dust and is no evidence.
    const back = r.edges.find((e) => e.type === "transfer" && e.from === ROOT)!;
    expect(back.evidence.map((e) => e.signature)).toEqual(["0xb"]);
  });

  it("never claims a first funding when the provider can miss incoming money", async () => {
    const { limits, notes } = resolveLimits({ ...chainTraceDefaults("base"), maxHops: 1, apiCallsAvailable: 50 });
    const p = { ...provider([tx("0xa", OTHER, ROOT, "native", 0.2)]), fundingMayBeHidden: true };
    const r = await traceRelationships({ chain: "base", root: ROOT, provider: p, limits, limitNotes: notes, entities: buildEntityIndex([]), isExcluded: () => false, now: () => NOW });
    expect(r.funding[0]!.isFirstEver).toBe(false);
    expect(r.funding[0]!.note).toContain("NOT necessarily");
  });

  it("keeps Solana's thresholds unchanged and uses smaller ones for dearer coins", () => {
    expect(chainTraceDefaults("solana")).toEqual({});
    expect(chainTraceDefaults("ethereum").minEdgeSol).toBeLessThan(chainTraceDefaults("bnb").minEdgeSol!);
  });
});

describe("unrealized PnL for cost paid in the chain's coin", () => {
  const position = { tokenMint: "0xt", status: "open", netQuantity: 10, openCostBasis: { SOL: 0, USD: 0, NATIVE: 0.01 } } as never;
  it("stays unpriced without a coin price and converts with one", () => {
    expect(computeUnrealizedPnl([position], { tokenUsd: { "0xt": 5 } }).positions[0]!.pricing).toBe("unsupported_cost_currency");
    const r = computeUnrealizedPnl([position], { tokenUsd: { "0xt": 5 }, nativeUsd: 3000 });
    expect(r.positions[0]).toMatchObject({ pricing: "priced", costBasisUsd: 30, unrealizedPnlUsd: 20 });
  });
});

describe("results for tokens traded for an EVM coin", () => {
  const t = (side: "buy" | "sell", quoteAmount: number, hour: number) => ({ signature: `${side}${hour}`, blockTime: `2026-11-01T0${hour}:00:00.000Z`, source: "x", side, tokenMint: "0xt", tokenAmount: 10, quoteMint: "native", quoteAmount, quoteKind: "NATIVE" as const });
  it("judges them instead of calling them unknown", () => {
    expect(tokenResults([t("buy", 0.1, 1), t("sell", 0.5, 2)])[0]).toMatchObject({ verdict: "winner", pnlNative: 0.4 });
    expect(tokenResults([t("buy", 0.5, 1), t("sell", 0.1, 2)])[0]!.verdict).toBe("loss");
    expect(tokenResults([t("buy", 0.5, 1)])[0]!.verdict).toBe("holding");
  });
});
