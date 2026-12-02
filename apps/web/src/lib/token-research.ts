import "server-only";
import { isEvmChain, refreshTokenResearch, type TokenResearchResult } from "@smia/shared";
import { getConfig, getTokenRepository, getTokenResearchRepository } from "./repository";
import { getProviders } from "./provider-registry";
import { leaseHelius, type CallTrigger } from "./provider-budget";
import { getEvmSupply } from "./evm-read";
import { logger } from "./logger";
import { getEvmTokenNames } from "./token-names";
import { getTokenSupplies } from "./token-supply";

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
  await fillFromChain(tokenId).catch((e) => logger.warn("token constants unavailable", { error: e instanceof Error ? e.name : "error" }));
  if (skipped) result.errors.push("metadata:budget:daily provider budget used up");
  return result;
}

/** Fills what no research provider gave: decimals from the token contract / mint, and EVM names from the market listing. */
async function fillFromChain(tokenId: string): Promise<void> {
  if (getConfig().mode !== "live") return;
  const tokens = await getTokenRepository();
  const token = await tokens.getToken(tokenId);
  if (!token || (token.decimals !== null && token.symbol && token.name)) return;
  const evm = isEvmChain(token.chain) ? token.chain : null;
  const decimals = token.decimals !== null ? undefined
    : evm ? (await getEvmSupply(evm, token.address))?.decimals
    : (await getTokenSupplies([token.address], { fresh: true })).get(token.address)?.decimals;
  const found = evm ? (await getEvmTokenNames(evm, [token.address])).get(token.address) : undefined;
  if (decimals === undefined && !found) return;
  await tokens.applyResolvedIdentity(tokenId, { decimals, symbol: found?.symbol ?? undefined, name: found?.name ?? undefined });
}
