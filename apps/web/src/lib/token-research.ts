import "server-only";
import { refreshTokenResearch, type TokenResearchResult } from "@smia/shared";
import { getConfig, getTokenRepository, getTokenResearchRepository } from "./repository";
import { getProviders } from "./provider-registry";
import { leaseHelius, type CallTrigger } from "./provider-budget";

/** On-chain metadata with a Helius key makes two RPC requests (getAccountInfo, getAsset). */
const METADATA_CALLS = 2;

/**
 * Refresh metadata and market/liquidity snapshots for one token using the configured (guarded) providers.
 * Helius metadata requests are reserved from the daily budget first (cache hits are counted too, so usage is never understated).
 * When the budget is used up, only the keyless market source is read.
 */
export async function refreshTokenResearchById(tokenId: string, trigger: CallTrigger = "manual"): Promise<TokenResearchResult> {
  const cfg = getConfig();
  const providers = getProviders(cfg);
  let metadataProvider = providers.tokenMetadata;
  let skipped = false;
  if (metadataProvider && cfg.heliusKey && cfg.tokenMetadataProvider !== "none") {
    const lease = await leaseHelius(METADATA_CALLS, trigger);
    if (lease.granted < METADATA_CALLS) {
      await lease.release();
      metadataProvider = null;
      skipped = true;
    }
  }
  const result = await refreshTokenResearch({
    tokens: await getTokenRepository(),
    research: await getTokenResearchRepository(),
    metadataProvider,
    marketProvider: providers.market,
  }, tokenId);
  if (skipped) result.errors.push("metadata:budget:daily provider budget used up");
  return result;
}
