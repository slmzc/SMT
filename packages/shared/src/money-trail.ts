/**
 * Reading further along the money: backwards from buyers to find their main wallet (up to 3 steps), and forwards from a
 * wallet that stopped trading to find where it may have moved. Both spend provider calls from the daily budget.
 * Results are INFERENCE from transfers, never proof of one owner.
 */
import { leaseBudget } from "./budget";
import { FUNDING_RULE, serviceLikeSenders, traceMain } from "./funding-trail";
import { refreshWalletHistory, RefreshRefusedError } from "./history-service";
import { buildEntityIndex } from "./known-entities";
import type { TradeHistoryProvider, TransferHistoryProvider } from "./providers";
import type { RelationshipEdge } from "./relationships";
import type { WalletRepository } from "./repository";
import { utcDay } from "./trace-service";
import { resolveLimits, traceRelationships } from "./tracer";

/** An address in a money path that was read to follow it. */
export const TRAIL_SOURCE = "money-trail";
/** A wallet that received money from a wallet which then stopped trading. */
export const MOVED_SOURCE = "moved-from";
export const SUCCESSOR_TAG = "successor";

const SUCCESSOR_READS = 8;
const RECEIVERS_PER_WALLET = 4;
/** Money sent this long before the last trade can already be part of a move. */
const MOVE_OVERLAP_DAYS = 7;

export interface MoneyDeps {
  wallets: WalletRepository;
  provider: TradeHistoryProvider & TransferHistoryProvider;
  dailyCap: number;
  synthetic?: boolean;
  now?: () => Date;
}

/** Stored relationships around the buyers and the wallets that paid them, as far back as the trail may go. */
async function edgesBehind(wallets: WalletRepository, start: readonly string[], isService: (a: string) => boolean) {
  const edges = new Map<string, RelationshipEdge>();
  const seen = new Set<string>();
  let frontier = [...new Set(start)];
  for (let level = 0; level < FUNDING_RULE.maxSteps && frontier.length; level++) {
    const next = new Set<string>();
    for (let i = 0; i < Math.min(frontier.length, 150); i += 10) {
      await Promise.all(frontier.slice(i, i + 10).map(async (address) => {
        seen.add(address);
        for (const e of await wallets.listRelationships({ chain: "solana", address, limit: 100 })) {
          edges.set(`${e.type}|${e.from}|${e.to}`, e);
          if (e.directed && e.to === address && (e.totalSol ?? 0) >= FUNDING_RULE.minSol && !isService(e.from)) next.add(e.from);
        }
      }));
    }
    frontier = [...next].filter((a) => !seen.has(a));
  }
  return [...edges.values()];
}

/** Pass-through wallets whose own incoming money still has to be read before the trail can go further back. */
export async function moneyFrontier(wallets: WalletRepository, buyers: readonly { address: string; firstBuyAt: string }[], skip: ReadonlySet<string> = new Set()): Promise<string[]> {
  if (!buyers.length) return [];
  const entities = buildEntityIndex(await wallets.listKnownEntities("solana"));
  const isService = (a: string) => entities.has("solana", a);
  const edges = await edgesBehind(wallets, buyers.map((b) => b.address), isService);
  const hubs = serviceLikeSenders(edges);
  const read = new Set((await wallets.listDiscoveryEvents({ sources: [TRAIL_SOURCE], limit: 20000 })).filter((e) => e.event.metadata?.read).map((e) => e.address));
  const senders = [...new Set(edges.filter((e) => e.directed).map((e) => e.from))];
  const trades = new Set<string>();
  const saved = await wallets.lookupWallets("solana", senders.slice(0, 300));
  await Promise.all([...saved].map(async ([address, w]) => {
    if ((await wallets.listTrades(w.id, 1)).length) trades.add(address);
  }));
  const own = new Set(buyers.map((b) => b.address));
  const out = new Set<string>();
  for (const b of buyers) {
    const t = traceMain(b.address, edges, { before: b.firstBuyAt, isService, isRelay: (a) => !trades.has(a) }, hubs);
    if (!t || t.path.length - 1 >= FUNDING_RULE.maxSteps) continue;
    if (!trades.has(t.main) && !read.has(t.main) && !own.has(t.main) && !skip.has(t.main)) out.add(t.main);
  }
  return [...out].sort();
}

/**
 * Saves one address and reads its swaps and money transfers (2 provider calls). Returns false when today's budget is
 * used up, so the caller can stop instead of retrying.
 */
export async function readMoneyWallet(deps: MoneyDeps, address: string, reason: string): Promise<boolean> {
  const now = deps.now ?? (() => new Date());
  const day = utcDay(now());
  const lease = await leaseBudget(deps.wallets, { provider: deps.provider.id, day, calls: 2, dailyCap: deps.dailyCap });
  try {
    if (lease.granted < 2) return false;
    const base = { chain: "solana" as const, address, source: TRAIL_SOURCE, reason, isSynthetic: deps.synthetic ?? false, seenAt: now().toISOString() };
    await deps.wallets.ingestDiscovery({ ...base, dedupeKey: "seen" });
    const wallet = await deps.wallets.findWallet("solana", address);
    if (!wallet || wallet.status !== "active") return true;
    const count = (n: number) => lease.wallets(deps.wallets).addProviderUsage(deps.provider.id, day, n);
    await count(2);
    try {
      await refreshWalletHistory(deps.wallets, deps.provider, wallet, { maxPages: 1, now });
    } catch (e) {
      if (!(e instanceof RefreshRefusedError)) throw e;
    }
    const { limits, notes } = resolveLimits({ maxHops: 1, maxWallets: 1, maxPagesPerWallet: 1, maxApiCalls: 1, apiCallsAvailable: 1 });
    const entities = buildEntityIndex(await deps.wallets.listKnownEntities("solana"));
    const traced = await traceRelationships({ chain: "solana", root: address, provider: deps.provider, limits, limitNotes: notes, entities, isExcluded: async () => false, now });
    await deps.wallets.upsertRelationships(deps.synthetic ? traced.edges.map((e) => ({ ...e, isSynthetic: true })) : traced.edges);
    await deps.wallets.ingestDiscovery({ ...base, dedupeKey: "read", metadata: { read: true } });
    return true;
  } finally {
    await lease.release();
  }
}

export interface Successor {
  address: string;
  /** Wallets the money passed through on the way (empty = paid directly). */
  via: string[];
  /** What left the quiet wallet on the first step. */
  sol: number;
  at: string;
  /** false: the money is there but no trade has been seen yet. */
  traded: boolean;
}
export interface SuccessorResult { found: Successor[]; reads: number; stoppedReason: string | null }

function sentBy(from: string, edges: readonly RelationshipEdge[], since: number, isService: (a: string) => boolean) {
  const out = new Map<string, { to: string; sol: number; at: string }>();
  for (const e of edges) {
    if (!e.directed || e.from !== from || e.to === from || e.viaInfrastructure || (e.type !== "funding" && e.type !== "transfer")) continue;
    if ((e.totalSol ?? 0) < FUNDING_RULE.minSol || Date.parse(e.lastSeen) < since || isService(e.to)) continue;
    const first = new Date(Math.max(Date.parse(e.firstSeen), since)).toISOString();
    if ((out.get(e.to)?.sol ?? 0) < e.totalSol!) out.set(e.to, { to: e.to, sol: e.totalSol!, at: first });
  }
  return [...out.values()].sort((a, b) => b.sol - a.sol || a.to.localeCompare(b.to)).slice(0, RECEIVERS_PER_WALLET);
}

/**
 * Where did a wallet's money go around the time it stopped? Follows SOL forwards through pass-through wallets (up to
 * 3 steps). A receiver that trades, or holds the money without passing it on, is saved as a likely successor and
 * followed.
 */
export async function findSuccessors(deps: MoneyDeps, address: string): Promise<SuccessorResult> {
  const now = deps.now ?? (() => new Date());
  const result: SuccessorResult = { found: [], reads: 0, stoppedReason: null };
  const budget = "Provider budget for today is used up.";
  if (!(await readMoneyWallet(deps, address, "Checked where its money went"))) return { ...result, stoppedReason: budget };
  result.reads++;
  const wallet = await deps.wallets.findWallet("solana", address);
  if (!wallet) return result;
  const lastTrade = (await deps.wallets.listTrades(wallet.id, 5000)).map((t) => Date.parse(t.blockTime)).reduce((a, b) => Math.max(a, b), 0);
  const since = (lastTrade || now().getTime() - 30 * 86_400_000) - MOVE_OVERLAP_DAYS * 86_400_000;
  const entities = buildEntityIndex(await deps.wallets.listKnownEntities("solana"));
  const edgesOf = (a: string) => deps.wallets.listRelationships({ chain: "solana", address: a, limit: 100 });
  const isService = (a: string) => entities.has("solana", a);

  const visited = new Set([address]);
  const queue = sentBy(address, await edgesOf(address), since, isService).map((s) => ({ ...s, via: [] as string[], first: s }));
  while (queue.length) {
    const item = queue.shift()!;
    if (visited.has(item.to)) continue;
    visited.add(item.to);
    if (result.reads >= SUCCESSOR_READS) {
      result.stoppedReason = "Stopped after the wallet limit; run it again to look further.";
      break;
    }
    if (!(await readMoneyWallet(deps, item.to, "Received money from a wallet being traced"))) {
      result.stoppedReason = budget;
      break;
    }
    result.reads++;
    const w = await deps.wallets.findWallet("solana", item.to);
    if (!w || w.status !== "active") continue;
    const traded = (await deps.wallets.listTrades(w.id, 5000)).some((t) => Date.parse(t.blockTime) >= Date.parse(item.at));
    const onward = traded ? [] : sentBy(item.to, await edgesOf(item.to), Date.parse(item.at), isService).filter((n) => !visited.has(n.to));
    if (onward.length) {
      if (item.via.length + 1 < FUNDING_RULE.maxSteps) queue.push(...onward.map((n) => ({ ...n, via: [...item.via, item.to], first: item.first })));
      continue;
    }
    const s: Successor = { address: item.to, via: item.via, sol: item.first.sol, at: item.first.at, traded };
    await deps.wallets.ingestDiscovery({
      chain: "solana", address: item.to, source: MOVED_SOURCE, isSynthetic: deps.synthetic ?? false, seenAt: now().toISOString(),
      reason: `Received money from ${address.slice(0, 4)}…${address.slice(-4)}, which may have moved here (inferred)`,
      dedupeKey: `moved:${address}`, metadata: { from: address, via: s.via, sol: s.sol, at: s.at, traded },
    });
    await deps.wallets.addTag(w.id, SUCCESSOR_TAG, "auto");
    await deps.wallets.setFlags(w.id, { isMonitored: true });
    result.found.push(s);
  }
  return result;
}
