import { SOL_MINT, quoteKindOf, type Trade } from "./analytics";
import { swapFromBalances } from "./swap-balance";

/**
 * Normalizes Helius "enhanced transactions" (type SWAP) into Trade rows for ONE wallet.
 *
 * ASSUMPTION (not yet verified against the live API from this build environment): swaps expose
 * `events.swap.{nativeInput,nativeOutput,tokenInputs,tokenOutputs}` with `rawTokenAmount{tokenAmount,decimals}`.
 * The parser is defensive: anything it cannot interpret is reported as "unparsed" and surfaced in coverage —
 * it is never silently turned into a trade.
 */
export type NormalizeOutcome =
  | { status: "parsed"; trades: Trade[] }
  | { status: "ignored"; reason: string } // valid but not a token trade (e.g. SOL<->USDC) or failed tx
  | { status: "unparsed"; reason: string };

type Leg = { mint: string; amount: number };
type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);

function tokenLeg(x: unknown, wallet: string): Leg | null | "other" {
  if (!isRec(x)) return null;
  if (x.userAccount !== wallet) return "other";
  const raw = x.rawTokenAmount;
  if (typeof x.mint !== "string" || !isRec(raw)) return null;
  const amt = Number(raw.tokenAmount);
  const dec = Number(raw.decimals);
  if (!Number.isFinite(amt) || !Number.isFinite(dec) || dec < 0 || dec > 30 || amt <= 0) return null;
  return { mint: x.mint, amount: amt / 10 ** dec };
}

function nativeLeg(x: unknown, wallet: string): Leg | null | "other" {
  if (!isRec(x) || x.amount === undefined || x.amount === null) return "other";
  if (x.account !== wallet) return "other";
  const lamports = Number(x.amount);
  if (!Number.isFinite(lamports) || lamports <= 0) return "other";
  return { mint: SOL_MINT, amount: lamports / 1e9 };
}

function legs(native: unknown, tokens: unknown, wallet: string): Leg[] | null {
  const out: Leg[] = [];
  const n = nativeLeg(native, wallet);
  if (n && n !== "other") out.push(n);
  if (tokens !== undefined && tokens !== null) {
    if (!Array.isArray(tokens)) return null;
    for (const t of tokens) {
      const l = tokenLeg(t, wallet);
      if (l === null) return null; // malformed leg
      if (l !== "other") out.push(l);
    }
  }
  // wSOL and native SOL are the same quote asset; merge duplicates of the same mint
  const merged = new Map<string, number>();
  for (const l of out) merged.set(l.mint, (merged.get(l.mint) ?? 0) + l.amount);
  return [...merged.entries()].map(([mint, amount]) => ({ mint, amount }));
}

export function normalizeHeliusSwap(tx: unknown, wallet: string): NormalizeOutcome {
  if (!isRec(tx)) return { status: "unparsed", reason: "not an object" };
  const signature = tx.signature;
  if (typeof signature !== "string" || !signature) return { status: "unparsed", reason: "missing signature" };
  if (tx.transactionError) return { status: "ignored", reason: "failed transaction" };
  if (tx.type !== "SWAP") return { status: "ignored", reason: `type ${String(tx.type)}` };
  const ts = Number(tx.timestamp);
  if (!Number.isFinite(ts) || ts <= 0) return { status: "unparsed", reason: "missing timestamp" };
  const events = isRec(tx.events) ? tx.events : null;
  const swap = events && isRec(events.swap) ? events.swap : null;
  if (!swap) {
    const b = swapFromBalances(tx, wallet);
    if (!b) return { status: "unparsed", reason: "no swap event" };
    const { wallet: _wallet, ...legsOf } = b;
    return { status: "parsed", trades: [{ ...legsOf, signature, blockTime: new Date(ts * 1000).toISOString(), source: typeof tx.source === "string" && tx.source ? tx.source : "UNKNOWN", quoteKind: quoteKindOf(b.quoteMint) }] };
  }

  const ins = legs(swap.nativeInput, swap.tokenInputs, wallet);
  const outs = legs(swap.nativeOutput, swap.tokenOutputs, wallet);
  if (!ins || !outs) return { status: "unparsed", reason: "malformed swap legs" };
  if (ins.length === 0 || outs.length === 0) return { status: "unparsed", reason: "wallet is not on both sides of the swap" };
  if (ins.length > 1 || outs.length > 1) return { status: "unparsed", reason: "multi-asset swap" };

  const i = ins[0]!;
  const o = outs[0]!;
  const blockTime = new Date(ts * 1000).toISOString();
  const source = typeof tx.source === "string" && tx.source ? tx.source : "UNKNOWN";
  const ki = quoteKindOf(i.mint);
  const ko = quoteKindOf(o.mint);

  if (i.mint === o.mint) return { status: "ignored", reason: "same asset in and out" };
  if (ki !== "OTHER" && ko !== "OTHER") return { status: "ignored", reason: "SOL/stablecoin swap, not a token trade" };

  const mk = (side: "buy" | "sell", tok: Leg, quote: Leg): Trade => ({
    signature, blockTime, source, side,
    tokenMint: tok.mint, tokenAmount: tok.amount,
    quoteMint: quote.mint, quoteAmount: quote.amount, quoteKind: quoteKindOf(quote.mint),
  });

  if (ki !== "OTHER") return { status: "parsed", trades: [mk("buy", o, i)] }; // paid SOL/USD, received token
  if (ko !== "OTHER") return { status: "parsed", trades: [mk("sell", i, o)] }; // gave token, received SOL/USD
  // token-for-token: two unpriced legs
  return { status: "parsed", trades: [mk("sell", i, o), mk("buy", o, i)] };
}

export interface NormalizeSummary {
  trades: Trade[];
  parsed: number;
  ignored: number;
  unparsed: number;
  unparsedReasons: Record<string, number>;
}

export function normalizeHeliusBatch(txs: readonly unknown[], wallet: string): NormalizeSummary {
  const s: NormalizeSummary = { trades: [], parsed: 0, ignored: 0, unparsed: 0, unparsedReasons: {} };
  for (const tx of txs) {
    const r = normalizeHeliusSwap(tx, wallet);
    if (r.status === "parsed") {
      s.parsed++;
      s.trades.push(...r.trades);
    } else if (r.status === "ignored") s.ignored++;
    else {
      s.unparsed++;
      s.unparsedReasons[r.reason] = (s.unparsedReasons[r.reason] ?? 0) + 1;
    }
  }
  return s;
}
