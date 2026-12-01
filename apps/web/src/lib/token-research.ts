import "server-only";
import { refreshTokenResearch, type TokenResearchResult } from "@smia/shared";
import { CompositeMetadataProvider, DexScreenerMarketProvider, DexScreenerMetadataProvider, SolanaOnChainMetadataProvider } from "./dexscreener-market";
import { getConfig, getTokenRepository, getTokenResearchRepository } from "./repository";

/** Refresh metadata and market/liquidity snapshots for one token using configured providers. */
export async function refreshTokenResearchById(tokenId: string): Promise<TokenResearchResult> {
  const cfg = getConfig();
  const market = cfg.mode === "live" && cfg.marketProvider !== "none" ? new DexScreenerMarketProvider() : null;
  const metadata = market
    ? new CompositeMetadataProvider([new SolanaOnChainMetadataProvider(cfg.tokenMetadataProvider === "none" ? undefined : cfg.heliusKey), new DexScreenerMetadataProvider(market)])
    : null;
  return refreshTokenResearch({
    tokens: await getTokenRepository(),
    research: await getTokenResearchRepository(),
    metadataProvider: metadata,
    marketProvider: market,
  }, tokenId);
}
