/**
 * Who created a token. INFERENCE: the wallet that paid the fee of the token's first successful transaction. That is the
 * person who launched it in the usual case, but a launch service or a bot can pay on someone's behalf, so the app never
 * states it as a proven identity. Nothing is guessed when the first transactions were not actually reached.
 */
export const DEV_SOURCE = "token-dev";
export const DEV_TAG = "token-dev";

export interface TokenCreator {
  address: string;
  signature: string;
  at: string;
  /** "mint-transaction": that first transaction also creates supply or is labelled a creation. "first-signer": weaker. */
  basis: "mint-transaction" | "first-signer";
}

export const DEV_BASIS_TEXT: Record<TokenCreator["basis"], string> = {
  "mint-transaction": "paid for the transaction that created the token",
  "first-signer": "paid for the earliest transaction seen for the token (weaker evidence)",
};

type Raw = {
  signature?: unknown; feePayer?: unknown; timestamp?: unknown; type?: unknown; transactionError?: unknown;
  tokenTransfers?: { mint?: unknown; fromUserAccount?: unknown; fromTokenAccount?: unknown }[];
};

export function detectCreator(transactions: readonly unknown[], mint: string, opts: { launchReached: boolean }): TokenCreator | null {
  if (!opts.launchReached) return null;
  const usable = (transactions as Raw[])
    .filter((t) => t && typeof t === "object" && !t.transactionError && typeof t.feePayer === "string" && typeof t.signature === "string" && Number.isFinite(Number(t.timestamp)))
    .map((t, i) => ({ t, i }))
    // Same second: keep the provider's oldest-first order.
    .sort((a, b) => Number(a.t.timestamp) - Number(b.t.timestamp) || a.i - b.i);
  const first = usable[0]?.t;
  if (!first || !first.feePayer) return null;
  const minted = (first.tokenTransfers ?? []).some((x) => x?.mint === mint && !x.fromUserAccount && !x.fromTokenAccount);
  const labelled = typeof first.type === "string" && /^(CREATE|TOKEN_MINT|CREATE_POOL|INITIALIZE_MINT)$/i.test(first.type);
  return {
    address: first.feePayer as string,
    signature: first.signature as string,
    at: new Date(Number(first.timestamp) * 1000).toISOString(),
    basis: minted || labelled ? "mint-transaction" : "first-signer",
  };
}

export interface DevRecord { mint: string; address: string; walletId: string; createdAt: string; signature: string; basis: TokenCreator["basis"] }

/** Stored discovery events (source `token-dev`) → one record per token. */
export function devRecords(events: readonly { address: string; walletId: string; event: { metadata?: Record<string, unknown> | null; seenAt: string } }[]): DevRecord[] {
  const out = new Map<string, DevRecord>();
  for (const e of events) {
    const m = e.event.metadata ?? {};
    const mint = typeof m.mint === "string" ? m.mint : "";
    if (!mint || out.has(mint)) continue;
    out.set(mint, {
      mint, address: e.address, walletId: e.walletId, createdAt: typeof m.createdAt === "string" ? m.createdAt : e.event.seenAt,
      signature: typeof m.signature === "string" ? m.signature : "", basis: m.basis === "mint-transaction" ? "mint-transaction" : "first-signer",
    });
  }
  return [...out.values()];
}
