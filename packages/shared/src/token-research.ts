import type { ResolvedTokenIdentity, TokenRecord } from "./token-intake";
import type { MarketLiquiditySnapshot, TokenMetadata } from "./providers";

export interface StoredMetadataSnapshot {
  id: string;
  tokenId: string;
  source: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  logoUrl: string | null;
  description: string | null;
  tags: unknown[];
  metadata: Record<string, unknown>;
  fetchedAt: string;
}

export interface StoredMarketSnapshot {
  id: string;
  tokenId: string;
  source: string;
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  pairAddress: string | null;
  dex: string | null;
  metadata: Record<string, unknown>;
  fetchedAt: string;
}

export interface TokenResearchRepository {
  recordMetadataSnapshot(tokenId: string, snapshot: TokenMetadata): Promise<StoredMetadataSnapshot>;
  recordMarketSnapshot(tokenId: string, snapshot: MarketLiquiditySnapshot): Promise<StoredMarketSnapshot>;
  listMetadataSnapshots(tokenId: string, limit?: number): Promise<StoredMetadataSnapshot[]>;
  listMarketSnapshots(tokenId: string, limit?: number): Promise<StoredMarketSnapshot[]>;
}

export interface TokenResearchDeps {
  tokens: { getToken(id: string): Promise<TokenRecord | null>; applyResolvedIdentity?(id: string, identity: ResolvedTokenIdentity): Promise<TokenRecord | null> };
  research: TokenResearchRepository;
  metadataProvider: { id: string; fetchTokenMetadata(chain: string, address: string): Promise<TokenMetadata | null> } | null;
  marketProvider: { id: string; fetchMarketLiquidity(chain: string, address: string): Promise<MarketLiquiditySnapshot | null> } | null;
}

export interface TokenResearchResult {
  tokenId: string;
  metadataRecorded: boolean;
  marketRecorded: boolean;
  /** true when name/symbol/decimals/logo from the provider were copied onto the token record. */
  identityApplied: boolean;
  errors: string[];
}

/** Refreshes research snapshots for one token. Provider failures are recorded, never silently hidden. */
export async function refreshTokenResearch(deps: TokenResearchDeps, tokenId: string): Promise<TokenResearchResult> {
  const token = await deps.tokens.getToken(tokenId);
  if (!token) throw new Error("Token not found");
  const before = { name: token.name, symbol: token.symbol, decimals: token.decimals };
  const errors: string[] = [];
  let metadataRecorded = false;
  let marketRecorded = false;
  let identityApplied = false;
  if (!deps.metadataProvider && !deps.marketProvider) errors.push("no-provider:No metadata or market provider is configured (live mode with a market provider is required)");
  if (deps.metadataProvider) {
    try {
      const meta = await deps.metadataProvider.fetchTokenMetadata(token.chain, token.address);
      if (meta) {
        await deps.research.recordMetadataSnapshot(tokenId, meta);
        metadataRecorded = true;
        if (deps.tokens.applyResolvedIdentity) {
          const updated = await deps.tokens.applyResolvedIdentity(tokenId, { name: meta.name, symbol: meta.symbol, decimals: meta.decimals, logoUrl: meta.logoUrl, description: meta.description });
          identityApplied = Boolean(updated && (updated.name !== before.name || updated.symbol !== before.symbol || updated.decimals !== before.decimals));
        }
      } else {
        errors.push(`metadata:${deps.metadataProvider.id}:token not found on provider`);
      }
    } catch (e) {
      errors.push(`metadata:${deps.metadataProvider.id}:${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (deps.marketProvider) {
    try {
      const market = await deps.marketProvider.fetchMarketLiquidity(token.chain, token.address);
      if (market) {
        await deps.research.recordMarketSnapshot(tokenId, market);
        marketRecorded = true;
      }
    } catch (e) {
      errors.push(`market:${deps.marketProvider.id}:${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { tokenId, metadataRecorded, marketRecorded, identityApplied, errors };
}
