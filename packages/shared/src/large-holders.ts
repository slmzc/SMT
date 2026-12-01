/**
 * M4.5 — Large-holders discovery source.
 *
 * Fetches the top N holders of a target token mint and produces RawCandidates.
 *
 * UNVERIFIED PROVIDER ASSUMPTION (documented in docs/providers.md):
 *   Helius DAS `getTokenAccounts` ordered by balance descending is assumed.
 *   Until `scripts/probe-helius.mjs` is run against the live API this cannot be verified.
 *
 * Design rules:
 *   - Exchange/pool/burn/vault addresses (known entities) are NEVER offered as candidates.
 *   - Wallets appearing as top holder on ≥ HOLDER_INFRA_MIN_TOKENS distinct mints are suppressed
 *     (infrastructure heuristic — not a "smart" trader, more likely a vault/aggregator).
 *   - reason MUST NOT contain the word "profitable" (D4: qualified ≠ score).
 *   - 0 API calls for recurrence; 1–2 calls per mint for holders.
 */

import { buildEntityIndex, type EntityIndex } from "./known-entities";
import type { RawHolderRow, LargeHolderProvider } from "./providers";
import type { DiscoveryRepository } from "./discovery-repository";
import { validateDiscoveryTargetMint } from "./discovery-repository";
import { emptyIngestStats, ingestCandidates, type IngestContext, type IngestStats } from "./discovery-ingest";
import { DISCOVERY_HARD_MAX, resolveSourceConfig, type SourceConfigInput } from "./source-config";
import type { RawCandidate, DiscoveryReasonCode } from "./discovery-types";
import type { WalletRepository } from "./repository";
import type { Chain } from "./types";

export const LARGE_HOLDER_SOURCE_DEF = {
  id: "large-holders",
  label: "Token large holders",
  description: "Top N holders of a target token (known entities and >=3-mint infra wallets excluded; balance size != skill).",
} as const;

export const HOLDER_INFRA_MIN_TOKENS = 3; // ≥3 distinct mints → suppressed as infra

export class LargeHolderScanRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LargeHolderScanRefusedError";
  }
}

export interface HolderScanOptions {
  chain?: Chain;
  mint: string;
  dailyCap: number;
  seenAt?: string;
  entities?: EntityIndex;
  config?: SourceConfigInput;
  /** Already-scanned mint count per wallet address (across this run), used for infra suppression. */
  walletMintCounts?: ReadonlyMap<string, number>;
}

export interface HolderScanReport {
  mint: string;
  raw: number;
  suppressed: number;
  suppressedKnownEntity: number;
  suppressedInfra: number;
  candidates: RawCandidate[];
  partial: boolean;
}

/** Normalize raw holder rows from the provider, filtering known entities and infra wallets. */
export function normalizeHolders(
  rows: readonly RawHolderRow[],
  mint: string,
  opts: {
    chain: Chain;
    entities: EntityIndex;
    walletMintCounts: ReadonlyMap<string, number>;
    holdersN: number;
    seenAt: string;
    /** Provider returned only a subset of the accounts: "top" cannot be guaranteed. */
    partial?: boolean;
  },
): { candidates: RawCandidate[]; suppressedKnownEntity: number; suppressedInfra: number } {
  let suppressedKnownEntity = 0;
  let suppressedInfra = 0;
  const candidates: RawCandidate[] = [];

  for (const row of rows) {
    const wallet = row.owner?.trim();
    if (!wallet || wallet.length < 32) continue;

    if (opts.entities.has(opts.chain, wallet)) {
      suppressedKnownEntity++;
      continue;
    }

    const mintsSeen = opts.walletMintCounts.get(wallet) ?? 0;
    if (mintsSeen >= HOLDER_INFRA_MIN_TOKENS) {
      suppressedInfra++;
      continue;
    }

    const decimals = Number(row.decimals);
    const rawAmt = BigInt(row.amount || "0");
    const uiAmount = decimals >= 0 && decimals <= 30 ? Number(rawAmt) / 10 ** decimals : NaN;
    const amtStr = Number.isFinite(uiAmount) ? uiAmount.toFixed(2) : row.amount;

    if (candidates.length >= opts.holdersN) break;

    candidates.push({
      chain: opts.chain,
      address: wallet,
      source: "large-holders",
      reasonCode: "large_holder" satisfies DiscoveryReasonCode,
      reason: `${opts.partial ? "Holder (partial list)" : "Large holder"} of ${mint}: balance observed ~${amtStr} tokens at ${opts.seenAt}.${opts.partial ? " The provider returned only a subset of accounts, so this wallet may not be among the very largest holders." : ""} Balance size is NOT an indicator of skill or profitability — preliminary screen only.`,
      dedupeKey: `lh:${mint}:${wallet}`,
      seenAt: opts.seenAt,
      evidence: [{ mint, time: opts.seenAt, amount: Number.isFinite(uiAmount) ? uiAmount : undefined, note: "token holder balance (snapshot)" }],
      hints: { mint, holderBalance: Number.isFinite(uiAmount) ? uiAmount : undefined },
    });
  }

  return { candidates, suppressedKnownEntity, suppressedInfra };
}

/**
 * Scan top holders of `mint` and produce candidates.
 * Enforces: chain support, ignore-list (SOL/USDC/USDT), daily API cap.
 * Uses WalletRepository for provider usage tracking (same as token-scan / tracer).
 */
export async function scanHolders(
  wallets: Pick<WalletRepository, "getProviderUsage" | "addProviderUsage">,
  provider: LargeHolderProvider,
  opts: HolderScanOptions,
): Promise<HolderScanReport> {
  const chain = opts.chain ?? "solana";
  if (chain !== "solana") throw new LargeHolderScanRefusedError(`Large-holder scan only supports solana (got: ${chain})`);

  validateDiscoveryTargetMint(chain, opts.mint); // throws TargetMintRefusedError for SOL/USDC/USDT

  const cfg = resolveSourceConfig("large-holders", opts.config);
  const holdersN = Math.min(cfg.holdersN, DISCOVERY_HARD_MAX.holdersN);
  const seenAt = opts.seenAt ?? new Date().toISOString();
  const entities = opts.entities ?? buildEntityIndex();
  const walletMintCounts = opts.walletMintCounts ?? new Map<string, number>();

  // Daily API cap check
  const used = await wallets.getProviderUsage(provider.id, seenAt.slice(0, 10));
  if (used >= opts.dailyCap) {
    throw new LargeHolderScanRefusedError(`Daily API cap reached (${used}/${opts.dailyCap})`);
  }

  const page = await provider.fetchTopHolders(opts.mint, { limit: holdersN });

  await wallets.addProviderUsage(provider.id, seenAt.slice(0, 10), 1);

  const { candidates, suppressedKnownEntity, suppressedInfra } = normalizeHolders(page.holders, opts.mint, {
    chain,
    entities,
    walletMintCounts,
    holdersN,
    seenAt,
    partial: !page.complete,
  });

  return {
    mint: opts.mint,
    raw: page.holders.length,
    suppressed: suppressedKnownEntity + suppressedInfra,
    suppressedKnownEntity,
    suppressedInfra,
    candidates,
    partial: !page.complete,
  };
}

export interface HolderIngestReport extends HolderScanReport {
  ingest: IngestStats;
}

/** address -> number of distinct mints it was previously ingested for via the large-holders source. */
export async function holderMintCounts(wallets: Pick<WalletRepository, "listDiscoveryEvents">, synthetic: boolean): Promise<Map<string, number>> {
  const events = await wallets.listDiscoveryEvents({ sources: ["large-holders"], limit: 5000 });
  const mints = new Map<string, Set<string>>();
  for (const e of events) {
    if (e.isSynthetic !== synthetic) continue;
    const ev = (e.event.metadata as { evidence?: Array<{ mint?: unknown }> }).evidence;
    if (!Array.isArray(ev)) continue;
    for (const x of ev) {
      if (typeof x?.mint !== "string" || !x.mint) continue;
      let set = mints.get(e.address);
      if (!set) mints.set(e.address, (set = new Set()));
      set.add(x.mint);
    }
  }
  return new Map([...mints].map(([a, s]) => [a, s.size]));
}

/**
 * Convenience wrapper for server actions / workers: ensures `large-holders` source is registered,
 * scans top holders of `mint`, and feeds them through `ingestCandidates`.
 */
export async function scanAndIngestHolders(
  wallets: WalletRepository,
  discovery: DiscoveryRepository,
  provider: LargeHolderProvider,
  opts: HolderScanOptions & { ingest: IngestContext },
): Promise<HolderIngestReport> {
  await discovery.ensureSources([{ id: LARGE_HOLDER_SOURCE_DEF.id, label: LARGE_HOLDER_SOURCE_DEF.label }]);
  // Infra heuristic needs history: count distinct mints each wallet was already offered as a holder of (stored events).
  const walletMintCounts = opts.walletMintCounts ?? (await holderMintCounts(wallets, opts.ingest.dataMode === "demo"));
  const scan = await scanHolders(wallets, provider, { ...opts, walletMintCounts });
  const ingest = scan.candidates.length
    ? await ingestCandidates(wallets, discovery, scan.candidates, opts.ingest)
    : emptyIngestStats();
  return { ...scan, ingest };
}
