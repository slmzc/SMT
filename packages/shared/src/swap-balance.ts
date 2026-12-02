import { SOL_MINT, USDC_MINT, USDT_MINT } from "./analytics";

/**
 * Fallback swap reading from balance changes, for swaps the provider did not summarise in `events.swap`
 * (common for bonding-curve and routed trades). A swap needs ONE token moving one way and SOL/USDC/USDT moving the
 * other way for the same wallet; anything else (transfers, airdrops, multi-token) returns null. Calculated, not observed.
 */
export interface BalanceSwap {
  wallet: string;
  tokenMint: string;
  tokenAmount: number;
  side: "buy" | "sell";
  quoteMint: string;
  quoteAmount: number;
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
/** Below this a SOL change is a fee or account rent, not a payment. */
const MIN_SOL = 0.005;

export function swapFromBalances(tx: unknown, wallet: string): BalanceSwap | null {
  if (!isRec(tx) || tx.transactionError || !Array.isArray(tx.accountData) || !wallet) return null;
  const delta = new Map<string, number>();
  const add = (mint: string, v: number) => delta.set(mint, (delta.get(mint) ?? 0) + v);
  for (const a of tx.accountData) {
    if (!isRec(a)) continue;
    if (a.account === wallet) {
      const lamports = Number(a.nativeBalanceChange);
      if (Number.isFinite(lamports)) add(SOL_MINT, lamports / 1e9);
    }
    for (const c of Array.isArray(a.tokenBalanceChanges) ? a.tokenBalanceChanges : []) {
      if (!isRec(c) || c.userAccount !== wallet || typeof c.mint !== "string" || !isRec(c.rawTokenAmount)) continue;
      const amount = Number(c.rawTokenAmount.tokenAmount) / 10 ** Number(c.rawTokenAmount.decimals);
      if (Number.isFinite(amount)) add(c.mint, amount);
    }
  }
  const quotes = [SOL_MINT, USDC_MINT, USDT_MINT]
    .map((mint) => ({ mint, v: delta.get(mint) ?? 0 }))
    .filter((q) => Math.abs(q.v) >= (q.mint === SOL_MINT ? MIN_SOL : 0.01));
  const tokens = [...delta].filter(([m, v]) => m !== SOL_MINT && m !== USDC_MINT && m !== USDT_MINT && v !== 0);
  if (tokens.length !== 1) return null;
  const [tokenMint, moved] = tokens[0]!;
  const quote = quotes.filter((q) => Math.sign(q.v) === -Math.sign(moved));
  if (quote.length !== 1) return null;
  return { wallet, tokenMint, tokenAmount: Math.abs(moved), side: moved > 0 ? "buy" : "sell", quoteMint: quote[0]!.mint, quoteAmount: Math.abs(quote[0]!.v) };
}
