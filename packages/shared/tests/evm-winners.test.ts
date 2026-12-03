import { describe, expect, it } from "vitest";
import { evmWinnerSummary } from "../src/evm-winners";
import { judgeTrader } from "../src/network-intel";

const t = (mint: string, side: "buy" | "sell", quoteAmount: number, hour: number) => ({ signature: `${mint}${side}${hour}`, blockTime: `2026-11-01T${String(hour).padStart(2, "0")}:00:00.000Z`, source: "x", side, tokenMint: mint, tokenAmount: 10, quoteMint: "native", quoteAmount, quoteKind: "NATIVE" as const });

describe("EVM winners", () => {
  it("lists winning tokens and nets every closed token in the chain coin", () => {
    const s = evmWinnerSummary("base", [t("0xa", "buy", 0.1, 1), t("0xa", "sell", 0.5, 2), t("0xb", "buy", 0.3, 3), t("0xb", "sell", 0.1, 4)])!;
    expect(s.wins).toHaveLength(1);
    expect(s.wins[0]).toMatchObject({ mint: "0xa", roiPct: 400 });
    expect(s.netNative).toBeCloseTo(0.2);
    expect(s.netUsd).toBeNull();
  });
  it("is null without a win", () => {
    expect(evmWinnerSummary("base", [t("0xa", "buy", 0.5, 1), t("0xa", "sell", 0.1, 2)])).toBeNull();
  });
  it("grades a wallet that lost more coin than it won as a net loss", () => {
    expect(judgeTrader([t("0xa", "buy", 0.1, 1), t("0xa", "sell", 0.3, 3), t("0xb", "buy", 2, 5), t("0xb", "sell", 0.5, 7)]).grade).toBe("net-loss");
  });
});
