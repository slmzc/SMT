/**
 * M2 trade analytics — pure, deterministic functions (same input => same output).
 *
 * METHOD (documented in docs/metrics.md):
 *  - Cost basis: FIFO lots, tracked separately per quote currency (SOL, USD-stablecoin).
 *  - Realized PnL only from sells that can be matched to buys inside the fetched history.
 *    Sells without a matching buy (tokens received by transfer, bought before the fetched window,
 *    or via an unparsed route) are COUNTED AS UNMATCHED and excluded — never guessed.
 *  - Token-for-token swaps have no SOL/USD price: they move balances but are "unpriced" and excluded from PnL.
 *  - Unrealized PnL is NOT computed (needs live prices; arrives with M7). Open positions show cost basis.
 *  - All values are ESTIMATES from provider data: floating point, no fees/slippage/priority-fee accounting.
 */

export const SOL_MINT = "So11111111111111111111111111111111111111112";
/** The chain's own coin as a transfer asset: SOL's mint on Solana, "native" on EVM chains. */
export const isNativeAsset = (asset: string) => asset === SOL_MINT || asset === "native";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDT_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";

/** NATIVE = the coin of an EVM wallet's own chain (ETH or BNB); never summed with SOL. */
export type QuoteKind = "SOL" | "USD" | "NATIVE" | "OTHER";
export type PricedKind = Exclude<QuoteKind, "OTHER">;

export function quoteKindOf(mint: string): Exclude<QuoteKind, "NATIVE"> {
  if (mint === SOL_MINT) return "SOL";
  if (mint === USDC_MINT || mint === USDT_MINT) return "USD";
  return "OTHER";
}

export interface Trade {
  signature: string;
  blockTime: string; // ISO
  source: string; // DEX / aggregator label from the provider
  side: "buy" | "sell";
  tokenMint: string;
  tokenAmount: number; // decimal-adjusted
  /** The other leg of the swap. */
  quoteMint: string;
  quoteAmount: number;
  quoteKind: QuoteKind;
}

export interface Position {
  tokenMint: string;
  status: "open" | "closed";
  /** Net balance change from fetched trades. Can understate/overstate if history is incomplete. */
  netQuantity: number;
  buys: number;
  sells: number;
  unpricedTrades: number;
  firstTradeAt: string;
  lastTradeAt: string;
  openCostBasis: Record<PricedKind, number>;
  realized: Record<PricedKind, { pnl: number; cost: number; proceeds: number }>;
  unmatchedSellQuantity: number;
  /** Balance went negative: tokens came from outside the fetched history. */
  balanceInferredFromOutsideHistory: boolean;
}

export interface PortfolioMetrics {
  trades: { total: number; buys: number; sells: number; priced: number; unpriced: number; tokens: number };
  activity: { firstTradeAt: string | null; lastTradeAt: string | null; activeDays: number; spanDays: number | null };
  realized: Record<PricedKind, { pnl: number; costMatched: number; proceedsMatched: number; roiPct: number | null; results: number; wins: number }>;
  winRate: { value: number | null; wins: number; results: number; reason: string | null };
  avgHoldingHours: number | null;
  /** Largest peak-to-trough fall of cumulative REALIZED SOL PnL (an estimate; ignores unrealized moves). */
  realizedDrawdownSol: number | null;
  /** Largest open position as a share of total open SOL cost basis. */
  topPositionShare: number | null;
  sample: { sufficient: boolean; minSample: number; results: number };
  coverage: {
    unmatchedSells: number;
    unmatchedTokens: number;
    negativeBalanceTokens: number;
    notes: string[];
  };
}

export const MIN_SAMPLE = 10;
const EPS = 1e-9;

interface Lot {
  qty: number;
  unitCost: number;
  at: number;
}
interface Acc {
  pos: Position;
  lots: Record<PricedKind, Lot[]>;
  results: Record<PricedKind, number>; // realized pnl per bucket, only if matched sells exist
  hasResult: Record<PricedKind, boolean>;
}

const emptyKind = () => ({ pnl: 0, cost: 0, proceeds: 0 });

export function computePortfolio(
  input: readonly Trade[],
  opts: { minSample?: number } = {},
): { positions: Position[]; metrics: PortfolioMetrics } {
  const minSample = opts.minSample ?? MIN_SAMPLE;
  const trades = [...input].sort((a, b) => a.blockTime.localeCompare(b.blockTime) || a.signature.localeCompare(b.signature));
  const accs = new Map<string, Acc>();
  const days = new Set<string>();
  const cum = { SOL: 0 };
  let peak = 0;
  let drawdown = 0;
  let holdWeighted = 0;
  let holdQty = 0;
  let unmatchedSells = 0;
  let buys = 0;
  let sells = 0;
  let unpriced = 0;

  for (const t of trades) {
    if (!(t.tokenAmount > 0) || !(t.quoteAmount > 0)) continue; // malformed rows never reach the maths
    let a = accs.get(t.tokenMint);
    if (!a) {
      a = {
        pos: {
          tokenMint: t.tokenMint, status: "open", netQuantity: 0, buys: 0, sells: 0, unpricedTrades: 0,
          firstTradeAt: t.blockTime, lastTradeAt: t.blockTime,
          openCostBasis: { SOL: 0, USD: 0, NATIVE: 0 }, realized: { SOL: emptyKind(), USD: emptyKind(), NATIVE: emptyKind() },
          unmatchedSellQuantity: 0, balanceInferredFromOutsideHistory: false,
        },
        lots: { SOL: [], USD: [], NATIVE: [] },
        results: { SOL: 0, USD: 0, NATIVE: 0 },
        hasResult: { SOL: false, USD: false, NATIVE: false },
      };
      accs.set(t.tokenMint, a);
    }
    const p = a.pos;
    p.lastTradeAt = t.blockTime;
    days.add(t.blockTime.slice(0, 10));
    const at = Date.parse(t.blockTime);
    const k = t.quoteKind;

    if (t.side === "buy") {
      buys++;
      p.buys++;
      p.netQuantity += t.tokenAmount;
      if (k === "OTHER") {
        unpriced++;
        p.unpricedTrades++;
      } else {
        a.lots[k].push({ qty: t.tokenAmount, unitCost: t.quoteAmount / t.tokenAmount, at });
      }
    } else {
      sells++;
      p.sells++;
      p.netQuantity -= t.tokenAmount;
      if (k === "OTHER") {
        unpriced++;
        p.unpricedTrades++;
        continue;
      }
      const unitProceeds = t.quoteAmount / t.tokenAmount;
      let remaining = t.tokenAmount;
      const lots = a.lots[k];
      while (remaining > EPS * t.tokenAmount && lots.length > 0) {
        const lot = lots[0]!;
        const q = Math.min(lot.qty, remaining);
        const cost = q * lot.unitCost;
        const proceeds = q * unitProceeds;
        p.realized[k].cost += cost;
        p.realized[k].proceeds += proceeds;
        p.realized[k].pnl += proceeds - cost;
        a.results[k] += proceeds - cost;
        a.hasResult[k] = true;
        holdWeighted += q * Math.max(0, at - lot.at) / 3_600_000;
        holdQty += q;
        if (k === "SOL") {
          cum.SOL += proceeds - cost;
          peak = Math.max(peak, cum.SOL);
          drawdown = Math.max(drawdown, peak - cum.SOL);
        }
        lot.qty -= q;
        remaining -= q;
        if (lot.qty <= EPS * q) lots.shift();
      }
      if (remaining > EPS * t.tokenAmount) {
        unmatchedSells++;
        p.unmatchedSellQuantity += remaining;
      }
    }
  }

  const positions: Position[] = [];
  let tokensWithUnmatched = 0;
  let negativeBalance = 0;
  const realized = {
    SOL: { pnl: 0, costMatched: 0, proceedsMatched: 0, roiPct: null as number | null, results: 0, wins: 0 },
    USD: { pnl: 0, costMatched: 0, proceedsMatched: 0, roiPct: null as number | null, results: 0, wins: 0 },
    NATIVE: { pnl: 0, costMatched: 0, proceedsMatched: 0, roiPct: null as number | null, results: 0, wins: 0 },
  };
  for (const a of accs.values()) {
    const p = a.pos;
    if (p.netQuantity < -EPS) {
      p.balanceInferredFromOutsideHistory = true;
      negativeBalance++;
    }
    if (p.unmatchedSellQuantity > 0) tokensWithUnmatched++;
    p.status = p.netQuantity > EPS ? "open" : "closed";
    for (const k of ["SOL", "USD", "NATIVE"] as const) {
      p.openCostBasis[k] = p.status === "open" ? a.lots[k].reduce((s, l) => s + l.qty * l.unitCost, 0) : 0;
      realized[k].pnl += p.realized[k].pnl;
      realized[k].costMatched += p.realized[k].cost;
      realized[k].proceedsMatched += p.realized[k].proceeds;
      if (a.hasResult[k]) {
        realized[k].results++;
        if (a.results[k] > 0) realized[k].wins++;
      }
    }
    positions.push(p);
  }
  for (const k of ["SOL", "USD", "NATIVE"] as const) {
    realized[k].roiPct = realized[k].costMatched > 0 ? (realized[k].pnl / realized[k].costMatched) * 100 : null;
  }
  positions.sort((a, b) => b.lastTradeAt.localeCompare(a.lastTradeAt) || a.tokenMint.localeCompare(b.tokenMint));

  const results = realized.SOL.results + realized.USD.results + realized.NATIVE.results;
  const wins = realized.SOL.wins + realized.USD.wins + realized.NATIVE.wins;
  const sufficient = results >= minSample;
  const totalOpenSol = positions.reduce((s, p) => s + p.openCostBasis.SOL, 0);
  const topOpen = positions.reduce((m, p) => Math.max(m, p.openCostBasis.SOL), 0);
  const first = trades[0]?.blockTime ?? null;
  const last = trades[trades.length - 1]?.blockTime ?? null;
  const spanDays = first && last ? Math.max(1, Math.ceil((Date.parse(last) - Date.parse(first)) / 86_400_000)) : null;

  const notes: string[] = [];
  if (unpriced > 0) notes.push(`${unpriced} token-for-token trade(s) have no SOL/USD price and are excluded from PnL.`);
  if (unmatchedSells > 0) notes.push(`${unmatchedSells} sell(s) had no matching buy in the fetched history (bought earlier, transferred in, or via an unparsed route) and are excluded from realized PnL.`);
  if (negativeBalance > 0) notes.push(`${negativeBalance} token balance(s) are negative in the fetched window — holdings came from outside the history.`);
  if (!sufficient) notes.push(`Only ${results} realized result(s); at least ${minSample} are needed before win rate is shown.`);
  notes.push("Unrealized PnL is not computed (needs live prices). Open positions show cost basis only. Fees and slippage are not modelled.");

  return {
    positions,
    metrics: {
      trades: { total: buys + sells, buys, sells, priced: buys + sells - unpriced, unpriced, tokens: accs.size },
      activity: { firstTradeAt: first, lastTradeAt: last, activeDays: days.size, spanDays },
      realized,
      winRate: {
        value: sufficient ? wins / results : null,
        wins,
        results,
        reason: sufficient ? null : `Only ${results} realized result(s) (minimum ${minSample}) — win rate withheld`,
      },
      avgHoldingHours: holdQty > 0 ? holdWeighted / holdQty : null,
      realizedDrawdownSol: realized.SOL.results > 0 ? drawdown : null,
      topPositionShare: totalOpenSol > 0 ? topOpen / totalOpenSol : null,
      sample: { sufficient, minSample, results },
      coverage: { unmatchedSells, unmatchedTokens: tokensWithUnmatched, negativeBalanceTokens: negativeBalance, notes },
    },
  };
}
