import { computePortfolio, type Position, type Trade } from "./analytics";
import { leaseBudget } from "./budget";
import { extractEarlyBuyerObservations, type EarlyBuyerRepository } from "./early-buyers";
import { RefreshRefusedError, MAX_STORED_TRADES, refreshWalletHistory } from "./history-service";
import { buildEntityIndex } from "./known-entities";
import { DEV_SOURCE, DEV_TAG, detectCreator, devRecords, type TokenCreator } from "./token-dev";
import type { RawHistoryPage, TradeHistoryProvider, TransferHistoryProvider } from "./providers";
import type { WalletRepository } from "./repository";
import { normalizeTokenBuyers } from "./token-scan";
import { resolveLimits, traceRelationships } from "./tracer";
import { utcDay } from "./trace-service";

/**
 * One-button token analysis: early buyers (oldest-first), then each buyer's own history, which gives
 * a result per token and the money links between wallets. A "winner" is a past realized result under the rule below,
 * calculated from partial public data. It says nothing about future results or about who owns a wallet.
 */
export const WINNER_RULE = { minRoiPct: 50, minSol: 0.5, minUsd: 50, minNative: 0.02 } as const;
export const WINNER_SOURCE = "token-winner";

export type TokenVerdict = "winner" | "gain" | "loss" | "holding" | "unknown";

export interface TokenResult {
  mint: string;
  verdict: TokenVerdict;
  buys: number;
  sells: number;
  /** Realized result in SOL / USD (never mixed). null = no matched buy and sell in that currency. */
  pnlSol: number | null;
  pnlUsd: number | null;
  /** Realized result in an EVM chain's own coin; absent when the token was not traded for it. */
  pnlNative?: number;
  roiPct: number | null;
}

export function judgePosition(p: Position): TokenResult {
  const parts = (["SOL", "USD", "NATIVE"] as const).map((k) => ({ k, ...p.realized[k] })).filter((r) => r.cost > 0);
  const pnlOf = (k: "SOL" | "USD" | "NATIVE") => parts.find((r) => r.k === k)?.pnl ?? null;
  const roi = parts.length ? Math.max(...parts.map((r) => (r.pnl / r.cost) * 100)) : null;
  let verdict: TokenVerdict;
  if (!parts.length) verdict = p.openCostBasis.SOL > 0 || p.openCostBasis.USD > 0 || p.openCostBasis.NATIVE > 0 ? "holding" : "unknown";
  else if (parts.every((r) => r.pnl < 0)) verdict = "loss";
  else if (parts.some((r) => r.pnl < 0) || parts.every((r) => r.pnl === 0)) verdict = "unknown";
  else {
    const big = parts.some((r) => (r.pnl / r.cost) * 100 >= WINNER_RULE.minRoiPct && r.pnl >= { SOL: WINNER_RULE.minSol, USD: WINNER_RULE.minUsd, NATIVE: WINNER_RULE.minNative }[r.k]);
    verdict = big ? "winner" : "gain";
  }
  return { mint: p.tokenMint, verdict, buys: p.buys, sells: p.sells, pnlSol: pnlOf("SOL"), pnlUsd: pnlOf("USD"), ...(pnlOf("NATIVE") === null ? {} : { pnlNative: pnlOf("NATIVE")! }), roiPct: roi };
}

export const tokenResults = (trades: readonly Trade[]): TokenResult[] => computePortfolio(trades).positions.map(judgePosition);

export interface TokenAnalysisProvider extends TradeHistoryProvider, TransferHistoryProvider {
  /** Oldest transactions of a token mint first. */
  fetchTokenEarliestHistory(mint: string, opts: { maxPages: number }): Promise<RawHistoryPage>;
}

export interface TokenAnalysisDeps {
  wallets: WalletRepository;
  earlyBuyers: EarlyBuyerRepository;
  provider: TokenAnalysisProvider;
  /** Optional scoring / lifecycle evaluation of an analyzed wallet. */
  evaluate?: (walletId: string) => Promise<unknown>;
}

export interface TokenAnalysisInput {
  tokenId: string;
  mint: string;
  symbol: string | null;
  topN: number;
  dailyCap: number;
  synthetic: boolean;
  now?: () => Date;
}

export class TokenAnalysisRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TokenAnalysisRefusedError";
  }
}

const EARLY_PAGES = 5;
export const HISTORY_PAGES = 3;
export const TRANSFER_PAGES = 2;
const ANALYSIS_FRESH_MS = 24 * 3_600_000;

async function lease(deps: TokenAnalysisDeps, input: TokenAnalysisInput, calls: number) {
  const day = utcDay((input.now ?? (() => new Date()))());
  const l = await leaseBudget(deps.wallets, { provider: deps.provider.id, day, calls, dailyCap: input.dailyCap });
  if (l.granted === 0) {
    await l.release();
    throw new TokenAnalysisRefusedError("Today's provider budget is used up. Try again after 05:30 am (Sri Lanka time) or raise the cap in Settings.");
  }
  return { granted: l.granted, release: () => l.release(), count: (n: number) => l.wallets(deps.wallets).addProviderUsage(deps.provider.id, day, n) };
}

export async function findEarlyBuyers(deps: TokenAnalysisDeps, input: TokenAnalysisInput) {
  const now = input.now ?? (() => new Date());
  const l = await lease(deps, input, EARLY_PAGES);
  let raw: RawHistoryPage;
  try {
    raw = await deps.provider.fetchTokenEarliestHistory(input.mint, { maxPages: l.granted });
    await l.count(raw.pagesFetched);
  } catch (e) {
    await l.count(1);
    throw e;
  } finally {
    await l.release();
  }
  const norm = normalizeTokenBuyers(raw.transactions, input.mint);
  // Trust "from launch" only if the provider really returned oldest first.
  const times = raw.transactions.map((t) => Number((t as { timestamp?: unknown }).timestamp)).filter(Number.isFinite);
  const oldestFirst = times.length < 2 || times[0]! <= times[times.length - 1]!;
  const launchReached = oldestFirst && !(raw.rateLimited && raw.pagesFetched === 0);
  const entities = buildEntityIndex(await deps.wallets.listKnownEntities("solana"));
  const res = extractEarlyBuyerObservations(norm.events, {
    tokenId: input.tokenId, mint: input.mint, provider: deps.provider.id, launchReached, entities,
    settings: { topN: input.topN }, observedAt: now().toISOString(),
  });
  await deps.earlyBuyers.upsertMany(res.observations);
  await deps.earlyBuyers.reconcile(input.tokenId, { settings: { topN: input.topN }, firstActivityAt: res.firstActivityAt, launchReached });
  // The creator is read from the same first transactions: no extra provider call.
  const found = detectCreator(raw.transactions, input.mint, { launchReached });
  const creator = found && !entities.has("solana", found.address) ? found : null;
  if (creator) await saveCreator(deps, input, creator, norm.events);
  const buyers = await deps.earlyBuyers.listForToken(input.tokenId, { limit: input.topN });
  for (const b of buyers) {
    const { walletId } = await deps.wallets.ingestDiscovery({
      chain: "solana", address: b.walletAddress, source: "early-buyers", isSynthetic: input.synthetic,
      reason: `Buyer #${b.rank} of ${input.symbol ?? input.mint}${b.launchReached ? "" : " (earliest observed)"}`,
      dedupeKey: `eb:${input.mint}:${b.walletAddress}`, seenAt: b.firstBuyAt,
      metadata: { mint: input.mint, rank: b.rank, signature: b.signature },
    });
    // Keep the buyer's trades of this token seen here: their later history may be too long to reach back to the buy.
    const seen = norm.events.filter((e) => e.wallet === b.walletAddress).map(({ wallet: _wallet, ...t }) => t);
    if (seen.length) await deps.wallets.upsertTrades(walletId, seen);
    // A buyer read recently for another token is not fetched again, so judge what is already stored now.
    const status = (await deps.wallets.findWallet("solana", b.walletAddress))?.status;
    if (status === "active") await recordWinners(deps, input, walletId, b.walletAddress);
  }
  return {
    buyers: buyers.length, transactions: raw.transactions.length, parsed: norm.parsed, unparsed: norm.unparsed,
    unparsedReasons: norm.unparsedReasons, launchReached, rateLimited: raw.rateLimited, creator,
  };
}

async function saveCreator(deps: TokenAnalysisDeps, input: TokenAnalysisInput, creator: TokenCreator, events: ReturnType<typeof normalizeTokenBuyers>["events"]) {
  const { walletId } = await deps.wallets.ingestDiscovery({
    chain: "solana", address: creator.address, source: DEV_SOURCE, isSynthetic: input.synthetic,
    reason: `Likely creator of ${input.symbol ?? input.mint} (inferred from its first transaction)`,
    dedupeKey: `dev:${input.mint}`, seenAt: creator.at,
    metadata: { mint: input.mint, signature: creator.signature, createdAt: creator.at, basis: creator.basis },
  });
  const wallet = await deps.wallets.findWallet("solana", creator.address);
  if (wallet?.status !== "active") return;
  await deps.wallets.addTag(walletId, DEV_TAG, "auto");
  const seen = events.filter((e) => e.wallet === creator.address).map(({ wallet: _wallet, ...t }) => t);
  if (seen.length) await deps.wallets.upsertTrades(walletId, seen);
}

/** The stored creator of one token, if one was identified. */
export async function storedCreator(wallets: WalletRepository, mint: string) {
  return devRecords(await wallets.listDiscoveryEvents({ sources: [DEV_SOURCE], limit: 2000 })).find((d) => d.mint === mint) ?? null;
}

/** Buyers whose history has not been read in the last 24 hours, in rank order. */
export async function pendingBuyers(deps: TokenAnalysisDeps, input: TokenAnalysisInput, skip: ReadonlySet<string> = new Set()) {
  const now = (input.now ?? (() => new Date()))().getTime();
  const buyers = await deps.earlyBuyers.listForToken(input.tokenId, { limit: input.topN });
  const out: string[] = [];
  // The creator is read first, then the buyers in rank order.
  const dev = await storedCreator(deps.wallets, input.mint);
  for (const address of new Set([...(dev ? [dev.address] : []), ...buyers.map((b) => b.walletAddress)])) {
    if (skip.has(address)) continue;
    const w = await deps.wallets.findWallet("solana", address);
    if (!w || w.status === "excluded" || w.status === "archived") continue;
    const last = w.metricsSnapshots.find((s) => s.source === deps.provider.id);
    if (!last || now - Date.parse(last.capturedAt) > ANALYSIS_FRESH_MS) out.push(address);
  }
  return out;
}

/** Saves a record for every large realized gain found in the wallet's stored trades. Safe to repeat. */
async function recordWinners(deps: TokenAnalysisDeps, input: TokenAnalysisInput, walletId: string, address: string) {
  const now = input.now ?? (() => new Date());
  const won = tokenResults(await deps.wallets.listTrades(walletId, MAX_STORED_TRADES)).filter((r) => r.verdict === "winner");
  for (const r of won) {
    await deps.wallets.ingestDiscovery({
      chain: "solana", address, source: WINNER_SOURCE, isSynthetic: input.synthetic,
      reason: `Realized +${Math.round(r.roiPct ?? 0)}% on a token (calculated from loaded history)`,
      dedupeKey: `win:${r.mint}:${address}`, seenAt: now().toISOString(),
      metadata: { mint: r.mint, roiPct: r.roiPct, pnlSol: r.pnlSol, pnlUsd: r.pnlUsd },
    });
  }
  if (won.length) await deps.wallets.addTag(walletId, "token-winner", "auto");
  return won.length;
}

/** History, money links, winner records and score for one buyer. */
export async function analyzeBuyer(deps: TokenAnalysisDeps, input: TokenAnalysisInput, address: string) {
  const now = input.now ?? (() => new Date());
  const wallet = await deps.wallets.findWallet("solana", address);
  if (!wallet) return { winners: 0, links: 0 };
  const l = await lease(deps, input, HISTORY_PAGES + TRANSFER_PAGES);
  let links = 0;
  try {
    const historyPages = Math.min(HISTORY_PAGES, l.granted);
    try {
      const r = await refreshWalletHistory(deps.wallets, deps.provider, wallet, { maxPages: historyPages, now });
      await l.count(r.pagesFetched);
    } catch (e) {
      if (!(e instanceof RefreshRefusedError)) {
        await l.count(1);
        throw e;
      }
    }
    const transferPages = Math.min(TRANSFER_PAGES, l.granted - historyPages);
    if (transferPages > 0) {
      const { limits, notes } = resolveLimits({ maxHops: 1, maxWallets: 1, maxPagesPerWallet: transferPages, maxApiCalls: transferPages, apiCallsAvailable: transferPages });
      const entities = buildEntityIndex(await deps.wallets.listKnownEntities("solana"));
      const traced = await traceRelationships({ chain: "solana", root: address, provider: deps.provider, limits, limitNotes: notes, entities, isExcluded: async () => false, now });
      await l.count(traced.apiCalls);
      const edges = input.synthetic ? traced.edges.map((e) => ({ ...e, isSynthetic: true })) : traced.edges;
      links = (await deps.wallets.upsertRelationships(edges)).edgesSaved;
    }
  } finally {
    await l.release();
  }
  const winners = await recordWinners(deps, input, wallet.id, address);
  await deps.evaluate?.(wallet.id).catch(() => null);
  return { winners, links };
}
