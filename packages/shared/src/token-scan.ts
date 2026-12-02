import { quoteKindOf, type QuoteKind } from "./analytics";
import { swapFromBalances } from "./swap-balance";
import { emptyIngestStats, ingestCandidates, type IngestContext, type IngestStats } from "./discovery-ingest";
import { validateDiscoveryTargetMint, type DiscoveryRepository } from "./discovery-repository";
import type { CandidateEvidence, DiscoveryReasonCode, RawCandidate } from "./discovery-types";
import { buildEntityIndex, type EntityIndex } from "./known-entities";
import { ProviderError, type TokenActivityProvider } from "./providers";
import type { WalletRepository } from "./repository";
import {
  DISCOVERY_HARD_MAX,
  resolveSourceConfig,
  type DiscoverySourceKind,
  type SourceConfigInput,
} from "./source-config";
import { utcDay } from "./trace-service";
import type { Chain } from "./types";

/**
 * M4.4 token-scan discovery: ONE `fetchTokenSwapHistory(mint)` call feeds three sources:
 *   1. `early-buyers`        (first K distinct buyers)
 *   2. `launch-participants` (any swap within W minutes of first observed activity)
 *   3. `top-traders`         (top N wallets by volume; SOL and USD volumes are NEVER mixed)
 *
 * UNVERIFIED PROVIDER ASSUMPTION: Helius `/v0/addresses/{mint}/transactions?type=SWAP` is assumed to
 * return swaps newest-first. If `reachedEnd` is false (page cap hit or rate-limited), launch was NOT
 * reached and buyers MUST be labelled "Earliest observed (launch not reached)" — never "early buyers".
 */

export const TOKEN_SCAN_HIGH_FREQ_SHARE = 0.3;
/** Minimum number of distinct transactions a wallet must appear in before high-frequency filtering applies.
 *  Set to 3 so a wallet with only 2 txs (e.g. one buy + one buy) is never filtered as infra, while a
 *  true high-frequency router appearing in 4+ txs that form >30% of the dataset is still removed. */
export const TOKEN_SCAN_MIN_TX_FOR_FREQ = 3;

export interface TokenSourceDef {
  kind: "early-buyers" | "launch-participants" | "top-traders";
  id: string;
  label: string;
  description: string;
}

export const TOKEN_SOURCE_DEFS: readonly TokenSourceDef[] = [
  {
    kind: "early-buyers",
    id: "early-buyers",
    label: "Token early buyers",
    description: "First K distinct buyers of a target token (labelled 'Earliest observed (launch not reached)' if scan is partial).",
  },
  {
    kind: "launch-participants",
    id: "launch-participants",
    label: "Token launch participants",
    description: "Wallets executing any swap within W minutes of the earliest observed activity on a target token.",
  },
  {
    kind: "top-traders",
    id: "top-traders",
    label: "Token top traders",
    description: "Top N wallets by observed swap volume on a target token (SOL and USD volumes ranked separately, never mixed).",
  },
];

export async function registerTokenSources(discovery: Pick<DiscoveryRepository, "ensureSources">): Promise<void> {
  await discovery.ensureSources(TOKEN_SOURCE_DEFS.map((d) => ({ id: d.id, label: d.label })));
}

export class TokenScanRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TokenScanRefusedError";
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Pure swap normalizer for token-mint SWAP transactions

export interface TokenSwapEvent {
  wallet: string;
  side: "buy" | "sell";
  tokenMint: string;
  tokenAmount: number;
  quoteMint: string;
  quoteAmount: number;
  quoteKind: Exclude<QuoteKind, "NATIVE">;
  blockTime: string;
  signature: string;
  source: string;
}

export interface NormalizeTokenSwapsSummary {
  events: TokenSwapEvent[];
  parsed: number;
  ignored: number;
  unparsed: number;
  unparsedReasons: Record<string, number>;
}

type Rec = Record<string, unknown>;
type Leg = { wallet: string; mint: string; amount: number };

const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const nonEmpty = (v: unknown): string | null => (typeof v === "string" && v.trim().length > 0 ? v.trim() : null);

function parseTokenLeg(x: unknown): Leg | null {
  if (!isRec(x)) return null;
  const wallet = nonEmpty(x.userAccount);
  const mint = nonEmpty(x.mint);
  const raw = x.rawTokenAmount;
  if (!wallet || !mint || !isRec(raw)) return null;
  const amt = Number(raw.tokenAmount);
  const dec = Number(raw.decimals);
  if (!Number.isFinite(amt) || !Number.isFinite(dec) || dec < 0 || dec > 30 || amt <= 0) return null;
  return { wallet, mint, amount: amt / 10 ** dec };
}

function parseNativeLeg(x: unknown): Leg | null | "empty" {
  if (x === undefined || x === null) return "empty";
  if (!isRec(x)) return null;
  if (x.amount === undefined || x.amount === null) return "empty";
  const wallet = nonEmpty(x.account);
  const lamports = Number(x.amount);
  if (!wallet || !Number.isFinite(lamports) || lamports <= 0) return null;
  return { wallet, mint: "So11111111111111111111111111111111111111112", amount: lamports / 1e9 };
}

function collectSideLegs(native: unknown, tokens: unknown): Map<string, Map<string, number>> | null {
  const byWallet = new Map<string, Map<string, number>>();
  const add = (l: Leg) => {
    let byMint = byWallet.get(l.wallet);
    if (!byMint) {
      byMint = new Map();
      byWallet.set(l.wallet, byMint);
    }
    byMint.set(l.mint, (byMint.get(l.mint) ?? 0) + l.amount);
  };

  const n = parseNativeLeg(native);
  if (n === null) return null;
  if (n !== "empty") add(n);

  if (tokens !== undefined && tokens !== null) {
    if (!Array.isArray(tokens)) return null;
    for (const t of tokens) {
      const l = parseTokenLeg(t);
      if (l === null) return null;
      add(l);
    }
  }
  return byWallet;
}

/**
 * Pure normalization of provider SWAP transactions for a token mint.
 * Identifies the swapper wallet only when a single wallet appears on both sides of the swap.
 * Anything ambiguous or malformed is counted under `unparsed` with an explicit reason — never guessed.
 */
export function normalizeTokenBuyers(txs: readonly unknown[], mint: string): NormalizeTokenSwapsSummary {
  const summary: NormalizeTokenSwapsSummary = {
    events: [],
    parsed: 0,
    ignored: 0,
    unparsed: 0,
    unparsedReasons: {},
  };
  const bad = (reason: string) => {
    summary.unparsed++;
    summary.unparsedReasons[reason] = (summary.unparsedReasons[reason] ?? 0) + 1;
  };

  for (const tx of txs) {
    if (!isRec(tx)) {
      bad("not an object");
      continue;
    }
    const signature = nonEmpty(tx.signature);
    if (!signature) {
      bad("missing signature");
      continue;
    }
    if (tx.transactionError) {
      summary.ignored++;
      continue;
    }
    const ts = Number(tx.timestamp);
    if (!Number.isFinite(ts) || ts <= 0) {
      bad("missing timestamp");
      continue;
    }
    const events = isRec(tx.events) ? tx.events : null;
    const swap = tx.type === "SWAP" && events && isRec(events.swap) ? events.swap : null;
    if (!swap) {
      // No swap summary: the fee payer's own balance changes can still show a clear buy or sell of this token.
      const b = swapFromBalances(tx, nonEmpty(tx.feePayer) ?? "");
      if (b && b.tokenMint === mint && Number.isFinite(ts) && ts > 0) {
        summary.parsed++;
        summary.events.push({ ...b, quoteKind: quoteKindOf(b.quoteMint), blockTime: new Date(ts * 1000).toISOString(), signature, source: nonEmpty(tx.source) ?? "UNKNOWN" });
        continue;
      }
      if (tx.type !== "SWAP") {
        summary.ignored++;
        continue;
      }
      bad("no swap event");
      continue;
    }

    const insByWallet = collectSideLegs(swap.nativeInput, swap.tokenInputs);
    const outsByWallet = collectSideLegs(swap.nativeOutput, swap.tokenOutputs);
    if (!insByWallet || !outsByWallet) {
      bad("malformed swap legs");
      continue;
    }

    const bothWallets = [...insByWallet.keys()].filter((w) => outsByWallet.has(w));
    if (bothWallets.length === 0) {
      bad("no wallet on both sides of the swap");
      continue;
    }
    if (bothWallets.length > 1) {
      bad("ambiguous swapper (multiple wallets)");
      continue;
    }

    const wallet = bothWallets[0]!;
    const ins = [...insByWallet.get(wallet)!.entries()].map(([m, amount]) => ({ mint: m, amount }));
    const outs = [...outsByWallet.get(wallet)!.entries()].map(([m, amount]) => ({ mint: m, amount }));
    if (ins.length > 1 || outs.length > 1) {
      bad("multi-asset swap");
      continue;
    }

    const inLeg = ins[0]!;
    const outLeg = outs[0]!;
    if (inLeg.mint === outLeg.mint) {
      summary.ignored++;
      continue;
    }
    if (inLeg.mint !== mint && outLeg.mint !== mint) {
      summary.ignored++;
      continue;
    }

    const blockTime = new Date(ts * 1000).toISOString();
    const source = nonEmpty(tx.source) ?? "UNKNOWN";
    const isBuy = outLeg.mint === mint;
    const tokLeg = isBuy ? outLeg : inLeg;
    const quoteLeg = isBuy ? inLeg : outLeg;

    summary.parsed++;
    summary.events.push({
      wallet,
      side: isBuy ? "buy" : "sell",
      tokenMint: tokLeg.mint,
      tokenAmount: tokLeg.amount,
      quoteMint: quoteLeg.mint,
      quoteAmount: quoteLeg.amount,
      quoteKind: quoteKindOf(quoteLeg.mint),
      blockTime,
      signature,
      source,
    });
  }

  return summary;
}

// ---------------------------------------------------------------------------------------------------------------------
// Pure extraction of early buyers, launch participants and top traders from one normalized dataset

export interface InfrastructureFilterStats {
  skippedTotal: number;
  knownEntities: number;
  highFrequency: number;
  highFrequencyAddresses: string[];
}

export function detectScanInfrastructure(
  chain: Chain,
  events: readonly TokenSwapEvent[],
  entities: EntityIndex,
): { infraAddresses: Set<string>; stats: InfrastructureFilterStats } {
  const sigsByWallet = new Map<string, Set<string>>();
  const allSigs = new Set<string>();
  for (const ev of events) {
    allSigs.add(ev.signature);
    let set = sigsByWallet.get(ev.wallet);
    if (!set) {
      set = new Set();
      sigsByWallet.set(ev.wallet, set);
    }
    set.add(ev.signature);
  }
  const totalTxs = allSigs.size;
  const infraAddresses = new Set<string>();
  const highFrequencyAddresses: string[] = [];
  let knownEntities = 0;

  for (const [wallet, sigs] of sigsByWallet) {
    if (entities.has(chain, wallet)) {
      infraAddresses.add(wallet);
      knownEntities++;
      continue;
    }
    if (totalTxs > 0 && sigs.size >= TOKEN_SCAN_MIN_TX_FOR_FREQ && sigs.size / totalTxs > TOKEN_SCAN_HIGH_FREQ_SHARE) {
      infraAddresses.add(wallet);
      highFrequencyAddresses.push(wallet);
    }
  }
  highFrequencyAddresses.sort();

  return {
    infraAddresses,
    stats: {
      skippedTotal: infraAddresses.size,
      knownEntities,
      highFrequency: highFrequencyAddresses.length,
      highFrequencyAddresses,
    },
  };
}

export interface ExtractedSourceBatch {
  kind: "early-buyers" | "launch-participants" | "top-traders";
  label: string;
  raws: RawCandidate[];
  capped: number;
}

export interface ExtractTokenSourcesResult {
  earlyBuyersLabel: string;
  infrastructure: InfrastructureFilterStats;
  batches: ExtractedSourceBatch[];
}

function fmtAmount(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(4).replace(/\.?0+$/, "");
}

export function extractTokenScanCandidates(
  events: readonly TokenSwapEvent[],
  opts: {
    chain?: Chain;
    mint: string;
    launchReached: boolean;
    rateLimited?: boolean;
    entities?: EntityIndex;
    configs?: Partial<Record<"early-buyers" | "launch-participants" | "top-traders", SourceConfigInput>>;
    seenAt?: string;
  },
): ExtractTokenSourcesResult {
  const chain = opts.chain ?? "solana";
  const entities = opts.entities ?? buildEntityIndex();
  const ebCfg = resolveSourceConfig("early-buyers", opts.configs?.["early-buyers"]);
  const lpCfg = resolveSourceConfig("launch-participants", opts.configs?.["launch-participants"]);
  const ttCfg = resolveSourceConfig("top-traders", opts.configs?.["top-traders"]);
  const seenAt = opts.seenAt ?? new Date().toISOString();

  const ordered = [...events].sort((a, b) => a.blockTime.localeCompare(b.blockTime) || a.signature.localeCompare(b.signature));
  const { infraAddresses, stats: infrastructure } = detectScanInfrastructure(chain, ordered, entities);
  const clean = ordered.filter((ev) => !infraAddresses.has(ev.wallet));

  const earlyBuyersLabel = opts.launchReached ? "Early buyers" : "Earliest observed (launch not reached)";
  const partialTag = opts.rateLimited ? "launch not reached — rate-limited" : "launch not reached — partial scan";

  // 1) early-buyers: first K distinct buyers in chronological order
  const firstBuyByWallet = new Map<string, TokenSwapEvent>();
  for (const ev of clean) {
    if (ev.side === "buy" && !firstBuyByWallet.has(ev.wallet)) firstBuyByWallet.set(ev.wallet, ev);
  }
  const allBuyers = [...firstBuyByWallet.values()];
  const ebLimit = Math.min(ebCfg.earlyBuyersK, ebCfg.maxCandidatesPerRun);
  const ebSelected = allBuyers.slice(0, ebLimit);
  const ebRaws: RawCandidate[] = ebSelected.map((ev, idx) => ({
    chain,
    address: ev.wallet,
    source: "early-buyers",
    reasonCode: "early_buyer" satisfies DiscoveryReasonCode,
    reason: opts.launchReached
      ? `Early buyer #${idx + 1} of ${opts.mint} at ${ev.blockTime} (${fmtAmount(ev.quoteAmount)} ${ev.quoteKind}, tx ${ev.signature}).`
      : `Earliest observed buyer #${idx + 1} of ${opts.mint} at ${ev.blockTime} (${partialTag}; ${fmtAmount(ev.quoteAmount)} ${ev.quoteKind}, tx ${ev.signature}).`,
    dedupeKey: `eb:${opts.mint}:${ev.wallet}`,
    seenAt,
    evidence: [
      {
        signature: ev.signature,
        mint: opts.mint,
        time: ev.blockTime,
        amount: ev.quoteAmount,
        note: opts.launchReached ? "early buy" : "earliest observed buy (launch not reached)",
      },
    ],
    hints: {
      mint: opts.mint,
      rank: idx + 1,
      launchReached: opts.launchReached,
      quoteKind: ev.quoteKind,
      quoteAmount: ev.quoteAmount,
    },
  }));

  // 2) launch-participants: any swap within W minutes of earliest observed swap activity
  const firstActivityAt = ordered[0]?.blockTime ?? null;
  const lpByWallet = new Map<string, TokenSwapEvent>();
  if (firstActivityAt) {
    const cutoff = Date.parse(firstActivityAt) + lpCfg.launchWindowMinutes * 60_000;
    for (const ev of clean) {
      if (Date.parse(ev.blockTime) <= cutoff && !lpByWallet.has(ev.wallet)) lpByWallet.set(ev.wallet, ev);
    }
  }
  const allParticipants = [...lpByWallet.values()];
  const lpSelected = allParticipants.slice(0, lpCfg.maxCandidatesPerRun);
  const lpRaws: RawCandidate[] = lpSelected.map((ev) => ({
    chain,
    address: ev.wallet,
    source: "launch-participants",
    reasonCode: "launch_participant" satisfies DiscoveryReasonCode,
    reason: opts.launchReached
      ? `Launch participant for ${opts.mint}: ${ev.side} within ${lpCfg.launchWindowMinutes}m of first observed activity (${firstActivityAt}) at ${ev.blockTime} (tx ${ev.signature}).`
      : `Observed participant for ${opts.mint}: ${ev.side} within ${lpCfg.launchWindowMinutes}m of earliest observed activity (${firstActivityAt}) at ${ev.blockTime} (${partialTag}, tx ${ev.signature}).`,
    dedupeKey: `lp:${opts.mint}:${ev.wallet}`,
    seenAt,
    evidence: [
      {
        signature: ev.signature,
        mint: opts.mint,
        time: ev.blockTime,
        amount: ev.quoteAmount,
        note: opts.launchReached ? `launch window ${ev.side}` : `observed window ${ev.side} (launch not reached)`,
      },
    ],
    hints: {
      mint: opts.mint,
      windowMinutes: lpCfg.launchWindowMinutes,
      launchReached: opts.launchReached,
      side: ev.side,
    },
  }));

  // 3) top-traders: top N per quote currency (SOL and USD NEVER mixed)
  interface VolBucket {
    solVolume: number;
    solSwaps: number;
    solBest: TokenSwapEvent | null;
    usdVolume: number;
    usdSwaps: number;
    usdBest: TokenSwapEvent | null;
  }
  const byTrader = new Map<string, VolBucket>();
  for (const ev of clean) {
    if (ev.quoteKind === "OTHER") continue; // unpriced token-for-token has no SOL/USD quote volume
    let b = byTrader.get(ev.wallet);
    if (!b) {
      b = { solVolume: 0, solSwaps: 0, solBest: null, usdVolume: 0, usdSwaps: 0, usdBest: null };
      byTrader.set(ev.wallet, b);
    }
    if (ev.quoteKind === "SOL") {
      b.solVolume += ev.quoteAmount;
      b.solSwaps++;
      if (!b.solBest || ev.quoteAmount > b.solBest.quoteAmount) b.solBest = ev;
    } else {
      b.usdVolume += ev.quoteAmount;
      b.usdSwaps++;
      if (!b.usdBest || ev.quoteAmount > b.usdBest.quoteAmount) b.usdBest = ev;
    }
  }

  const topSol = [...byTrader.entries()]
    .filter(([, b]) => b.solVolume > 0)
    .sort((a, b) => b[1].solVolume - a[1].solVolume || a[0].localeCompare(b[0]))
    .slice(0, ttCfg.topTradersN);
  const topUsd = [...byTrader.entries()]
    .filter(([, b]) => b.usdVolume > 0)
    .sort((a, b) => b[1].usdVolume - a[1].usdVolume || a[0].localeCompare(b[0]))
    .slice(0, ttCfg.topTradersN);

  const mergedTop = new Map<string, { solRank: number | null; usdRank: number | null; bucket: VolBucket }>();
  topSol.forEach(([wallet, bucket], i) => {
    mergedTop.set(wallet, { solRank: i + 1, usdRank: null, bucket });
  });
  topUsd.forEach(([wallet, bucket], i) => {
    const prev = mergedTop.get(wallet);
    if (prev) prev.usdRank = i + 1;
    else mergedTop.set(wallet, { solRank: null, usdRank: i + 1, bucket });
  });

  const allTop = [...mergedTop.entries()];
  const ttSelected = allTop.slice(0, ttCfg.maxCandidatesPerRun);
  const ttRaws: RawCandidate[] = ttSelected.map(([wallet, entry]) => {
    const parts: string[] = [];
    const evidence: CandidateEvidence[] = [];
    if (entry.solRank !== null && entry.bucket.solBest) {
      const ev = entry.bucket.solBest;
      parts.push(`#${entry.solRank} SOL volume (${fmtAmount(entry.bucket.solVolume)} SOL across ${entry.bucket.solSwaps} swap(s), tx ${ev.signature} at ${ev.blockTime})`);
      evidence.push({ signature: ev.signature, mint: opts.mint, time: ev.blockTime, amount: entry.bucket.solVolume, note: "SOL volume (separate from USD)" });
    }
    if (entry.usdRank !== null && entry.bucket.usdBest) {
      const ev = entry.bucket.usdBest;
      parts.push(`#${entry.usdRank} USD volume (${fmtAmount(entry.bucket.usdVolume)} USD across ${entry.bucket.usdSwaps} swap(s), tx ${ev.signature} at ${ev.blockTime})`);
      evidence.push({ signature: ev.signature, mint: opts.mint, time: ev.blockTime, amount: entry.bucket.usdVolume, note: "USD volume (separate from SOL)" });
    }
    return {
      chain,
      address: wallet,
      source: "top-traders",
      reasonCode: "top_trader" satisfies DiscoveryReasonCode,
      reason: `Top trader on ${opts.mint}: ${parts.join("; ")}.`,
      dedupeKey: `tt:${opts.mint}:${wallet}`,
      seenAt,
      evidence,
      hints: {
        mint: opts.mint,
        ...(entry.solRank !== null ? { solRank: entry.solRank, solVolume: entry.bucket.solVolume } : {}),
        ...(entry.usdRank !== null ? { usdRank: entry.usdRank, usdVolume: entry.bucket.usdVolume } : {}),
      },
    };
  });

  return {
    earlyBuyersLabel,
    infrastructure,
    batches: [
      {
        kind: "early-buyers",
        label: earlyBuyersLabel,
        raws: ebRaws,
        capped: Math.max(0, allBuyers.length - ebSelected.length),
      },
      {
        kind: "launch-participants",
        label: opts.launchReached ? "Launch participants" : "Observed participants (launch not reached)",
        raws: lpRaws,
        capped: Math.max(0, allParticipants.length - lpSelected.length),
      },
      {
        kind: "top-traders",
        label: "Top traders (SOL & USD separate)",
        raws: ttRaws,
        capped: Math.max(0, allTop.length - ttSelected.length),
      },
    ],
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Guarded service entry point: budget + cooldown + fetch + partial handling + ingestCandidates

export interface ScanSourceReport {
  kind: "early-buyers" | "launch-participants" | "top-traders";
  label: string;
  candidates: number;
  capped: number;
  stats: IngestStats;
}

export interface TokenScanReport {
  chain: Chain;
  mint: string;
  targetId: string | null;
  pagesFetched: number;
  maxPagesAllowed: number;
  transactionsFetched: number;
  reachedEnd: boolean;
  rateLimited: boolean;
  historyComplete: boolean;
  launchReached: boolean;
  /** SMR-M5: cursor to continue older history with (null = nothing to resume). */
  nextCursor: string | null;
  /** SMR-M5: the cursor this scan started from (null = from newest). */
  resumedFrom: string | null;
  earlyBuyersLabel: string;
  normalized: { parsed: number; ignored: number; unparsed: number; unparsedReasons: Record<string, number> };
  infrastructure: InfrastructureFilterStats;
  sources: ScanSourceReport[];
  dailyUsed: number;
  dailyCap: number;
  notes: string[];
}

export interface ScanTokenOptions {
  chain?: Chain;
  mint: string;
  label?: string | null;
  maxPages?: number;
  minIntervalMinutes?: number;
  configs?: Partial<Record<"early-buyers" | "launch-participants" | "top-traders", SourceConfigInput>>;
  dailyCap: number;
  ingest: Omit<IngestContext, "synthetic"> & { synthetic?: boolean };
  force?: boolean;
  /** M4.8: only ingest these sources (a disabled source must not produce candidates). Default: all three. */
  kinds?: readonly ("early-buyers" | "launch-participants" | "top-traders")[];
  /** SMR-M5: receives the normalized swap events once (e.g. to persist early-buyer observations). Errors propagate. */
  onNormalized?: (ctx: {
    events: readonly TokenSwapEvent[];
    launchReached: boolean;
    rateLimited: boolean;
    entities: EntityIndex;
    providerId: string;
    pagesFetched: number;
    reachedEnd: boolean;
    nextCursor: string | null;
  }) => Promise<void>;
  /** SMR-M5: continue an earlier partial scan: only history older than this signature is fetched. */
  resumeCursor?: string | null;
}

/**
 * M4.4 token scan: enforces chain support, mint validation & ignore-list, target cooldown,
 * per-scan API page cap and daily API cap; fetches swap history ONCE; extracts early buyers,
 * launch participants and top traders (SOL & USD separate); filters infrastructure; and feeds
 * everything through `ingestCandidates`.
 */
export async function scanToken(
  wallets: WalletRepository,
  discovery: DiscoveryRepository,
  provider: TokenActivityProvider,
  opts: ScanTokenOptions,
): Promise<TokenScanReport> {
  const now = opts.ingest.now ?? (() => new Date());
  const chain: Chain = opts.chain ?? "solana";
  if (chain !== "solana") {
    throw new TokenScanRefusedError(`Token scanning supports Solana only in this version (got ${chain}).`);
  }

  let mint: string;
  try {
    mint = validateDiscoveryTargetMint(chain, opts.mint);
  } catch (e) {
    throw new TokenScanRefusedError(e instanceof Error ? e.message : "Invalid token mint.");
  }

  const ebCfg = resolveSourceConfig("early-buyers", opts.configs?.["early-buyers"]);
  const lpCfg = resolveSourceConfig("launch-participants", opts.configs?.["launch-participants"]);
  const ttCfg = resolveSourceConfig("top-traders", opts.configs?.["top-traders"]);

  const intervalMinutes = Math.min(
    DISCOVERY_HARD_MAX.minIntervalMinutes,
    Math.max(5, Math.floor(opts.minIntervalMinutes ?? ebCfg.minIntervalMinutes)),
  );
  const existingTarget = await discovery.findTarget(chain, mint);
  if (existingTarget && !existingTarget.enabled) {
    throw new TokenScanRefusedError("This token target is disabled. Enable it before scanning.");
  }
  if (!opts.force && existingTarget?.lastScannedAt) {
    const elapsed = now().getTime() - Date.parse(existingTarget.lastScannedAt);
    const cooldownMs = intervalMinutes * 60_000;
    if (elapsed < cooldownMs) {
      const waitMin = Math.ceil((cooldownMs - elapsed) / 60_000);
      throw new TokenScanRefusedError(
        `This token was scanned recently. Wait about ${waitMin} minute(s) before scanning again (cooldown ${intervalMinutes}m).`,
      );
    }
  }

  const day = utcDay(now());
  const used = await wallets.getProviderUsage(provider.id, day);
  const remaining = Math.max(0, opts.dailyCap - used);
  if (remaining <= 0) {
    throw new TokenScanRefusedError(
      `Daily API budget reached (${used}/${opts.dailyCap} calls today, UTC). Raise SMIA_DAILY_API_CAP or wait until tomorrow.`,
    );
  }

  const configCap = Math.min(ebCfg.maxApiCallsPerRun, lpCfg.maxApiCallsPerRun, ttCfg.maxApiCallsPerRun, DISCOVERY_HARD_MAX.maxApiCallsPerRun);
  if (configCap <= 0) {
    throw new TokenScanRefusedError("Per-scan API call cap is set to 0 for token scan sources.");
  }
  const requestedPages = opts.maxPages !== undefined ? Math.max(1, Math.floor(opts.maxPages)) : configCap;
  const maxPagesAllowed = Math.min(requestedPages, configCap, remaining);

  await registerTokenSources(discovery);

  let raw: Awaited<ReturnType<TokenActivityProvider["fetchTokenSwapHistory"]>>;
  try {
    raw = await provider.fetchTokenSwapHistory(mint, { maxPages: maxPagesAllowed, ...(opts.resumeCursor ? { before: opts.resumeCursor } : {}) });
  } catch (e) {
    // A request that was made and failed still counts against the daily budget (pages fetched before the error are unknown).
    // Auth errors (401/403) are not billed, so they are not counted.
    const authError = e instanceof ProviderError && (e.status === 401 || e.status === 403);
    if (!authError) await wallets.addProviderUsage(provider.id, day, 1);
    throw e;
  }
  const dailyUsed = raw.pagesFetched > 0 ? await wallets.addProviderUsage(provider.id, day, raw.pagesFetched) : used;
  let targetId: string | null = existingTarget?.id ?? null;
  if (raw.pagesFetched > 0) {
    const target = existingTarget ?? (await discovery.upsertTarget({ chain, mint, label: opts.label }));
    await discovery.markTargetScanned(target.id, now().toISOString());
    targetId = target.id;
  }

  const norm = normalizeTokenBuyers(raw.transactions, mint);
  const entities = opts.ingest.entities ?? buildEntityIndex(await wallets.listKnownEntities(chain));
  const historyComplete = raw.reachedEnd && !raw.rateLimited;
  const launchReached = historyComplete;

  const extracted = extractTokenScanCandidates(norm.events, {
    chain,
    mint,
    launchReached,
    rateLimited: raw.rateLimited,
    entities,
    configs: opts.configs,
    seenAt: now().toISOString(),
  });

  const nextCursor = historyComplete ? null : (raw.nextCursor ?? null);
  if (opts.onNormalized) {
    await opts.onNormalized({
      events: norm.events, launchReached, rateLimited: raw.rateLimited, entities, providerId: provider.id,
      pagesFetched: raw.pagesFetched, reachedEnd: raw.reachedEnd, nextCursor,
    });
  }

  const synthetic = opts.ingest.synthetic ?? opts.ingest.dataMode === "demo";
  const hubAddresses = new Set<string>([...(opts.ingest.hubAddresses ?? []), ...extracted.infrastructure.highFrequencyAddresses]);
  const sources: ScanSourceReport[] = [];

  for (const batch of extracted.batches) {
    if (opts.kinds && !opts.kinds.includes(batch.kind)) continue;
    const stats = batch.raws.length
      ? await ingestCandidates(wallets, discovery, batch.raws, {
          ...opts.ingest,
          synthetic,
          entities,
          hubAddresses,
          actor: opts.ingest.actor ?? `system:${batch.kind}`,
        })
      : emptyIngestStats();
    sources.push({
      kind: batch.kind,
      label: batch.label,
      candidates: batch.raws.length,
      capped: batch.capped,
      stats,
    });
  }

  const notes: string[] = [];
  if (opts.resumeCursor) notes.push("Resumed an earlier partial scan: only history older than the saved cursor was fetched.");
  if (!launchReached) {
    notes.push(
      raw.rateLimited
        ? "Provider rate-limited the scan (HTTP 429); results are partial and labelled 'Earliest observed (launch not reached)'."
        : `Scan stopped at page cap (${raw.pagesFetched}/${maxPagesAllowed}); launch was NOT reached — results are labelled 'Earliest observed (launch not reached)', never early buyers.`,
    );
  }
  if (norm.unparsed > 0) {
    notes.push(
      `${norm.unparsed} swap transaction(s) could not be interpreted and were counted as unparsed (${Object.entries(norm.unparsedReasons)
        .map(([k, v]) => `${k}: ${v}`)
        .join("; ")}).`,
    );
  }
  if (extracted.infrastructure.skippedTotal > 0) {
    notes.push(
      `Excluded ${extracted.infrastructure.skippedTotal} infrastructure address(es) (${extracted.infrastructure.knownEntities} known entity, ${extracted.infrastructure.highFrequency} >30% tx frequency).`,
    );
  }

  return {
    chain,
    mint,
    targetId,
    pagesFetched: raw.pagesFetched,
    maxPagesAllowed,
    transactionsFetched: raw.transactions.length,
    reachedEnd: raw.reachedEnd,
    rateLimited: raw.rateLimited,
    historyComplete,
    launchReached,
    nextCursor,
    resumedFrom: opts.resumeCursor ?? null,
    earlyBuyersLabel: extracted.earlyBuyersLabel,
    normalized: {
      parsed: norm.parsed,
      ignored: norm.ignored,
      unparsed: norm.unparsed,
      unparsedReasons: norm.unparsedReasons,
    },
    infrastructure: extracted.infrastructure,
    sources,
    dailyUsed,
    dailyCap: opts.dailyCap,
    notes,
  };
}
