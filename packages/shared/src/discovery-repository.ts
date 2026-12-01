import { normalizeAddress } from "./address";
import { SOL_MINT, USDC_MINT, USDT_MINT } from "./analytics";
import type {
  CandidatePage,
  CandidateQuery,
  CandidateRecord,
  CandidateStatus,
  CandidateStatusChange,
  DiscoveryRejection,
  DiscoveryTarget,
  NewCandidateInput,
  PreWalletRejectionCode,
  TransitionOptions,
  UpsertDiscoveryTargetInput,
} from "./discovery-types";
import type { Chain } from "./types";
import type {
  DiscoveryAuditEntry,
  DiscoveryRunRecord,
  DiscoverySettings,
  FinishRunPatch,
  RunTrigger,
  SettingsPatch,
  SourcePatch,
} from "./discovery-runs";

/**
 * D9: discovery storage lives behind its own interface so WalletRepository does not grow further.
 * Implementations: MemoryDiscoveryRepository (demo/tests) and SupabaseDiscoveryRepository (apps/web).
 *
 * `transitionCandidate` is the ONLY method that changes a candidate's status. It validates the move
 * (canTransition + user-only rules), updates the row and writes the history row atomically.
 */
export interface DiscoveryRepository {
  /** Idempotent per wallet (D1): a second call returns the existing candidate with created=false and changes nothing. */
  createCandidate(input: NewCandidateInput): Promise<{ candidate: CandidateRecord; created: boolean }>;
  getCandidate(id: string): Promise<CandidateRecord | null>;
  getCandidateByWallet(walletId: string): Promise<CandidateRecord | null>;
  listCandidates(query?: CandidateQuery): Promise<CandidatePage>;
  countByStatus(): Promise<Record<CandidateStatus, number>>;
  transitionCandidate(id: string, to: CandidateStatus, opts: TransitionOptions): Promise<CandidateRecord>;
  /** Oldest first. Includes the creation row (from = null). */
  listStatusHistory(candidateId: string): Promise<CandidateStatusChange[]>;

  /** D3: rejection BEFORE a wallet record exists. */
  recordRejection(entry: {
    chain: Chain;
    rawAddress: string;
    source: string;
    reasonCode: PreWalletRejectionCode;
    reason?: string;
    runId?: string | null;
    seenAt?: string;
  }): Promise<DiscoveryRejection>;
  listRejections(opts?: { reasonCode?: PreWalletRejectionCode; limit?: number }): Promise<DiscoveryRejection[]>;

  /**
   * M4.3: register sources in `discovery_sources`. Idempotent and NON-destructive: an existing row keeps its
   * user-set `enabled` / `config` (and label). New rows start enabled with an empty config.
   */
  ensureSources(defs: readonly { id: string; label: string }[]): Promise<void>;
  listSources(): Promise<DiscoverySourceRow[]>;

  // ---- M4.4: discovery_targets CRUD (mint validation + quote-token ignore-list enforced) ----------------------------
  /** `actor` given -> the change is audited (`discovery.target.*`). */
  upsertTarget(input: UpsertDiscoveryTargetInput, actor?: string): Promise<DiscoveryTarget>;
  getTarget(id: string): Promise<DiscoveryTarget | null>;
  findTarget(chain: Chain, mint: string): Promise<DiscoveryTarget | null>;
  listTargets(opts?: { chain?: Chain; enabledOnly?: boolean }): Promise<DiscoveryTarget[]>;
  setTargetEnabled(id: string, enabled: boolean, actor?: string): Promise<DiscoveryTarget>;
  markTargetScanned(id: string, scannedAt?: string): Promise<DiscoveryTarget>;
  markTargetHoldersScanned(id: string, scannedAt?: string): Promise<DiscoveryTarget>;
  deleteTarget(id: string, actor?: string): Promise<void>;

  // ---- M4.6: queue mechanics (claim, lease expiry, priority, retry) ------------------------------------------------
  claimCandidates(opts?: { limit?: number; leaseSeconds?: number; now?: string }): Promise<CandidateRecord[]>;
  releaseExpiredLeases(now?: string): Promise<number>;
  updateCandidatePriority(
    id: string,
    priority: { priority: number; priorityVersion: string; priorityComponents: Record<string, number> },
  ): Promise<CandidateRecord>;
  scheduleCandidateRetry(
    id: string,
    opts: { nextAttemptAt: string | null; lastError?: string | null; actor: string; now?: string },
  ): Promise<CandidateRecord>;

  // ---- M4.7: investigation worker ---------------------------------------------------------------------------------
  /** Records which qualification rule-set decided this candidate (e.g. "qual-1"). Never changes status. */
  setQualificationVersion(id: string, version: string): Promise<CandidateRecord>;
  /**
   * investigating -> queued WITHOUT it being a failed attempt: used for budget exhaustion, auth/config errors and
   * wallet-cooldown. With `refundAttempt` the attempt taken by claimCandidates is given back.
   */
  deferCandidate(
    id: string,
    opts: { nextAttemptAt: string | null; reason: string; refundAttempt: boolean; actor: string; now?: string },
  ): Promise<CandidateRecord>;

  // ---- M4.8: runs, settings, audited configuration -------------------------------------------------------------------
  /**
   * Starts a run and takes the single run lock. Returns null when another run is `running` and not stale
   * (stale = older than `staleSeconds`, default 900; a stale lock is closed as failed first).
   */
  startRun(opts: { trigger: RunTrigger; actor: string; now?: string; staleSeconds?: number }): Promise<DiscoveryRunRecord | null>;
  finishRun(id: string, patch: FinishRunPatch): Promise<DiscoveryRunRecord>;
  /** Newest first. */
  listRuns(opts?: { limit?: number }): Promise<DiscoveryRunRecord[]>;
  getSettings(): Promise<DiscoverySettings>;
  /** Audited (`discovery.enabled`, `discovery.paused`, `discovery.resumed`). */
  updateSettings(patch: SettingsPatch, actor: string, now?: string): Promise<DiscoverySettings>;
  /** Validates (zod bounds + hard maxima) then saves; audited (`discovery.source.config`, `discovery.source.enabled`). */
  updateSource(id: string, patch: SourcePatch, actor: string): Promise<DiscoverySourceRow>;
  /** Newest first: configuration / enable / pause / limit changes. */
  listAudit(opts?: { limit?: number }): Promise<DiscoveryAuditEntry[]>;
}

export interface DiscoverySourceRow {
  id: string;
  label: string;
  enabled: boolean;
  config: Record<string, unknown>;
}

export class CandidateWalletNotFoundError extends Error {
  constructor(walletId: string) {
    super(`Wallet not found for candidate: ${walletId}`);
    this.name = "CandidateWalletNotFoundError";
  }
}

export class TargetNotFoundError extends Error {
  constructor(id: string) {
    super(`Discovery target not found: ${id}`);
    this.name = "TargetNotFoundError";
  }
}

export class TargetMintRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TargetMintRefusedError";
  }
}

/** Base quote assets are never valid discovery targets (every swap touches them). */
export const IGNORED_TARGET_MINTS: ReadonlySet<string> = new Set([SOL_MINT, USDC_MINT, USDT_MINT]);

/**
 * Validates and normalizes a discovery target mint (chain address format + SQL length 20..100 + ignore-list).
 * Throws InvalidAddressError or TargetMintRefusedError.
 */
export function validateDiscoveryTargetMint(chain: Chain, rawMint: string): string {
  const mint = normalizeAddress(chain, rawMint);
  if (mint.length < 20 || mint.length > 100) {
    throw new TargetMintRefusedError("Token mint length must be between 20 and 100 characters.");
  }
  if (chain === "solana" && IGNORED_TARGET_MINTS.has(mint)) {
    throw new TargetMintRefusedError("SOL, USDC, and USDT are base quote mints on the ignore-list and cannot be discovery targets.");
  }
  return mint;
}

export const CANDIDATE_DEFAULT_PAGE_SIZE = 25;
export const CANDIDATE_MAX_PAGE_SIZE = 100;
/** Truncation applied to raw (possibly junk) addresses before logging a rejection. Mirrors the SQL check (<= 200). */
export const MAX_RAW_ADDRESS_LENGTH = 200;
/** The same pre-wallet rejection (chain, address, source, code) is logged at most once per this window. */
export const REJECTION_DEDUPE_MS = 24 * 3_600_000;
