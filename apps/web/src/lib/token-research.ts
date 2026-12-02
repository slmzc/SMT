import "server-only";
import { refreshTokenResearch, type TokenResearchResult } from "@smia/shared";
import { getConfig, getTokenRepository, getTokenResearchRepository } from "./repository";
import { getProviders } from "./provider-registry";

/** Refresh metadata and market/liquidity snapshots for one token using the configured (guarded) providers. */
export async function refreshTokenResearchById(tokenId: string): Promise<TokenResearchResult> {
  const providers = getProviders(getConfig());
  return refreshTokenResearch({
    tokens: await getTokenRepository(),
    research: await getTokenResearchRepository(),
    metadataProvider: providers.tokenMetadata,
    marketProvider: providers.market,
  }, tokenId);
}
