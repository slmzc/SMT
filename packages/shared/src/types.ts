import type { CandidateStatus } from "./discovery-types";
export const CHAINS = [
  "solana", "ethereum", "base", "bnb", "polygon", "arbitrum", "optimism",
  "avalanche", "linea", "scroll", "zksync", "gnosis", "mantle", "sonic",
  "celo", "cronos", "sei", "metis", "mode", "berachain", "ronin",
  "boba", "opbnb", "worldchain", "unichain", "apechain", "astar",
  "kaia", "zetachain", "xlayer", "soneium", "abstract", "bob", "frax",
  "flow", "hyperliquid", "lens", "monad", "megaeth", "ink", "zora",
  "robinhood",
] as const;
export type Chain = (typeof CHAINS)[number];
export const CHAIN_NAMES: Record<Chain, string> = {
  solana: "Solana", ethereum: "Ethereum", base: "Base", bnb: "BNB Smart Chain",
  polygon: "Polygon", arbitrum: "Arbitrum", optimism: "Optimism",
  avalanche: "Avalanche", linea: "Linea", scroll: "Scroll", zksync: "zkSync Era",
  gnosis: "Gnosis", mantle: "Mantle", sonic: "Sonic", celo: "Celo",
  cronos: "Cronos", sei: "Sei", metis: "Metis", mode: "Mode",
  berachain: "Berachain", ronin: "Ronin", boba: "Boba", opbnb: "opBNB",
  worldchain: "World Chain", unichain: "Unichain", apechain: "ApeChain",
  astar: "Astar", kaia: "Kaia", zetachain: "ZetaChain", xlayer: "X Layer",
  soneium: "Soneium", abstract: "Abstract", bob: "BOB", frax: "Fraxtal",
  flow: "Flow", hyperliquid: "Hyperliquid", lens: "Lens", monad: "Monad",
  megaeth: "MegaETH", ink: "Ink", zora: "Zora", robinhood: "Robinhood Chain",
};
/** DexScreener's name for a chain. */
export const dexSlug = (chain: string) => (chain === "bnb" ? "bsc" : chain);

export const WALLET_STATUSES = ["active", "archived", "excluded"] as const;
export type WalletStatus = (typeof WALLET_STATUSES)[number];

export type TagOrigin = "auto" | "user";

/** Why/where a wallet was discovered. A wallet can have many (provenance merges). */
export interface DiscoveryEvent {
  id: string;
  source: string; // e.g. "manual", "helius:early-buyers", "seed-list"
  reason: string; // human readable discovery reason
  dedupeKey: string; // same (wallet, source, dedupeKey) is recorded once
  seenAt: string; // ISO
  metadata: Record<string, unknown>;
}

export interface WalletTag {
  tag: string;
  origin: TagOrigin;
}

export interface WalletNote {
  id: string;
  body: string;
  createdAt: string;
}

/**
 * Stored score result. The scoring engine itself arrives in M5; M1 only has to
 * persist history. Score, confidence and risk are ALWAYS separate values.
 */
export interface ScoreRecord {
  id: string;
  scoreVersion: string;
  score: number; // 0-100
  confidence: number; // 0-1 (data coverage / evidence completeness)
  risk: number; // 0-100
  components: Record<string, number>;
  explanation: string;
  calculatedAt: string;
}

export interface MetricsSnapshot {
  id: string;
  capturedAt: string;
  source: string;
  /** Free-form metric values; each should be labelled observed/calculated/estimated by the producer. */
  metrics: Record<string, unknown>;
  /** Data coverage notes (what is missing). Never hide incomplete data. */
  coverage: Record<string, unknown>;
}

export interface WalletRecord {
  id: string;
  chain: Chain;
  /** Canonical, normalized address (chain context is part of identity). */
  address: string;
  displayLabel: string | null;
  status: WalletStatus;
  statusReason: string | null;
  isWatchlisted: boolean;
  isMonitored: boolean;
  /** True only for demo fixtures. Synthetic data must never be shown as live. */
  isSynthetic: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  createdAt: string;
  updatedAt: string;
  tags: WalletTag[];
  discoveryCount: number;
  latestScore: ScoreRecord | null;
  /** M4: status of this wallet's discovery candidate, if it has one. Separate from `status` (D2). */
  candidateStatus?: CandidateStatus | null;
}

export interface WalletDetail extends WalletRecord {
  provenance: DiscoveryEvent[];
  scoreHistory: ScoreRecord[];
  metricsSnapshots: MetricsSnapshot[];
  notes: WalletNote[];
}

export const WALLET_SORT_KEYS = [
  "last_seen",
  "first_seen",
  "score",
  "confidence",
  "risk",
  "address",
  "discoveries",
] as const;
export type WalletSortKey = (typeof WALLET_SORT_KEYS)[number];

export interface WalletQuery {
  q?: string;
  chain?: Chain;
  /** "all" returns every status. Default: active only. */
  status?: WalletStatus | "all";
  tag?: string;
  watchlisted?: boolean;
  monitored?: boolean;
  minScore?: number;
  /**
   * M4.9f: candidate status of the wallet ("none" = wallets without a candidate). Not set = no candidate filter.
   */
  candidateStatus?: CandidateStatus | "none";
  /**
   * M4.9f / D8: hide wallets whose candidate is `rejected`. Applied only by the Wallet Database view when no
   * `candidateStatus` is chosen; wallets without a candidate are never hidden. Ignored when `candidateStatus` is set.
   * Off by default so watchlists, internal sources and every other caller are unaffected.
   */
  hideRejectedCandidates?: boolean;
  sort?: WalletSortKey;
  dir?: "asc" | "desc";
  page?: number; // 1-based
  pageSize?: number; // 1..100
}

export interface WalletPage {
  items: WalletRecord[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface IngestInput {
  chain: Chain;
  address: string;
  source: string;
  reason: string;
  /** Provider-side reference (e.g. tx signature/token mint). Makes repeated polling idempotent. */
  dedupeKey?: string;
  seenAt?: string;
  metadata?: Record<string, unknown>;
  isSynthetic?: boolean;
}

/** A stored discovery (provenance) event with its wallet - read-only, used by the recurrence source (M4.10a). */
export interface StoredDiscoveryEvent {
  walletId: string;
  chain: Chain;
  address: string;
  isSynthetic: boolean;
  event: DiscoveryEvent;
}

export interface IngestResult {
  walletId: string;
  walletCreated: boolean;
  eventAdded: boolean;
  /** Present when the wallet is archived/excluded: ingestion records provenance but never reactivates. */
  status: WalletStatus;
}

export interface WalletStats {
  total: number;
  active: number;
  archived: number;
  excluded: number;
  watchlisted: number;
  monitored: number;
  byChain: Record<Chain, number>;
  scored: number;
  /** Score tier counts: elite (90+), strong (70–89), medium (50–69), weak (30–49), low (<30) */
  scoreTiers: { elite: number; strong: number; medium: number; weak: number; low: number };
  lastDiscoveryAt: string | null;
}

export type { Trade } from "./analytics";
