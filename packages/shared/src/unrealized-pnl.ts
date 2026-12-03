import type { Position } from "./analytics";

export interface UnrealizedPnlPrices {
  /** Current USD price per token mint. */
  tokenUsd?: Record<string, number>;
  /** Current SOL price in USD; required to price SOL-denominated cost basis. */
  solUsd?: number;
  /** Current USD price of an EVM wallet's own coin; required to price cost paid in ETH / BNB. */
  nativeUsd?: number;
}

export interface UnrealizedPosition {
  tokenMint: string;
  netQuantity: number;
  costBasisUsd: number | null;
  currentPriceUsd: number | null;
  unrealizedPnlUsd: number | null;
  roiPct: number | null;
  pricing: "priced" | "missing_token_price" | "missing_sol_price" | "unsupported_cost_currency";
}

export interface UnrealizedPnlSummary {
  positions: UnrealizedPosition[];
  totalCostBasisUsd: number | null;
  totalUnrealizedPnlUsd: number | null;
  pricedPositions: number;
  unpricedPositions: number;
}

/**
 * M6 completion: unrealized PnL for open positions.
 * USD cost basis is used directly; SOL cost basis is converted with the supplied SOL/USD price.
 * Missing prices never become zero: they remain explicitly unpriced.
 */
export function computeUnrealizedPnl(positions: readonly Position[], prices: UnrealizedPnlPrices): UnrealizedPnlSummary {
  const out: UnrealizedPosition[] = [];
  let totalCost: number | null = 0;
  let totalPnl: number | null = 0;
  let priced = 0;
  let unpriced = 0;
  for (const p of positions) {
    if (p.status !== "open" || p.netQuantity <= 0) continue;
    const tokenPrice = prices.tokenUsd?.[p.tokenMint];
    const solPrice = prices.solUsd;
    // Cost paid in ETH / BNB is not converted here; counting it as zero would show a false profit.
    if (p.openCostBasis.NATIVE > 0 && !prices.nativeUsd) {
      out.push({ tokenMint: p.tokenMint, netQuantity: p.netQuantity, costBasisUsd: null, currentPriceUsd: tokenPrice ?? null, unrealizedPnlUsd: null, roiPct: null, pricing: "unsupported_cost_currency" });
      unpriced += 1;
      continue;
    }
    const usdCost = p.openCostBasis.USD;
    const solCost = p.openCostBasis.SOL;
    if (tokenPrice === undefined || tokenPrice === null) {
      out.push({ tokenMint: p.tokenMint, netQuantity: p.netQuantity, costBasisUsd: null, currentPriceUsd: null, unrealizedPnlUsd: null, roiPct: null, pricing: "missing_token_price" });
      unpriced += 1;
      totalCost = totalCost === null ? null : totalCost;
      totalPnl = totalPnl === null ? null : totalPnl;
      continue;
    }
    if (solCost > 0 && (solPrice === undefined || solPrice === null)) {
      out.push({ tokenMint: p.tokenMint, netQuantity: p.netQuantity, costBasisUsd: null, currentPriceUsd: tokenPrice, unrealizedPnlUsd: null, roiPct: null, pricing: "missing_sol_price" });
      unpriced += 1;
      totalCost = totalCost === null ? null : totalCost;
      totalPnl = totalPnl === null ? null : totalPnl;
      continue;
    }
    const costBasisUsd = usdCost + solCost * (solPrice ?? 0) + p.openCostBasis.NATIVE * (prices.nativeUsd ?? 0);
    const marketValueUsd = p.netQuantity * tokenPrice;
    const pnl = marketValueUsd - costBasisUsd;
    const roi = costBasisUsd > 0 ? (pnl / costBasisUsd) * 100 : null;
    out.push({ tokenMint: p.tokenMint, netQuantity: p.netQuantity, costBasisUsd, currentPriceUsd: tokenPrice, unrealizedPnlUsd: pnl, roiPct: roi, pricing: "priced" });
    priced += 1;
    totalCost = (totalCost ?? 0) + costBasisUsd;
    totalPnl = (totalPnl ?? 0) + pnl;
  }
  // Totals cover priced positions only; with none priced the total is unknown (null), never 0.
  return { positions: out, totalCostBasisUsd: priced > 0 ? totalCost : null, totalUnrealizedPnlUsd: priced > 0 ? totalPnl : null, pricedPositions: priced, unpricedPositions: unpriced };
}
