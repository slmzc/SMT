import type { Trade } from "./analytics";
import { isMoneyAsset } from "./cluster-coins";
import { tokenResults } from "./token-analysis";
import type { EvmChain } from "./evm";

export interface EvmWin { mint: string; roiPct: number | null; pnlNative: number | null; pnlUsd: number | null }

export interface EvmWinnerSummary {
  /** Winning tokens, the biggest percentage first. */
  wins: EvmWin[];
  /** Net realized result over every closed token, in the chain's coin / in stablecoins. Never added together. */
  netNative: number | null;
  netUsd: number | null;
}

/** An EVM wallet's winning tokens from its stored trades (calculated, partial history, no fees). null = no win. */
export function evmWinnerSummary(chain: EvmChain, trades: readonly Trade[]): EvmWinnerSummary | null {
  const results = tokenResults(trades).filter((r) => !isMoneyAsset(chain, r.mint));
  const wins = results.filter((r) => r.verdict === "winner")
    .map((r) => ({ mint: r.mint, roiPct: r.roiPct, pnlNative: r.pnlNative ?? null, pnlUsd: r.pnlUsd }))
    .sort((a, b) => (b.roiPct ?? 0) - (a.roiPct ?? 0));
  if (!wins.length) return null;
  const sum = (values: (number | null | undefined)[]) => {
    const known = values.filter((v): v is number => typeof v === "number");
    return known.length ? known.reduce((n, v) => n + v, 0) : null;
  };
  return { wins, netNative: sum(results.map((r) => r.pnlNative)), netUsd: sum(results.map((r) => r.pnlUsd)) };
}
