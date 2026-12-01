import { SOL_MINT } from "./analytics";

/**
 * Normalizes Helius "enhanced transactions" (type TRANSFER) into plain transfers touching ONE wallet.
 *
 * ASSUMPTION (documented API shape, NOT yet verified against the live service from this build environment):
 *   tx.nativeTransfers[]: { fromUserAccount, toUserAccount, amount (lamports) }
 *   tx.tokenTransfers[]:  { fromUserAccount, toUserAccount, mint, tokenAmount (UI amount, already decimal-adjusted) }
 * Anything that cannot be interpreted is counted as "unparsed" and surfaced in coverage; nothing is guessed.
 */
export interface Transfer {
  signature: string;
  blockTime: string; // ISO
  from: string;
  to: string;
  /** SOL_MINT for native SOL, otherwise the SPL mint. */
  mint: string;
  amount: number;
}

export interface TransferNormalizeSummary {
  transfers: Transfer[];
  parsed: number;
  ignored: number;
  unparsed: number;
  unparsedReasons: Record<string, number>;
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);

export function normalizeHeliusTransfers(txs: readonly unknown[], wallet: string): TransferNormalizeSummary {
  const s: TransferNormalizeSummary = { transfers: [], parsed: 0, ignored: 0, unparsed: 0, unparsedReasons: {} };
  const bad = (r: string) => {
    s.unparsed++;
    s.unparsedReasons[r] = (s.unparsedReasons[r] ?? 0) + 1;
  };
  for (const tx of txs) {
    if (!isRec(tx)) { bad("not an object"); continue; }
    const signature = str(tx.signature);
    if (!signature) { bad("missing signature"); continue; }
    if (tx.transactionError) { s.ignored++; continue; }
    const ts = Number(tx.timestamp);
    if (!Number.isFinite(ts) || ts <= 0) { bad("missing timestamp"); continue; }
    const native = tx.nativeTransfers;
    const tokens = tx.tokenTransfers;
    if ((native !== undefined && !Array.isArray(native)) || (tokens !== undefined && !Array.isArray(tokens))) { bad("malformed transfer arrays"); continue; }
    if (native === undefined && tokens === undefined) { bad("no transfer arrays"); continue; }
    const blockTime = new Date(ts * 1000).toISOString();
    const merged = new Map<string, Transfer>(); // same (sig, from, to, mint) inside one tx is summed
    const add = (from: string | null, to: string | null, mint: string, amount: number) => {
      if (!from || !to || from === to || !Number.isFinite(amount) || amount <= 0) return;
      if (from !== wallet && to !== wallet) return;
      const k = `${from}|${to}|${mint}`;
      const prev = merged.get(k);
      if (prev) prev.amount += amount;
      else merged.set(k, { signature, blockTime, from, to, mint, amount });
    };
    for (const n of (native as unknown[] | undefined) ?? []) {
      if (isRec(n)) add(str(n.fromUserAccount), str(n.toUserAccount), SOL_MINT, Number(n.amount) / 1e9);
    }
    for (const t of (tokens as unknown[] | undefined) ?? []) {
      if (isRec(t)) {
        const mint = str(t.mint);
        if (mint) add(str(t.fromUserAccount), str(t.toUserAccount), mint, Number(t.tokenAmount));
      }
    }
    if (merged.size === 0) s.ignored++;
    else {
      s.parsed++;
      s.transfers.push(...merged.values());
    }
  }
  return s;
}
