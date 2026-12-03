import { SOL_MINT, isNativeAsset, type Trade } from "./analytics";
import { isMoneyAsset } from "./cluster-coins";
import { EVM_NATIVE, nativeSymbol } from "./evm";
import { normalizeHeliusTransfers, type Transfer } from "./helius-transfers";
import type { EntityIndex } from "./known-entities";
import { ProviderError, type TransferHistoryProvider } from "./providers";
import {
  canonicalEnds,
  finalizeEdge,
  type EvidenceRecord,
  type RelationshipEdge,
  type TraceStatus,
} from "./relationships";
import type { Chain } from "./types";

/**
 * M3 bounded relationship tracer. Pure with respect to storage: it talks only to a TransferHistoryProvider and returns data.
 *
 * Hard guarantees (each covered by tests):
 *  - hop depth: default 2; 3 only with allowDepth3; never more than 3
 *  - wallets fetched, API calls per run, pages per wallet, branching factor and the daily API budget are all capped
 *  - a wallet is expanded at most once per run (cycle / repeated-scan protection)
 *  - known entities, hubs and excluded wallets are never expanded
 *  - dust and low-frequency edges are dropped; transfers outside the time window are dropped
 *  - provider failure / rate limit / partial history is reported in the result, never hidden
 */

export interface TraceLimits {
  maxHops: number;
  /** Must be set explicitly to allow maxHops = 3. */
  allowDepth3: boolean;
  /** Wallets whose history is fetched per run (including the root). */
  maxWallets: number;
  /** Counterparties expanded per wallet. */
  maxBranch: number;
  /** Provider pages (API calls) per run. */
  maxApiCalls: number;
  maxPagesPerWallet: number;
  /** Native SOL transfers below this are treated as dust and ignored. */
  minTransferSol: number;
  /** An edge is kept if its SOL total reaches this ... */
  minEdgeSol: number;
  /** ... or it has at least this many transfers. */
  minEdgeCount: number;
  windowDays: number;
  /** A counterparty seen by this many distinct traced wallets is treated as shared infrastructure (hub). */
  hubThreshold: number;
  /** API calls still available today (daily hard cap minus usage). The run can never exceed it. */
  apiCallsAvailable: number;
}

export const DEFAULT_LIMITS: TraceLimits = {
  maxHops: 2,
  allowDepth3: false,
  maxWallets: 12,
  maxBranch: 4,
  maxApiCalls: 15,
  maxPagesPerWallet: 3,
  minTransferSol: 0.005,
  minEdgeSol: 0.1,
  minEdgeCount: 3,
  windowDays: 180,
  hubThreshold: 6,
  apiCallsAvailable: 500,
};

/** The coin amounts are chain specific: 0.1 ETH is worth far more than 0.1 SOL. */
export function chainTraceDefaults(chain: Chain): Partial<TraceLimits> {
  if (chain === "solana") return {};
  return chain === "bnb" ? { minTransferSol: 0.002, minEdgeSol: 0.05 } : { minTransferSol: 0.0005, minEdgeSol: 0.01 };
}

export const HARD_MAX = { hops: 3, wallets: 50, branch: 10, apiCalls: 60, pagesPerWallet: 10, windowDays: 730 } as const;

/** Merge user input with defaults and clamp every value; clamping is reported, not silent. */
export function resolveLimits(input: Partial<TraceLimits> = {}): { limits: TraceLimits; notes: string[] } {
  const notes: string[] = [];
  const num = (name: keyof TraceLimits, lo: number, hi: number, int = true): number => {
    const raw = input[name] ?? DEFAULT_LIMITS[name];
    let v = Number(raw);
    if (!Number.isFinite(v)) v = Number(DEFAULT_LIMITS[name]);
    if (int) v = Math.floor(v);
    const c = Math.min(hi, Math.max(lo, v));
    if (c !== v) notes.push(`${name} ${v} was clamped to ${c} (allowed ${lo}–${hi}).`);
    return c;
  };
  const allowDepth3 = input.allowDepth3 === true;
  let maxHops = num("maxHops", 1, HARD_MAX.hops);
  if (maxHops === 3 && !allowDepth3) {
    notes.push("3 hops requires explicit enabling; depth was reduced to 2.");
    maxHops = 2;
  }
  const limits: TraceLimits = {
    maxHops,
    allowDepth3,
    maxWallets: num("maxWallets", 1, HARD_MAX.wallets),
    maxBranch: num("maxBranch", 1, HARD_MAX.branch),
    maxApiCalls: num("maxApiCalls", 1, HARD_MAX.apiCalls),
    maxPagesPerWallet: num("maxPagesPerWallet", 1, HARD_MAX.pagesPerWallet),
    minTransferSol: num("minTransferSol", 0, 1000, false),
    minEdgeSol: num("minEdgeSol", 0, 100000, false),
    minEdgeCount: num("minEdgeCount", 1, 1000),
    windowDays: num("windowDays", 1, HARD_MAX.windowDays),
    hubThreshold: num("hubThreshold", 3, 50),
    apiCallsAvailable: Math.max(0, Math.floor(Number(input.apiCallsAvailable ?? DEFAULT_LIMITS.apiCallsAvailable) || 0)),
  };
  return { limits, notes };
}

export interface WalletCoverage {
  address: string;
  hop: number;
  fetched: boolean;
  pagesFetched: number;
  /** True only if the provider confirmed the end of history AND nothing older than the time window was dropped. */
  historyComplete: boolean;
  rateLimited: boolean;
  windowTrimmed: boolean;
  dustIgnored: number;
  unparsed: number;
  error?: string;
}

export interface FundingFinding {
  wallet: string;
  funder: string;
  funderLabel: string | null;
  funderKind: string | null;
  signature: string;
  blockTime: string;
  amountSol: number;
  /** Only when true may the UI call this "first funding source"; otherwise it is "earliest observed". */
  isFirstEver: boolean;
  note: string;
}

export interface TraceNode {
  address: string;
  hop: number | null; // null = seen as a counterparty but never expanded
  expanded: boolean;
  entityKind: string | null;
  entityLabel: string | null;
  isHub: boolean;
}

export interface TraceResult {
  chain: Chain;
  root: string;
  startedAt: string;
  finishedAt: string;
  limits: TraceLimits;
  limitNotes: string[];
  status: TraceStatus;
  partialReasons: string[];
  errors: string[];
  apiCalls: number;
  walletsExpanded: number;
  nodes: TraceNode[];
  edges: RelationshipEdge[];
  funding: FundingFinding[];
  coverage: WalletCoverage[];
  hubs: string[];
  skipped: { infrastructure: number; excluded: number; alreadyVisited: number; belowThreshold: number; capped: number };
}

export interface TraceInput {
  chain: Chain;
  root: string;
  provider: TransferHistoryProvider;
  limits: TraceLimits;
  limitNotes?: string[];
  entities: EntityIndex;
  isExcluded?: (address: string) => boolean | Promise<boolean>;
  now?: () => Date;
}

interface Ev {
  from: string;
  to: string;
  ev: EvidenceRecord;
}
const pairKey = (a: string, b: string) => `${a}\u0000${b}`;

export async function traceRelationships(input: TraceInput): Promise<TraceResult> {
  const { chain, root, provider, limits, entities } = input;
  const now = input.now ?? (() => new Date());
  const started = now();
  const cutoffMs = started.getTime() - limits.windowDays * 86_400_000;
  const effectiveCalls = Math.min(limits.maxApiCalls, limits.apiCallsAvailable);

  const evs = new Map<string, Ev>(); // dedupe key: signature|mint|from|to (a transfer seen from both wallets counts once)
  const kept = new Map<string, Transfer[]>(); // per fetched wallet, after window/dust filters
  const nodes = new Map<string, TraceNode>();
  const coverage: WalletCoverage[] = [];
  const funding: FundingFinding[] = [];
  const errors: string[] = [];
  const stops = new Set<string>();
  const skipped = { infrastructure: 0, excluded: 0, alreadyVisited: 0, belowThreshold: 0, capped: 0 };
  const visited = new Set<string>([root]);
  let apiCalls = 0;
  let expanded = 0;
  let rootFailed = false;

  const nodeOf = (address: string, hop: number | null): TraceNode => {
    let n = nodes.get(address);
    if (!n) {
      const ent = entities.get(chain, address);
      n = { address, hop, expanded: false, entityKind: ent?.kind ?? null, entityLabel: ent?.label ?? null, isHub: false };
      nodes.set(address, n);
    } else if (hop !== null && (n.hop === null || hop < n.hop)) n.hop = hop;
    return n;
  };
  nodeOf(root, 0);

  const passes = (sol: number, count: number) => sol >= limits.minEdgeSol || count >= limits.minEdgeCount;

  /** counterparties of one wallet from its kept transfers */
  const counterparties = (w: string) => {
    const m = new Map<string, { sol: number; count: number }>();
    for (const t of kept.get(w) ?? []) {
      const cp = t.from === w ? t.to : t.from;
      const e = m.get(cp) ?? { sol: 0, count: 0 };
      e.count++;
      if (isNativeAsset(t.mint)) e.sol += t.amount;
      m.set(cp, e);
    }
    return m;
  };

  let frontier: string[] = [root];
  for (let hop = 0; hop < limits.maxHops && frontier.length > 0; hop++) {
    const fetchedThisHop: string[] = [];
    for (const w of frontier) {
      const callsLeft = effectiveCalls - apiCalls;
      if (callsLeft <= 0) {
        stops.add(limits.apiCallsAvailable < limits.maxApiCalls ? "daily-budget" : "run-api-cap");
        skipped.capped++;
        continue;
      }
      if (expanded >= limits.maxWallets) {
        stops.add("wallet-cap");
        skipped.capped++;
        continue;
      }
      expanded++;
      nodeOf(w, hop).expanded = true;
      let raw;
      try {
        raw = await provider.fetchTransferHistory(w, { maxPages: Math.min(limits.maxPagesPerWallet, callsLeft) });
      } catch (e) {
        if (!(e instanceof ProviderError)) throw e;
        apiCalls += 1;
        errors.push(`${w.slice(0, 4)}…${w.slice(-4)}: ${e.message}`);
        coverage.push({ address: w, hop, fetched: false, pagesFetched: 0, historyComplete: false, rateLimited: false, windowTrimmed: false, dustIgnored: 0, unparsed: 0, error: e.message });
        if (w === root) rootFailed = true;
        continue;
      }
      apiCalls += Math.max(1, raw.pagesFetched);
      const norm = provider.normalizeTransfers ? provider.normalizeTransfers(raw.transactions, w) : normalizeHeliusTransfers(raw.transactions, w);
      let trimmed = false;
      let dust = 0;
      const list: Transfer[] = [];
      for (const t of norm.transfers) {
        if (Date.parse(t.blockTime) < cutoffMs) {
          trimmed = true;
          continue;
        }
        if (isNativeAsset(t.mint) && t.amount < limits.minTransferSol) {
          dust++;
          continue;
        }
        list.push(t);
        const k = `${t.signature}|${t.mint}|${t.from}|${t.to}`;
        if (!evs.has(k)) evs.set(k, { from: t.from, to: t.to, ev: { signature: t.signature, blockTime: t.blockTime, asset: t.mint, amount: t.amount, direction: "forward", note: "" } });
      }
      kept.set(w, list);
      fetchedThisHop.push(w);
      const complete = raw.reachedEnd && !raw.rateLimited && !trimmed;
      coverage.push({ address: w, hop, fetched: true, pagesFetched: raw.pagesFetched, historyComplete: complete, rateLimited: raw.rateLimited, windowTrimmed: trimmed, dustIgnored: dust, unparsed: norm.unparsed });

      // First funding: earliest incoming native SOL transfer we can see.
      const first = list.filter((t) => t.to === w && isNativeAsset(t.mint)).sort((a, b) => a.blockTime.localeCompare(b.blockTime) || a.signature.localeCompare(b.signature))[0];
      if (first) {
        const ent = entities.get(chain, first.from);
        funding.push({
          wallet: w,
          funder: first.from,
          funderLabel: ent?.label ?? null,
          funderKind: ent?.kind ?? null,
          signature: first.signature,
          blockTime: first.blockTime,
          amountSol: first.amount,
          isFirstEver: complete && !provider.fundingMayBeHidden,
          note: complete && !provider.fundingMayBeHidden
            ? `Earliest incoming ${nativeSymbol(chain)} transfer in the complete fetched history. The funder is not necessarily the owner's other wallet.`
            : provider.fundingMayBeHidden
              ? `Earliest incoming ${nativeSymbol(chain)} transfer from an ordinary account that could be seen. Money from contracts or internal transfers is not covered, so this is NOT necessarily the first funding.`
              : `Earliest incoming ${nativeSymbol(chain)} transfer within the fetched window only. Older funding may exist, so this is NOT necessarily the first funding.`,
        });
      }
    }

    // Choose the next frontier (only if another hop will actually run).
    if (hop + 1 >= limits.maxHops) break;
    const seenBy = new Map<string, Set<string>>();
    for (const [w, list] of kept) for (const t of list) {
      const cp = t.from === w ? t.to : t.from;
      (seenBy.get(cp) ?? seenBy.set(cp, new Set()).get(cp)!).add(w);
    }
    const hubs = new Set([...seenBy].filter(([, s]) => s.size >= limits.hubThreshold).map(([a]) => a));
    for (const h of hubs) nodeOf(h, null).isHub = true;

    const next: string[] = [];
    for (const w of fetchedThisHop) {
      const ranked = [...counterparties(w)]
        .filter(([, v]) => passes(v.sol, v.count))
        .sort((a, b) => b[1].sol - a[1].sol || b[1].count - a[1].count || a[0].localeCompare(b[0]));
      let picked = 0;
      for (const [cp] of ranked) {
        if (entities.has(chain, cp) || hubs.has(cp)) { skipped.infrastructure++; continue; }
        if (visited.has(cp)) { skipped.alreadyVisited++; continue; }
        if (input.isExcluded && (await input.isExcluded(cp))) { skipped.excluded++; continue; }
        if (picked >= limits.maxBranch) { skipped.capped++; stops.add("branch-cap"); continue; }
        picked++;
        visited.add(cp);
        nodeOf(cp, hop + 1);
        next.push(cp);
      }
    }
    frontier = next;
  }

  // ---- Build transfer edges from deduped evidence ------------------------------------------------------------------
  const byPair = new Map<string, { from: string; to: string; evs: EvidenceRecord[] }>();
  for (const { from, to, ev } of evs.values()) {
    const k = pairKey(from, to);
    (byPair.get(k) ?? byPair.set(k, { from, to, evs: [] }).get(k)!).evs.push(ev);
  }
  const seenByAll = new Map<string, Set<string>>();
  for (const [w, list] of kept) for (const t of list) {
    const cp = t.from === w ? t.to : t.from;
    (seenByAll.get(cp) ?? seenByAll.set(cp, new Set()).get(cp)!).add(w);
  }
  const hubSet = new Set([...seenByAll].filter(([, s]) => s.size >= limits.hubThreshold).map(([a]) => a));
  for (const h of hubSet) nodeOf(h, null).isHub = true;
  const isInfra = (a: string) => entities.has(chain, a) || hubSet.has(a);

  const edges: RelationshipEdge[] = [];
  const passingPairs: Array<{ from: string; to: string; evs: EvidenceRecord[] }> = [];
  for (const p of byPair.values()) {
    const sol = p.evs.filter((e) => isNativeAsset(e.asset)).reduce((s, e) => s + e.amount, 0);
    if (!passes(sol, p.evs.length)) {
      skipped.belowThreshold++;
      continue;
    }
    passingPairs.push(p);
    nodeOf(p.from, null);
    nodeOf(p.to, null);
    edges.push(finalizeEdge({ chain, from: p.from, to: p.to, type: "transfer" }, p.evs, { viaInfrastructure: isInfra(p.from) || isInfra(p.to) }));
  }

  // ---- Funding edges -----------------------------------------------------------------------------------------------
  for (const f of funding) {
    nodeOf(f.funder, null);
    edges.push(
      finalizeEdge({ chain, from: f.funder, to: f.wallet, type: "funding" }, [{ signature: f.signature, blockTime: f.blockTime, asset: chain === "solana" ? SOL_MINT : EVM_NATIVE, amount: f.amountSol, direction: "forward", note: "" }], {
        viaInfrastructure: isInfra(f.funder),
      }),
    );
  }

  // ---- Shared counterparties (inference), never through infrastructure --------------------------------------------
  const fetched = new Set(kept.keys());
  const legs = new Map<string, Map<string, EvidenceRecord[]>>(); // cp -> wallet -> evidence
  for (const p of passingPairs) {
    for (const [w, cp] of [[p.from, p.to], [p.to, p.from]] as const) {
      // The shared party must be an independent third address: not shared infrastructure and not one of the traced wallets
      // (two neighbours of the root trivially 'share' the root, which is an artefact of the traversal, not evidence).
      if (!fetched.has(w) || fetched.has(cp) || isInfra(cp)) continue;
      const m = legs.get(cp) ?? legs.set(cp, new Map()).get(cp)!;
      (m.get(w) ?? m.set(w, []).get(w)!).push(...p.evs);
    }
  }
  const sharedPairs = new Map<string, { a: string; b: string; ev: EvidenceRecord[] }>(); // one edge per wallet pair, evidence from every shared counterparty
  for (const [cp, byWallet] of legs) {
    const ws = [...byWallet.keys()].sort();
    for (let i = 0; i < ws.length; i++) {
      for (let j = i + 1; j < ws.length; j++) {
        const [a, b] = canonicalEnds("shared_counterparty", ws[i]!, ws[j]!);
        const take = (w: string, direction: "from_leg" | "to_leg") =>
          [...(byWallet.get(w) ?? [])]
            .sort((x, y) => x.blockTime.localeCompare(y.blockTime))
            .slice(0, 3)
            .map((e): EvidenceRecord => ({ ...e, direction, note: cp }));
        const k = pairKey(a, b);
        if (!sharedPairs.has(k) && sharedPairs.size >= 100) continue; // hard cap on inferred pairs
        (sharedPairs.get(k) ?? sharedPairs.set(k, { a, b, ev: [] }).get(k)!).ev.push(...take(a, "from_leg"), ...take(b, "to_leg"));
      }
    }
  }
  for (const p of sharedPairs.values()) edges.push(finalizeEdge({ chain, from: p.a, to: p.b, type: "shared_counterparty" }, p.ev));

  // ---- Status ------------------------------------------------------------------------------------------------------
  const partialReasons: string[] = [];
  const fetchedCov = coverage.filter((c) => c.fetched);
  const incomplete = fetchedCov.filter((c) => !c.historyComplete);
  if (incomplete.length) partialReasons.push(`History is incomplete for ${incomplete.length} of ${fetchedCov.length} fetched wallet(s) (page limit, time window or rate limit). Relationships and the first-funding finding may be missing older activity.`);
  if (fetchedCov.some((c) => c.rateLimited)) partialReasons.push("The provider rate-limited at least one request.");
  if (errors.length) partialReasons.push(`${errors.length} provider request(s) failed.`);
  const STOP_TEXT: Record<string, string> = {
    "daily-budget": "The daily API budget was reached; remaining wallets were not traced.",
    "run-api-cap": "The per-run API-call cap was reached; remaining wallets were not traced.",
    "wallet-cap": "The wallet cap was reached; remaining wallets were not traced.",
    "branch-cap": "Some counterparties were not expanded because of the per-wallet branch cap.",
  };
  for (const s of stops) partialReasons.push(STOP_TEXT[s] ?? s);
  const status: TraceStatus = rootFailed ? "failed" : partialReasons.length ? "partial" : "complete";

  edges.sort((a, b) => b.confidence - a.confidence || b.evidenceCount - a.evidenceCount || a.from.localeCompare(b.from));
  return {
    chain,
    root,
    startedAt: started.toISOString(),
    finishedAt: now().toISOString(),
    limits,
    limitNotes: input.limitNotes ?? [],
    status,
    partialReasons,
    errors,
    apiCalls,
    walletsExpanded: expanded,
    nodes: [...nodes.values()].sort((a, b) => (a.hop ?? 99) - (b.hop ?? 99) || a.address.localeCompare(b.address)),
    edges,
    funding,
    coverage,
    hubs: [...hubSet].sort(),
    skipped,
  };
}

/**
 * Shared-token relationships between wallets whose trades are already stored (M2). Inference only:
 * requires at least `minShared` distinct non-quote tokens in common, and carries each side's first trade as evidence.
 */
export function sharedTokenEdges(
  chain: Chain,
  tradesByAddress: ReadonlyMap<string, readonly Trade[]>,
  opts: { minShared?: number; maxTokens?: number; maxPairs?: number } = {},
): RelationshipEdge[] {
  const minShared = opts.minShared ?? 2;
  const maxTokens = opts.maxTokens ?? 10;
  const maxPairs = opts.maxPairs ?? 50;
  const first = new Map<string, Map<string, Trade>>(); // address -> mint -> earliest trade
  for (const [addr, trades] of tradesByAddress) {
    const m = new Map<string, Trade>();
    for (const t of trades) {
      // Sharing a coin that is used as money says nothing about two wallets.
      if (isMoneyAsset(chain, t.tokenMint)) continue;
      const prev = m.get(t.tokenMint);
      if (!prev || t.blockTime < prev.blockTime) m.set(t.tokenMint, t);
    }
    first.set(addr, m);
  }
  const addrs = [...first.keys()].sort();
  const out: RelationshipEdge[] = [];
  for (let i = 0; i < addrs.length && out.length < maxPairs; i++) {
    for (let j = i + 1; j < addrs.length && out.length < maxPairs; j++) {
      const A = first.get(addrs[i]!)!;
      const B = first.get(addrs[j]!)!;
      const shared = [...A.keys()].filter((m) => B.has(m)).sort().slice(0, maxTokens);
      if (shared.length < minShared) continue;
      const [a, b] = canonicalEnds("shared_token", addrs[i]!, addrs[j]!);
      const ma = a === addrs[i] ? A : B;
      const mb = a === addrs[i] ? B : A;
      const ev: EvidenceRecord[] = [];
      for (const mint of shared) {
        const ta = ma.get(mint)!;
        const tb = mb.get(mint)!;
        ev.push({ signature: ta.signature, blockTime: ta.blockTime, asset: mint, amount: ta.tokenAmount, direction: "from_leg", note: mint });
        ev.push({ signature: tb.signature, blockTime: tb.blockTime, asset: mint, amount: tb.tokenAmount, direction: "to_leg", note: mint });
      }
      out.push(finalizeEdge({ chain, from: a, to: b, type: "shared_token" }, ev));
    }
  }
  return out;
}
