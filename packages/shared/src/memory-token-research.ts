import type { MarketLiquiditySnapshot, TokenMetadata } from "./providers";
import type { StoredMarketSnapshot, StoredMetadataSnapshot, TokenResearchRepository } from "./token-research";

/** Web-standard UUID (no node: import, so the shared index stays bundle-safe for client components). */
const randomUUID = (): string => globalThis.crypto.randomUUID();

/** In-memory research snapshot store for demo mode and tests. */
export class MemoryTokenResearchRepository implements TokenResearchRepository {
  private metadata = new Map<string, StoredMetadataSnapshot>();
  private market = new Map<string, StoredMarketSnapshot>();

  async recordMetadataSnapshot(tokenId: string, snapshot: TokenMetadata): Promise<StoredMetadataSnapshot> {
    const row: StoredMetadataSnapshot = {
      id: randomUUID(),
      tokenId,
      source: snapshot.source,
      name: snapshot.name ?? null,
      symbol: snapshot.symbol ?? null,
      decimals: snapshot.decimals ?? null,
      logoUrl: snapshot.logoUrl ?? null,
      description: snapshot.description ?? null,
      tags: snapshot.tags ?? [],
      metadata: snapshot.tags ? { tags: snapshot.tags } : {},
      fetchedAt: snapshot.fetchedAt,
    };
    this.metadata.set(row.id, row);
    return row;
  }

  async recordMarketSnapshot(tokenId: string, snapshot: MarketLiquiditySnapshot): Promise<StoredMarketSnapshot> {
    const row: StoredMarketSnapshot = {
      id: randomUUID(),
      tokenId,
      source: snapshot.source,
      priceUsd: snapshot.priceUsd ?? null,
      liquidityUsd: snapshot.liquidityUsd ?? null,
      volume24hUsd: snapshot.volume24hUsd ?? null,
      marketCapUsd: snapshot.marketCapUsd ?? null,
      fdvUsd: snapshot.fdvUsd ?? null,
      pairAddress: snapshot.pairAddress ?? null,
      dex: snapshot.dex ?? null,
      metadata: {
        ...(snapshot.pairCreatedAt ? { pairCreatedAt: snapshot.pairCreatedAt } : {}),
        ...(typeof snapshot.buys24h === "number" ? { buys24h: snapshot.buys24h } : {}),
        ...(typeof snapshot.sells24h === "number" ? { sells24h: snapshot.sells24h } : {}),
      },
      fetchedAt: snapshot.fetchedAt,
    };
    this.market.set(row.id, row);
    return row;
  }

  async listMetadataSnapshots(tokenId: string, limit = 20): Promise<StoredMetadataSnapshot[]> {
    return [...this.metadata.values()].filter((r) => r.tokenId === tokenId).sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt)).slice(0, limit);
  }

  async listMarketSnapshots(tokenId: string, limit = 20): Promise<StoredMarketSnapshot[]> {
    return [...this.market.values()].filter((r) => r.tokenId === tokenId).sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt)).slice(0, limit);
  }
}
