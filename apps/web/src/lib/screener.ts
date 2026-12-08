/**
 * Token Screener: aggregates token records + latest market data + early buyer counts
 * into a single view that can be filtered and sorted.
 */
import type { Chain, TokenRecord } from "@smia/shared";
import { getTokenRepository, getTokenResearchRepository, getEarlyBuyerRepository } from "./repository";

/** Aggregated row for the screener table. */
export interface ScreenerRow {
  token: TokenRecord;
  /** Latest market snapshot values (null = no data yet). */
  priceUsd: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  fdvUsd: number | null;
  /** Early buyer analysis stats. */
  earlyBuyerCount: number;
  /** Age in days since first seen. */
  ageDays: number;
}

export type ScreenerSortField =
  | "symbol" | "chain" | "priceUsd" | "marketCapUsd" | "fdvUsd" | "liquidityUsd"
  | "volume24hUsd" | "earlyBuyerCount" | "ageDays" | "intakeCount" | "lastSeenAt";

export type SortDir = "asc" | "desc";

export interface ScreenerFilters {
  q?: string;
  chain?: Chain;
  minMarketCap?: number;
  maxMarketCap?: number;
  minLiquidity?: number;
  minVolume?: number;
  minBuyerCount?: number;
  maxAgeDays?: number;
  sort?: ScreenerSortField;
  dir?: SortDir;
}

/** Load all active tokens with their latest market data for the screener. */
export async function loadScreenerData(filters: ScreenerFilters): Promise<ScreenerRow[]> {
  const tokenRepo = await getTokenRepository();
  const researchRepo = await getTokenResearchRepository();
  const earlyRepo = await getEarlyBuyerRepository();

  // Fetch all active tokens (up to 100)
  const page = await tokenRepo.listTokens({
    q: filters.q,
    chain: filters.chain,
    status: "active",
    pageSize: 100,
  });

  const now = Date.now();

  // Fetch market data and early buyer counts in parallel
  const rows: ScreenerRow[] = await Promise.all(
    page.items.map(async (token) => {
      const [marketSnapshots, buyerCounts] = await Promise.all([
        researchRepo.listMarketSnapshots(token.id, 1),
        earlyRepo.countForToken(token.id),
      ]);
      const m = marketSnapshots[0] ?? null;
      const firstSeen = new Date(token.firstSeenAt ?? token.createdAt).getTime();
      const ageDays = Math.max(0, Math.floor((now - firstSeen) / 86_400_000));

      return {
        token,
        priceUsd: m?.priceUsd ?? null,
        marketCapUsd: m?.marketCapUsd ?? null,
        liquidityUsd: m?.liquidityUsd ?? null,
        volume24hUsd: m?.volume24hUsd ?? null,
        fdvUsd: m?.fdvUsd ?? null,
        earlyBuyerCount: buyerCounts.ranked,
        ageDays,
      };
    }),
  );

  // Apply screener filters
  const filtered = rows.filter((r) => {
    if (filters.minMarketCap != null && (r.marketCapUsd ?? 0) < filters.minMarketCap) return false;
    if (filters.maxMarketCap != null && r.marketCapUsd != null && r.marketCapUsd > filters.maxMarketCap) return false;
    if (filters.minLiquidity != null && (r.liquidityUsd ?? 0) < filters.minLiquidity) return false;
    if (filters.minVolume != null && (r.volume24hUsd ?? 0) < filters.minVolume) return false;
    if (filters.minBuyerCount != null && r.earlyBuyerCount < filters.minBuyerCount) return false;
    if (filters.maxAgeDays != null && r.ageDays > filters.maxAgeDays) return false;
    return true;
  });

  // Sort
  const sortField = filters.sort ?? "marketCapUsd";
  const sortDir = filters.dir ?? "desc";
  const mul = sortDir === "asc" ? 1 : -1;

  filtered.sort((a, b) => {
    const va = getSortValue(a, sortField);
    const vb = getSortValue(b, sortField);
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    if (typeof va === "string" && typeof vb === "string") return va.localeCompare(vb) * mul;
    return ((va as number) - (vb as number)) * mul;
  });

  return filtered;
}

function getSortValue(row: ScreenerRow, field: ScreenerSortField): string | number | null {
  switch (field) {
    case "symbol": return row.token.symbol ?? row.token.address;
    case "chain": return row.token.chain;
    case "priceUsd": return row.priceUsd;
    case "marketCapUsd": return row.marketCapUsd;
    case "fdvUsd": return row.fdvUsd;
    case "liquidityUsd": return row.liquidityUsd;
    case "volume24hUsd": return row.volume24hUsd;
    case "earlyBuyerCount": return row.earlyBuyerCount;
    case "ageDays": return row.ageDays;
    case "intakeCount": return row.token.intakeCount;
    case "lastSeenAt": return new Date(row.token.lastSeenAt).getTime();
    default: return null;
  }
}
