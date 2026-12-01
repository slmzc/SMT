/**
 * M4.5 — Cross-token recurrence discovery source.
 *
 * Wallets that appear as early_buyer / launch_participant / top_trader across ≥2 DISTINCT token mints
 * are considered "recurring traders" and offered as candidates.
 *
 * Key design rules:
 *   - 0 API calls: operates purely on already-ingested evidence stored in memory or DB.
 *   - Distinct mints required: same wallet buying the same token twice = NOT recurrence.
 *   - "Profitable" MUST NOT appear in any reason string (D4).
 *   - Evidence includes the mints + at least one signature per mint.
 */

import type { RawCandidate, DiscoveryReasonCode } from "./discovery-types";
import type { Chain, StoredDiscoveryEvent } from "./types";

export const RECURRENCE_MIN_MINTS = 2;
export const RECURRENCE_SOURCE_KINDS = ["early-buyers", "launch-participants", "top-traders"] as const;
export type RecurrenceSourceKind = (typeof RECURRENCE_SOURCE_KINDS)[number];

export const RECURRENCE_SOURCE_DEF = {
  id: "recurrence",
  label: "Cross-token recurrence",
  description: "Wallets appearing as early buyer, launch participant, or top trader across >=2 distinct token mints (0 API calls).",
} as const;

export interface WalletMintOccurrence {
  mint: string;
  /** ISO timestamp of first observed activity on this mint for this wallet. */
  firstSeenAt: string;
  /** Representative transaction signature for evidence. */
  signature?: string | null;
  /** Which token-scan source produced this occurrence. */
  sourceKind: RecurrenceSourceKind;
}

export interface RecurrenceInput {
  /** wallet address → list of token-scan occurrences (from early-buyers / launch-participants / top-traders). */
  walletOccurrences: ReadonlyMap<string, readonly WalletMintOccurrence[]>;
}

export interface RecurrenceOptions {
  chain?: Chain;
  /** Minimum distinct mints a wallet must appear on. Default: 2. */
  minDistinctMints?: number;
  maxCandidates?: number;
  seenAt?: string;
}

/**
 * Pure function. Produces RawCandidates for wallets with recurrence across ≥ minDistinctMints.
 * Deterministic — sorts by distinct mint count desc, then wallet address asc.
 */
export function extractRecurrenceCandidates(input: RecurrenceInput, opts: RecurrenceOptions = {}): RawCandidate[] {
  const chain = opts.chain ?? "solana";
  const minMints = opts.minDistinctMints ?? RECURRENCE_MIN_MINTS;
  const seenAt = opts.seenAt ?? new Date().toISOString();
  const maxCandidates = opts.maxCandidates ?? 50;

  // Deduplicate occurrences by mint per wallet
  const eligible: Array<{ wallet: string; mints: WalletMintOccurrence[] }> = [];
  for (const [wallet, occurrences] of input.walletOccurrences) {
    const byMint = new Map<string, WalletMintOccurrence>();
    for (const occ of occurrences) {
      if (!byMint.has(occ.mint)) byMint.set(occ.mint, occ);
    }
    if (byMint.size >= minMints) {
      eligible.push({ wallet, mints: [...byMint.values()] });
    }
  }

  // Sort: most distinct mints first; ties broken alphabetically
  eligible.sort((a, b) => b.mints.length - a.mints.length || a.wallet.localeCompare(b.wallet));

  const results: RawCandidate[] = [];
  for (const { wallet, mints } of eligible.slice(0, maxCandidates)) {
    const mintSummary = mints.map((m) => m.mint).join(", ");
    const sourceKinds = [...new Set(mints.map((m) => m.sourceKind))].join("/");
    const reason =
      `Recurring on-chain trader: observed as ${sourceKinds} on ${mints.length} distinct token mints (${mintSummary}). ` +
      `Recurrence indicates repeated participation — not a measure of profitability or skill.`;

    const evidence = mints.map((m) => ({
      ...(m.signature ? { signature: m.signature } : {}),
      mint: m.mint,
      time: m.firstSeenAt,
      note: `${m.sourceKind} on ${m.mint}`,
    }));

    results.push({
      chain,
      address: wallet,
      source: "recurrence",
      reasonCode: "recurrence" satisfies DiscoveryReasonCode,
      reason,
      dedupeKey: `rec:${chain}:${wallet}`,
      seenAt,
      evidence,
      hints: {
        distinctMints: mints.length,
        mints: mints.map((m) => m.mint),
        sourceKinds,
      },
    });
  }

  return results;
}

/**
 * Build a RecurrenceInput from a list of RawCandidates that came from token-scan sources.
 * Call this after running scanToken() on each target, passing the combined candidates.
 */
export function buildRecurrenceInput(candidates: readonly RawCandidate[]): RecurrenceInput {
  const walletOccurrences = new Map<string, WalletMintOccurrence[]>();

  for (const c of candidates) {
    if (!RECURRENCE_SOURCE_KINDS.includes(c.source as RecurrenceSourceKind)) continue;
    const mint = c.hints?.["mint"];
    if (typeof mint !== "string" || !mint) continue;

    const sig = c.evidence[0]?.signature ?? null;
    const time = c.evidence[0]?.time ?? c.seenAt;
    const occ: WalletMintOccurrence = {
      mint,
      firstSeenAt: time,
      signature: sig,
      sourceKind: c.source as RecurrenceSourceKind,
    };

    let list = walletOccurrences.get(c.address);
    if (!list) {
      list = [];
      walletOccurrences.set(c.address, list);
    }
    list.push(occ);
  }

  return { walletOccurrences };
}

/**
 * M4.10a: build a RecurrenceInput from STORED discovery events (0 API calls). Only token-scan sources count; one occurrence per
 * evidence item that carries a mint. Events without evidence mints contribute nothing (never guessed). When `synthetic` is given,
 * wallets of the other data mode are ignored (synthetic data never mixes with live data).
 */
export function recurrenceInputFromEvents(events: readonly StoredDiscoveryEvent[], opts: { synthetic?: boolean } = {}): RecurrenceInput {
  const walletOccurrences = new Map<string, WalletMintOccurrence[]>();
  for (const e of events) {
    if (!RECURRENCE_SOURCE_KINDS.includes(e.event.source as RecurrenceSourceKind)) continue;
    if (opts.synthetic !== undefined && e.isSynthetic !== opts.synthetic) continue;
    const ev = (e.event.metadata as { evidence?: Array<{ mint?: unknown; signature?: unknown; time?: unknown }> }).evidence;
    if (!Array.isArray(ev)) continue;
    for (const x of ev) {
      if (!x || typeof x.mint !== "string" || !x.mint) continue;
      let list = walletOccurrences.get(e.address);
      if (!list) walletOccurrences.set(e.address, (list = []));
      list.push({
        mint: x.mint,
        firstSeenAt: typeof x.time === "string" && Number.isFinite(Date.parse(x.time)) ? x.time : e.event.seenAt,
        signature: typeof x.signature === "string" && x.signature ? x.signature : null,
        sourceKind: e.event.source as RecurrenceSourceKind,
      });
    }
  }
  return { walletOccurrences };
}
