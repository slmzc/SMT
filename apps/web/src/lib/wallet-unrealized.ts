import "server-only";
import { SOL_MINT, WRAPPED_NATIVE, computePortfolio, computeUnrealizedPnl, isEvmChain, type UnrealizedPnlSummary } from "@smia/shared";
import { getEvmMarket, MIN_LIQUIDITY_USD } from "./evm-market";
import { getRuntimeConfig } from "./runtime-settings";
import { getRepository, getTokenResearchRepository } from "./repository";

/** Computes unrealized PnL for a wallet using the latest available token market snapshots. */
export async function computeWalletUnrealizedPnl(walletId: string): Promise<UnrealizedPnlSummary> {
  const repo = await getRepository();
  const research = await getTokenResearchRepository();
  const trades = await repo.listTrades(walletId, 5000);
  const { positions } = computePortfolio(trades);
  const openMints = [...new Set(positions.filter((p) => p.status === "open" && p.netQuantity > 0).map((p) => p.tokenMint))].slice(0, 20);
  const tokenUsd: Record<string, number> = {};
  const wallet = await repo.getWallet(walletId);
  if (wallet && isEvmChain(wallet.chain)) {
    // Invented demo wallets are never priced from live markets.
    // Nothing to price, demo mode or an invented wallet: no live read.
    if (!openMints.length || wallet.isSynthetic || (await getRuntimeConfig()).mode !== "live") return computeUnrealizedPnl(positions, { tokenUsd });
    const wrapped = WRAPPED_NATIVE[wallet.chain];
    const market = await getEvmMarket(wallet.chain, [wrapped, ...openMints]);
    for (const mint of openMints) {
      const m = market.get(mint);
      // A pool with almost no money in it gives a price nobody could sell at.
      if (m?.priceUsd != null && (m.liquidityUsd ?? 0) >= MIN_LIQUIDITY_USD) tokenUsd[mint] = m.priceUsd;
    }
    return computeUnrealizedPnl(positions, { tokenUsd, nativeUsd: market.get(wrapped)?.priceUsd ?? undefined });
  }
  for (const mint of openMints) {
    const snapshots = await research.listMarketSnapshots(mint, 1);
    const price = snapshots[0]?.priceUsd;
    if (typeof price === "number") tokenUsd[mint] = price;
  }
  const solSnapshots = await research.listMarketSnapshots(SOL_MINT, 1);
  const solUsd = typeof solSnapshots[0]?.priceUsd === "number" ? solSnapshots[0]!.priceUsd! : undefined;
  return computeUnrealizedPnl(positions, { tokenUsd, solUsd });
}
