import type { TransferNormalizeSummary } from "./helius-transfers";
import type { NormalizeSummary } from "./helius-normalize";

/** Provider abstraction: UI and services depend on this, never on a specific vendor. */
export interface RawHistoryPage {
  transactions: unknown[];
  pagesFetched: number;
  /** True only if the provider confirmed there is no older history left. */
  reachedEnd: boolean;
  /** True if a rate limit stopped the fetch early. */
  rateLimited: boolean;
  /**
   * SMR-M5: opaque cursor (the `before` signature) to continue with older history, so a partial fetch can be resumed.
   * null / absent = nothing to resume (end reached, or the provider page could not be continued).
   */
  nextCursor?: string | null;
}

export interface TradeHistoryProvider {
  readonly id: string;
  /** Chains this provider can read. Absent = Solana only. */
  readonly chains?: readonly string[];
  /** Turns the provider's raw rows into trades. Absent = Helius enhanced transactions. */
  normalize?(transactions: readonly unknown[], address: string): NormalizeSummary;
  fetchSwapHistory(address: string, opts: { maxPages: number }): Promise<RawHistoryPage>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

/** M3: transfer history for tracing. Same page/rate-limit semantics as trade history. */
export interface TransferHistoryProvider {
  readonly id: string;
  /** Chains served; Solana when absent. */
  readonly chains?: readonly string[];
  /** True when some incoming money can be invisible to this provider, so "first funding" can never be claimed. */
  readonly fundingMayBeHidden?: boolean;
  /** Provider's own reading of its transactions; the Helius reading when absent. */
  normalizeTransfers?(transactions: readonly unknown[], address: string): TransferNormalizeSummary;
  fetchTransferHistory(address: string, opts: { maxPages: number }): Promise<RawHistoryPage>;
}

/**
 * M4.4: token-mint swap history for token-based discovery (early buyers, launch participants, top traders).
 *
 * UNVERIFIED ASSUMPTION: the provider's address-transactions endpoint accepts a token mint address and returns
 * SWAP transactions newest-first. When `reachedEnd` is false, the earliest swaps are missing and callers MUST
 * label results "Earliest observed (launch not reached)" — never "early buyers".
 */
export interface TokenActivityProvider {
  readonly id: string;
  /** `before` (SMR-M5) resumes from a previous `nextCursor`: only history older than that signature is fetched. */
  fetchTokenSwapHistory(mint: string, opts: { maxPages: number; before?: string }): Promise<RawHistoryPage>;
}

/**
 * M4.5: top-holder list for a token mint.
 *
 * UNVERIFIED ASSUMPTION: the underlying RPC/DAS endpoint (`getTokenLargestAccounts` or DAS
 * `getTokenAccounts`) returns token accounts ordered by balance descending. Each row maps a token
 * account to its owner wallet. The shape `{ address, owner, amount, decimals }` is assumed from
 * the Helius DAS API — verify with `scripts/probe-helius.mjs` before production use.
 */
export interface LargeHolderProvider {
  readonly id: string;
  fetchTopHolders(mint: string, opts: { limit: number }): Promise<RawHolderPage>;
}

export interface RawHolderRow {
  /** Token account address */
  address: string;
  /** Owner wallet (the wallet we care about) */
  owner: string;
  /** Raw token amount as a string to avoid precision loss */
  amount: string;
  decimals: number;
}

export interface RawHolderPage {
  holders: RawHolderRow[];
  /** True when the provider confirmed this is the full list (not truncated). */
  complete: boolean;
  /** True when a rate-limit or quota error stopped the request. */
  rateLimited: boolean;
}

/** M1: token metadata abstraction. Providers return normalized, source-attributed data. */
export interface TokenMetadata {
  chain: string;
  address: string;
  name?: string;
  symbol?: string;
  decimals?: number;
  logoUrl?: string;
  description?: string;
  tags?: string[];
  source: string;
  fetchedAt: string;
}

export interface TokenMetadataProvider {
  readonly id: string;
  fetchTokenMetadata(chain: string, address: string): Promise<TokenMetadata | null>;
}

/** M1: market/liquidity snapshot abstraction. All monetary values are USD where available. */
export interface MarketLiquiditySnapshot {
  chain: string;
  address: string;
  priceUsd?: number;
  liquidityUsd?: number;
  volume24hUsd?: number;
  marketCapUsd?: number;
  fdvUsd?: number;
  pairAddress?: string;
  dex?: string;
  /** ISO time the best pair was created (proxy for token age; the token may be older than its best pair). */
  pairCreatedAt?: string;
  /** 24h buy / sell TRANSACTION counts of the best pair (not unique wallets). Used by the sellability proxy. */
  buys24h?: number;
  sells24h?: number;
  source: string;
  fetchedAt: string;
}

export interface MarketLiquidityProvider {
  readonly id: string;
  fetchMarketLiquidity(chain: string, address: string): Promise<MarketLiquiditySnapshot | null>;
}

/** M1: wallet native/token balance abstraction. */
export interface WalletTokenBalance {
  mint: string;
  amount: string;
  decimals?: number;
}

export interface WalletBalance {
  chain: string;
  address: string;
  nativeBalance?: string;
  tokenBalances?: WalletTokenBalance[];
  source: string;
  fetchedAt: string;
}

export interface WalletBalanceProvider {
  readonly id: string;
  fetchBalances(chain: string, address: string): Promise<WalletBalance | null>;
}

/** M1: wallet/entity label abstraction. Labels are evidence-backed hypotheses, not verified facts. */
export interface WalletLabel {
  chain: string;
  address: string;
  label?: string;
  category?: string;
  confidence?: number;
  source: string;
  fetchedAt: string;
}

export interface LabelProvider {
  readonly id: string;
  fetchLabel(chain: string, address: string): Promise<WalletLabel | null>;
}

/** M1: provider identifiers that may be selected in configuration. */
export const PROVIDER_IDS = ["auto", "helius", "dexscreener", "builtin", "none"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && (PROVIDER_IDS as readonly string[]).includes(value);
}
