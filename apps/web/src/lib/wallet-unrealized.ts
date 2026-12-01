import "server-only";
import { SOL_MINT, computePortfolio, computeUnrealizedPnl, type UnrealizedPnlSummary } from "@smia/shared";
import { getRepository, getTokenResearchRepository } from "./repository";

/** Computes unrealized PnL for a wallet using the latest available token market snapshots. */
export async function computeWalletUnrealizedPnl(walletId: string): Promise<UnrealizedPnlSummary> {
  const repo = await getRepository();
  const research = await getTokenResearchRepository();
  const trades = await repo.listTrades(walletId, 5000);
  const { positions } = computePortfolio(trades);
  const openMints = [...new Set(positions.filter((p) => p.status === "open" && p.netQuantity > 0).map((p) => p.tokenMint))].slice(0, 20);
  const tokenUsd: Record<string, number> = {};
  for (const mint of openMints) {
    const snapshots = await research.listMarketSnapshots(mint, 1);
    const price = snapshots[0]?.priceUsd;
    if (typeof price === "number") tokenUsd[mint] = price;
  }
  const solSnapshots = await research.listMarketSnapshots(SOL_MINT, 1);
  const solUsd = typeof solSnapshots[0]?.priceUsd === "number" ? solSnapshots[0]!.priceUsd! : undefined;
  return computeUnrealizedPnl(positions, { tokenUsd, solUsd });
}
