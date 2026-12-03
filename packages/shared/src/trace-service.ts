import { buildEntityIndex } from "./known-entities";
import type { TransferHistoryProvider } from "./providers";
import type { WalletRepository } from "./repository";
import { chainTraceDefaults, sharedTokenEdges, resolveLimits, traceRelationships, type TraceLimits, type TraceResult } from "./tracer";
import type { RelationshipEdge } from "./relationships";
import type { Trade } from "./analytics";
import type { WalletDetail } from "./types";

export class TraceRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TraceRefusedError";
  }
}

export const TRACE_COOLDOWN_MS = 5 * 60_000;
export const utcDay = (d: Date) => d.toISOString().slice(0, 10);

export interface TraceSummary {
  result: TraceResult;
  edgesSaved: number;
  evidenceAdded: number;
  sharedTokenEdges: number;
  dailyUsed: number;
  dailyCap: number;
}

/**
 * Guarded entry point used by the UI. Enforces (server-side): chain support, excluded wallets, per-wallet cooldown,
 * the daily API hard cap and hop/candidate limits; then persists edges + evidence idempotently and writes an audit record.
 */
export async function runTrace(
  repo: WalletRepository,
  provider: TransferHistoryProvider,
  wallet: Pick<WalletDetail, "id" | "chain" | "address" | "status">,
  opts: { limits?: Partial<TraceLimits>; dailyCap: number; actor?: string; now?: () => Date },
): Promise<TraceSummary> {
  const now = opts.now ?? (() => new Date());
  const actor = opts.actor ?? "user";
  if (!(provider.chains ?? ["solana"]).includes(wallet.chain)) throw new TraceRefusedError(`Relationship tracing is not available from this provider for a ${wallet.chain} wallet.`);
  if (wallet.status === "excluded") throw new TraceRefusedError("Excluded wallets are not traced. Change its status first.");

  const [lastRun] = await repo.listTraceRuns({ walletId: wallet.id, limit: 1 });
  if (lastRun && now().getTime() - Date.parse(lastRun.finishedAt) < TRACE_COOLDOWN_MS) {
    const wait = Math.ceil((TRACE_COOLDOWN_MS - (now().getTime() - Date.parse(lastRun.finishedAt))) / 1000);
    throw new TraceRefusedError(`This wallet was traced moments ago. Wait ${wait}s before tracing again (cooldown prevents repeated scans).`);
  }

  const day = utcDay(now());
  const used = await repo.getProviderUsage(provider.id, day);
  const remaining = Math.max(0, opts.dailyCap - used);
  if (remaining <= 0) throw new TraceRefusedError(`Daily API budget reached (${used}/${opts.dailyCap} calls today, UTC). Tracing resumes tomorrow or raise SMIA_DAILY_API_CAP.`);

  const { limits, notes } = resolveLimits({ ...chainTraceDefaults(wallet.chain), ...opts.limits, apiCallsAvailable: remaining });
  const entities = buildEntityIndex(await repo.listKnownEntities(wallet.chain));
  const excludedCache = new Map<string, boolean>();
  const isExcluded = async (address: string) => {
    if (excludedCache.has(address)) return excludedCache.get(address)!;
    const w = await repo.findWallet(wallet.chain, address);
    const v = w?.status === "excluded";
    excludedCache.set(address, v);
    return v;
  };

  const result = await traceRelationships({ chain: wallet.chain, root: wallet.address, provider, limits, limitNotes: notes, entities, isExcluded, now });

  // Shared-token inference between traced wallets that already have stored trades (M2). Bounded by the wallet cap.
  const tradesByAddress = new Map<string, readonly Trade[]>();
  for (const n of result.nodes) {
    if (!n.expanded) continue;
    const w = await repo.findWallet(wallet.chain, n.address);
    if (!w) continue;
    const t = await repo.listTrades(w.id, 2000);
    if (t.length) tradesByAddress.set(n.address, t);
  }
  const tokenEdges: RelationshipEdge[] = sharedTokenEdges(wallet.chain, tradesByAddress);
  result.edges.push(...tokenEdges);

  const saved = await repo.upsertRelationships(result.edges);
  const dailyUsed = await repo.addProviderUsage(provider.id, day, result.apiCalls);
  await repo.recordTraceRun({
    walletId: wallet.id,
    chain: wallet.chain,
    rootAddress: wallet.address,
    startedAt: result.startedAt,
    finishedAt: result.finishedAt,
    status: result.status,
    actor,
    limits: { ...result.limits, notes: result.limitNotes },
    stats: {
      apiCalls: result.apiCalls,
      walletsExpanded: result.walletsExpanded,
      edges: result.edges.length,
      evidenceAdded: saved.evidenceAdded,
      hubs: result.hubs.length,
      funding: result.funding,
      coverage: result.coverage,
      limitNotes: result.limitNotes,
      skipped: result.skipped,
    },
    partialReasons: result.partialReasons,
    errors: result.errors,
  });
  return { result, edgesSaved: saved.edgesSaved, evidenceAdded: saved.evidenceAdded, sharedTokenEdges: tokenEdges.length, dailyUsed, dailyCap: opts.dailyCap };
}
