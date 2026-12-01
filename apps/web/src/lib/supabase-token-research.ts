import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { MarketLiquiditySnapshot, TokenMetadata } from "@smia/shared";
import type { StoredMarketSnapshot, StoredMetadataSnapshot, TokenResearchRepository } from "@smia/shared";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fail(error: { message: string } | null, what: string): asserts error is null {
  if (error) throw new Error(`${what}: ${error.message}`);
}

function toMeta(r: Row): StoredMetadataSnapshot {
  return { id: r.id, tokenId: r.token_id, source: r.source, name: r.name ?? null, symbol: r.symbol ?? null, decimals: r.decimals ?? null, logoUrl: r.logo_url ?? null, description: r.description ?? null, tags: r.tags ?? [], metadata: r.metadata ?? {}, fetchedAt: r.fetched_at };
}

function toMarket(r: Row): StoredMarketSnapshot {
  return { id: r.id, tokenId: r.token_id, source: r.source, priceUsd: r.price_usd === null ? null : Number(r.price_usd), liquidityUsd: r.liquidity_usd === null ? null : Number(r.liquidity_usd), volume24hUsd: r.volume_24h_usd === null ? null : Number(r.volume_24h_usd), marketCapUsd: r.market_cap_usd === null ? null : Number(r.market_cap_usd), fdvUsd: r.fdv_usd === null ? null : Number(r.fdv_usd), pairAddress: r.pair_address ?? null, dex: r.dex ?? null, metadata: r.metadata ?? {}, fetchedAt: r.fetched_at };
}

/** Supabase research snapshot store. Server-side service-role access only. */
export class SupabaseTokenResearchRepository implements TokenResearchRepository {
  private db: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async recordMetadataSnapshot(tokenId: string, snapshot: TokenMetadata): Promise<StoredMetadataSnapshot> {
    const { data, error } = await this.db.from("token_metadata_snapshots").insert({
      token_id: tokenId, source: snapshot.source, name: snapshot.name ?? null, symbol: snapshot.symbol ?? null, decimals: snapshot.decimals ?? null, logo_url: snapshot.logoUrl ?? null, description: snapshot.description ?? null, tags: snapshot.tags ?? [], metadata: { ...snapshot.tags ? { tags: snapshot.tags } : {}, ...snapshot },
      fetched_at: snapshot.fetchedAt,
    }).select("*").single();
    fail(error, "record metadata snapshot");
    return toMeta(data as Row);
  }
  async recordMarketSnapshot(tokenId: string, snapshot: MarketLiquiditySnapshot): Promise<StoredMarketSnapshot> {
    const { data, error } = await this.db.from("token_market_snapshots").insert({
      token_id: tokenId, source: snapshot.source, price_usd: snapshot.priceUsd ?? null, liquidity_usd: snapshot.liquidityUsd ?? null, volume_24h_usd: snapshot.volume24hUsd ?? null, market_cap_usd: snapshot.marketCapUsd ?? null, fdv_usd: snapshot.fdvUsd ?? null, pair_address: snapshot.pairAddress ?? null, dex: snapshot.dex ?? null, metadata: snapshot, fetched_at: snapshot.fetchedAt,
    }).select("*").single();
    fail(error, "record market snapshot");
    return toMarket(data as Row);
  }
  async listMetadataSnapshots(tokenId: string, limit = 20): Promise<StoredMetadataSnapshot[]> {
    const { data, error } = await this.db.from("token_metadata_snapshots").select("*").eq("token_id", tokenId).order("fetched_at", { ascending: false }).limit(limit);
    fail(error, "list metadata snapshots");
    return ((data ?? []) as Row[]).map(toMeta);
  }
  async listMarketSnapshots(tokenId: string, limit = 20): Promise<StoredMarketSnapshot[]> {
    const { data, error } = await this.db.from("token_market_snapshots").select("*").eq("token_id", tokenId).order("fetched_at", { ascending: false }).limit(limit);
    fail(error, "list market snapshots");
    return ((data ?? []) as Row[]).map(toMarket);
  }
}
