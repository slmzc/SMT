import type { Chain } from "./types";

/** D2: candidate status is separate from wallet status (active/archived/excluded). */
export const CANDIDATE_STATUSES = ["new", "queued", "investigating", "qualified", "rejected", "archived"] as const;
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number];

/** Why a candidate was DISCOVERED (source side). Always stored with evidence; never a claim of skill. */
export const DISCOVERY_REASON_CODES = [
  "seed_list",
  "monitored_counterparty",
  "funder",
  "cluster_member",
  "early_buyer",
  "launch_participant",
  "top_trader",
  "large_holder",
  "recurrence",
] as const;
export type DiscoveryReasonCode = (typeof DISCOVERY_REASON_CODES)[number];

/**
 * Why a candidate (or a raw address) was REJECTED / ARCHIVED / moved. Stored in `reason_code`.
 * Note: `qualified` is only "preliminary screen passed" (D4) — it has no code here and is never a score.
 */
export const CANDIDATE_REASON_CODES = [
  // before a wallet exists (discovery_rejections, D3)
  "invalid_address",
  "known_entity",
  "hub_infrastructure",
  "synthetic_isolation",
  "missing_evidence",
  // after the wallet exists (candidate.status = rejected, D3)
  "no_trade_history",
  "insufficient_activity",
  "insufficient_observed_data",
  "wallet_excluded",
  "wallet_archived",
  "retry_exhausted", // D5
  "manual", // user decision; free-text reason is mandatory
  // neutral movement codes
  "requeued",
  "restored",
  "re_discovered",
  "lease_expired",
  "retry_scheduled",
] as const;
export type CandidateReasonCode = (typeof CANDIDATE_REASON_CODES)[number];

/** Codes allowed in `discovery_rejections` (the wallet record does not exist yet). */
export const PRE_WALLET_REJECTION_CODES = ["invalid_address", "known_entity", "hub_infrastructure", "synthetic_isolation", "missing_evidence"] as const satisfies readonly CandidateReasonCode[];
export type PreWalletRejectionCode = (typeof PRE_WALLET_REJECTION_CODES)[number];

/** A traceable fact behind a discovery reason. An inference is never stored as evidence. */
export interface CandidateEvidence {
  signature?: string;
  mint?: string;
  /** ISO time of the observed event. */
  time: string;
  amount?: number;
  note?: string;
}

/** Source-independent shape every adapter produces (consumed by ingestCandidates in M4.2). */
export interface RawCandidate {
  chain: Chain;
  address: string;
  /** Source id, e.g. "seed:my-list", "early-buyers". */
  source: string;
  reasonCode: DiscoveryReasonCode;
  reason: string;
  dedupeKey: string;
  seenAt: string;
  evidence: CandidateEvidence[];
  hints?: Record<string, unknown>;
}

export interface CandidateRecord {
  id: string;
  walletId: string;
  status: CandidateStatus;
  reasonCode: string | null;
  reason: string | null;
  /** Processing order only — NOT a score (D6). */
  priority: number;
  priorityVersion: string | null;
  priorityComponents: Record<string, number>;
  attempts: number;
  nextAttemptAt: string | null;
  leaseUntil: string | null;
  lastError: string | null;
  qualificationVersion: string | null;
  createdAt: string;
  updatedAt: string;
  statusChangedAt: string;
}

export interface CandidateStatusChange {
  id: number;
  candidateId: string;
  /** null = the creation row. */
  from: CandidateStatus | null;
  to: CandidateStatus;
  reasonCode: string | null;
  reason: string | null;
  actor: string;
  at: string;
}

export interface DiscoveryRejection {
  id: number;
  chain: Chain;
  rawAddress: string;
  source: string;
  reasonCode: PreWalletRejectionCode;
  reason: string;
  runId: string | null;
  seenAt: string;
}

export interface NewCandidateInput {
  walletId: string;
  reasonCode: DiscoveryReasonCode;
  reason: string;
  priority?: number;
  priorityVersion?: string | null;
  priorityComponents?: Record<string, number>;
  actor: string;
  at?: string;
}

export const CANDIDATE_SORT_KEYS = ["priority", "updated", "discovered"] as const;
export type CandidateSortKey = (typeof CANDIDATE_SORT_KEYS)[number];

export interface CandidateQuery {
  status?: CandidateStatus;
  /** Exact discovery source id, e.g. "early-buyers" or "seed:my-list" (matches a provenance event of the wallet). */
  source?: string;
  /** Token mint that appears as evidence in a provenance event of the wallet. */
  token?: string;
  /**
   * priority   = processing order (default; NOT a score).
   * updated    = most recently changed first.
   * discovered = newest candidate first, by the time the candidate row was first created (first discovery,
   *              not the latest re-discovery).
   */
  sort?: CandidateSortKey;
  page?: number; // 1-based
  pageSize?: number; // 1..100
}

export interface CandidatePage {
  items: CandidateRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export interface TransitionOptions {
  reasonCode?: string | null;
  reason?: string | null;
  /** "user" / "user:<name>" = an explicit human action. Anything else is treated as automation. */
  actor: string;
  /** Optimistic guard: fail with status_conflict if the candidate is no longer in this status. */
  expectedFrom?: CandidateStatus;
  at?: string;
}

/** M4.4: token target tracked for token-based discovery (table `discovery_targets` from 0005). */
export interface DiscoveryTarget {
  id: string;
  chain: Chain;
  mint: string;
  label: string | null;
  enabled: boolean;
  /** Token scan (early buyers / launch participants / top traders). Drives their cadence. */
  lastScannedAt: string | null;
  /** Holder scan only (kept apart so it never delays token scans). Drives holder rotation. */
  holdersScannedAt: string | null;
  createdAt: string;
}

export interface UpsertDiscoveryTargetInput {
  chain: Chain;
  mint: string;
  label?: string | null;
  enabled?: boolean;
}
