import { computePortfolio, type PortfolioMetrics } from "./analytics";
import { normalizeHeliusBatch } from "./helius-normalize";
import type { TradeHistoryProvider } from "./providers";
import type { WalletRepository } from "./repository";
import type { WalletDetail } from "./types";

export type RefreshRefusalReason = "unsupported_chain" | "cooldown";

export class RefreshRefusedError extends Error {
  constructor(
    message: string,
    public readonly reason: RefreshRefusalReason = "cooldown",
  ) {
    super(message);
    this.name = "RefreshRefusedError";
  }
}

export const REFRESH_COOLDOWN_MS = 60_000;
export const MAX_STORED_TRADES = 5000;

export interface RefreshSummary {
  transactionsFetched: number;
  pagesFetched: number;
  tradesInserted: number;
  historyComplete: boolean;
  rateLimited: boolean;
  unparsed: number;
  metrics: PortfolioMetrics;
}

/**
 * Fetch -> normalize -> persist trades -> compute metrics -> store a snapshot WITH coverage.
 * Budget controls are enforced here (server-side): page cap and per-wallet cooldown.
 */
export async function refreshWalletHistory(
  repo: WalletRepository,
  provider: TradeHistoryProvider,
  wallet: Pick<WalletDetail, "id" | "chain" | "address" | "metricsSnapshots">,
  opts: { maxPages: number; now?: () => Date },
): Promise<RefreshSummary> {
  const now = opts.now ?? (() => new Date());
  if (!(provider.chains ?? ["solana"]).includes(wallet.chain)) throw new RefreshRefusedError(`Trade history is not supported by this provider for this wallet (wallet is on ${wallet.chain}).`, "unsupported_chain");
  const last = wallet.metricsSnapshots.find((s) => s.source === provider.id);
  if (last && now().getTime() - Date.parse(last.capturedAt) < REFRESH_COOLDOWN_MS) {
    throw new RefreshRefusedError("This wallet was refreshed less than a minute ago. Wait a moment before refreshing again.", "cooldown");
  }
  const maxPages = Math.min(Math.max(1, Math.floor(opts.maxPages)), 20);

  const raw = await provider.fetchSwapHistory(wallet.address, { maxPages });
  const norm = provider.normalize ? provider.normalize(raw.transactions, wallet.address) : normalizeHeliusBatch(raw.transactions, wallet.address);
  const { inserted } = await repo.upsertTrades(wallet.id, norm.trades);
  const all = await repo.listTrades(wallet.id, MAX_STORED_TRADES);
  const { metrics } = computePortfolio(all);
  const historyComplete = raw.reachedEnd && !raw.rateLimited;

  const notes = [...metrics.coverage.notes];
  if (!historyComplete) {
    notes.unshift(
      raw.rateLimited
        ? "The provider rate-limited the request; history is partial. PnL and win rate may be incomplete."
        : `Only the most recent ${raw.pagesFetched} page(s) of history were fetched (limit ${maxPages}); older activity may exist. PnL and win rate may be incomplete.`,
    );
  }
  if (norm.unparsed > 0) notes.push(`${norm.unparsed} swap(s) could not be interpreted and are not included (${Object.entries(norm.unparsedReasons).map(([k, v]) => `${k}: ${v}`).join("; ")}).`);

  await repo.recordMetricsSnapshot(wallet.id, {
    capturedAt: now().toISOString(),
    source: provider.id,
    metrics: metrics as unknown as Record<string, unknown>,
    coverage: {
      historyComplete,
      pagesFetched: raw.pagesFetched,
      maxPages,
      rateLimited: raw.rateLimited,
      transactionsFetched: raw.transactions.length,
      parsed: norm.parsed,
      ignored: norm.ignored,
      unparsed: norm.unparsed,
      unparsedReasons: norm.unparsedReasons,
      notes,
    },
  });

  return {
    transactionsFetched: raw.transactions.length,
    pagesFetched: raw.pagesFetched,
    tradesInserted: inserted,
    historyComplete,
    rateLimited: raw.rateLimited,
    unparsed: norm.unparsed,
    metrics,
  };
}
