import { ProviderError, type RawHistoryPage, type TransferHistoryProvider } from "../src/providers";

export const NOW = new Date("2026-11-29T00:00:00Z");
export const now = () => NOW;
/** Deterministic valid-looking base58 Solana address from a short tag. */
export const addr = (tag: string) => (tag + "1".repeat(44)).slice(0, 44);
export const ts = (daysAgo: number) => Math.floor((NOW.getTime() - daysAgo * 86_400_000) / 1000);

export interface NativeTx {
  sig: string;
  daysAgo: number;
  from: string;
  to: string;
  sol: number;
}
/** Helius-shaped TRANSFER transaction. */
export function nativeTx(t: NativeTx) {
  return {
    signature: t.sig,
    timestamp: ts(t.daysAgo),
    type: "TRANSFER",
    transactionError: null,
    nativeTransfers: [{ fromUserAccount: t.from, toUserAccount: t.to, amount: Math.round(t.sol * 1e9) }],
    tokenTransfers: [],
  };
}

type Behaviour = { txs: unknown[]; reachedEnd?: boolean; rateLimited?: boolean; fail?: string; pages?: number };

/** Fake provider: every address has scripted history. Records how often each address was fetched. */
export class FakeProvider implements TransferHistoryProvider {
  readonly id = "fake";
  calls = new Map<string, number>();
  constructor(private data: Record<string, Behaviour>) {}
  get totalFetches() {
    return [...this.calls.values()].reduce((a, b) => a + b, 0);
  }
  async fetchTransferHistory(address: string): Promise<RawHistoryPage> {
    this.calls.set(address, (this.calls.get(address) ?? 0) + 1);
    const b = this.data[address] ?? { txs: [] };
    if (b.fail) throw new ProviderError(b.fail);
    return { transactions: b.txs, pagesFetched: b.pages ?? 1, reachedEnd: b.reachedEnd ?? true, rateLimited: b.rateLimited ?? false };
  }
}
