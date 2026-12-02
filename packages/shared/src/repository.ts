import type { Trade } from "./analytics";
import type { KnownEntity, RelationshipEdge, RelationshipQuery, TraceRunRecord, WalletLookup } from "./relationships";
import type {
  Chain,
  IngestInput,
  IngestResult,
  MetricsSnapshot,
  ScoreRecord,
  TagOrigin,
  WalletDetail,
  WalletNote,
  WalletPage,
  WalletQuery,
  WalletStats,
  WalletStatus,
  StoredDiscoveryEvent,
} from "./types";

/**
 * Storage abstraction for the permanent wallet database.
 * Implementations: MemoryWalletRepository (demo/tests) and the Supabase one in apps/web.
 * UI and API code depend only on this interface (provider/storage specifics never leak into UI).
 */
export interface WalletRepository {
  /** Idempotent. Same (chain,address) -> one canonical wallet; provenance merges. */
  ingestDiscovery(input: IngestInput): Promise<IngestResult>;
  /** Read-only (M4.10a, 0 provider calls): stored discovery events whose `source` is in `sources`, newest first, with the wallet address. */
  listDiscoveryEvents(opts: { sources: readonly string[]; limit?: number }): Promise<StoredDiscoveryEvent[]>;
  listWallets(query?: WalletQuery): Promise<WalletPage>;
  getWallet(id: string): Promise<WalletDetail | null>;
  findWallet(chain: Chain, address: string): Promise<WalletDetail | null>;
  /** Explicit user action. The only way an archived/excluded wallet becomes active again. */
  setStatus(id: string, status: WalletStatus, reason?: string, actor?: string): Promise<void>;
  /** Explicit user action: deletes the wallet and everything stored under it. false when it did not exist. */
  removeWallet(id: string, actor?: string): Promise<boolean>;
  setFlags(id: string, flags: { isWatchlisted?: boolean; isMonitored?: boolean }, actor?: string): Promise<void>;
  setLabel(id: string, label: string | null): Promise<void>;
  /** `origin` defaults to "user". Engines (M4.7 candidate:qualified, src:*) pass "auto". */
  addTag(id: string, tag: string, origin?: TagOrigin): Promise<void>;
  removeTag(id: string, tag: string): Promise<void>;
  addNote(id: string, body: string): Promise<WalletNote>;
  recordScore(id: string, score: Omit<ScoreRecord, "id">): Promise<ScoreRecord>;
  recordMetricsSnapshot(id: string, snap: Omit<MetricsSnapshot, "id">): Promise<MetricsSnapshot>;
  stats(): Promise<WalletStats>;
  /** Idempotent: a trade is unique per (wallet, signature, token, side). Returns how many were new. */
  upsertTrades(id: string, trades: readonly Trade[]): Promise<{ inserted: number }>;
  listTrades(id: string, limit?: number): Promise<Trade[]>;

  // ---- M3: relationships, known entities, trace audit, provider budget -------------------------------------------------
  /** Idempotent: edges are unique per (chain, from, to, type); evidence per (edge, signature, asset, direction, note). Edges without evidence are rejected. */
  upsertRelationships(edges: readonly RelationshipEdge[]): Promise<{ edgesSaved: number; evidenceAdded: number }>;
  listRelationships(query: RelationshipQuery): Promise<RelationshipEdge[]>;
  /** Built-in registry merged with user entries (user entries win). */
  listKnownEntities(chain: Chain): Promise<KnownEntity[]>;
  /** Audited. Built-in entries cannot be removed, only overridden. */
  upsertKnownEntity(entity: KnownEntity, actor?: string): Promise<void>;
  removeKnownEntity(chain: Chain, address: string, actor?: string): Promise<void>;
  recordTraceRun(run: Omit<TraceRunRecord, "id">): Promise<TraceRunRecord>;
  listTraceRuns(opts?: { walletId?: string; limit?: number }): Promise<TraceRunRecord[]>;
  /** API calls recorded for a provider on a UTC day (YYYY-MM-DD). */
  getProviderUsage(provider: string, day: string): Promise<number>;
  addProviderUsage(provider: string, day: string, calls: number): Promise<number>;
  /**
   * M4.8: ATOMIC check-and-add. Grants min(calls, cap - used) (never negative) and records it in one step, so parallel
   * callers cannot overshoot `cap`. `used` is the day's total after the grant.
   */
  reserveProviderUsage(provider: string, day: string, calls: number, cap: number): Promise<{ granted: number; used: number }>;
  /** M4.8: gives back an unused reservation (never below zero). Returns the new total. */
  releaseProviderUsage(provider: string, day: string, calls: number): Promise<number>;
  lookupWallets(chain: Chain, addresses: readonly string[]): Promise<Map<string, WalletLookup>>;
}

export class WalletNotFoundError extends Error {
  constructor(id: string) {
    super(`Wallet not found: ${id}`);
    this.name = "WalletNotFoundError";
  }
}

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;
