import type { RawHistoryPage } from "./providers";
import type { TokenAnalysisProvider } from "./token-analysis";

/**
 * DEMO ONLY: invented transactions in the provider's shape so the whole analysis can be seen without a key.
 * Deterministic per mint. Every wallet and signature is fake and is stored flagged as synthetic.
 */
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function seeded(text: string) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return () => (h = Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9 >>> 0) / 4294967296;
}
export function syntheticAddress(seed: string): string {
  const rnd = seeded(seed);
  return Array.from({ length: 44 }, () => ALPHABET[Math.floor(rnd() * ALPHABET.length)]).join("");
}

const T0 = Date.parse("2026-11-01T00:00:00Z") / 1000;
const BUYERS = 12;
const buyer = (i: number) => syntheticAddress(`buyer-${i}`);
const other = (i: number) => syntheticAddress(`demo-token-${i}`);
const DEV = syntheticAddress("demo-dev");

function swap(wallet: string, mint: string, side: "buy" | "sell", tokens: number, sol: number, at: number) {
  const leg = { userAccount: wallet, mint, rawTokenAmount: { tokenAmount: String(Math.round(tokens * 1e6)), decimals: 6 } };
  const native = { account: wallet, amount: String(Math.round(sol * 1e9)) };
  return {
    signature: `synthetic-${side}-${wallet.slice(0, 8)}-${mint.slice(0, 6)}-${at}`, type: "SWAP", source: "SYNTHETIC", timestamp: at, feePayer: wallet,
    events: { swap: side === "buy" ? { nativeInput: native, tokenOutputs: [leg] } : { tokenInputs: [leg], nativeOutput: native } },
  };
}
const transfer = (from: string, to: string, sol: number, at: number) => ({
  signature: `synthetic-send-${from.slice(0, 6)}-${to.slice(0, 6)}-${at}`, type: "TRANSFER", timestamp: at, feePayer: from,
  nativeTransfers: [{ fromUserAccount: from, toUserAccount: to, amount: Math.round(sol * 1e9) }], tokenTransfers: [],
});
const page = (transactions: unknown[]): RawHistoryPage => ({ transactions, pagesFetched: 1, reachedEnd: true, rateLimited: false, nextCursor: null });

export class SyntheticTokenProvider implements TokenAnalysisProvider {
  readonly id = "synthetic";
  /** The mint analysed last: its history is included in each buyer's trades. */
  constructor(private readonly mint: string) {}

  async fetchTokenEarliestHistory(mint: string) {
    const rnd = seeded(mint);
    const start = Math.floor(rnd() * BUYERS);
    const creation = {
      signature: `synthetic-create-${mint.slice(0, 8)}`, type: "CREATE", source: "SYNTHETIC", timestamp: T0, feePayer: DEV,
      tokenTransfers: [{ mint, fromUserAccount: "", toUserAccount: DEV, tokenAmount: 1_000_000 }], nativeTransfers: [],
    };
    return page([creation, ...Array.from({ length: BUYERS }, (_, i) => swap(buyer((start + i) % BUYERS), mint, "buy", 1000, 1 + (i % 4) * 0.5, T0 + (i < 3 ? 5 : i * 40)))]);
  }

  async fetchSwapHistory(address: string) {
    if (address === DEV) return page([swap(DEV, this.mint, "buy", 5000, 1, T0 + 2), swap(DEV, this.mint, "sell", 4000, 9, T0 + 2_700)]);
    const i = Array.from({ length: BUYERS }, (_, n) => buyer(n)).indexOf(address);
    if (i < 0) return page([]);
    const trade = (mint: string, mult: number, at: number) => [swap(address, mint, "buy", 1000, 2, at), ...(mult ? [swap(address, mint, "sell", 1000, 2 * mult, at + 3600)] : [])];
    const at = i === 10 ? 9 : i;
    return page([
      // Same pattern per buyer for the analysed token; other tokens overlap between wallets.
      // Buyers are spread out in time, except 9 and 10, which always move together so a behaviour team can be seen.
      ...trade(this.mint, [3, 2.2, 0.5, 0, 1.1][i % 5]!, T0 + 600 + at * 400 + i),
      ...trade(other(1), i % 2 === 0 ? 4 : 0.4, T0 + 10_000 + at * 500 + i),
      // Bought but not sold, and never analyzed: shows up as a "next place to look".
      ...(i % 4 === 0 ? trade(other(3), 0, T0 + 30_000 + i * 900) : []),
      ...(i % 3 === 0 || i === 10 ? trade(other(2), 2.5, T0 + 20_000 + at * 700 + i) : []),
    ]);
  }

  async fetchTransferHistory(address: string) {
    if (address === DEV) return page([transfer(DEV, buyer(2), 0.6, T0 - 900), transfer(DEV, buyer(11), 0.4, T0 - 600)]);
    const i = Array.from({ length: BUYERS }, (_, n) => buyer(n)).indexOf(address);
    if (i < 0) return page([]);
    const funder = syntheticAddress("demo-funder");
    return page([
      ...(i < 4 ? [transfer(funder, address, 5, T0 - 86_400 + i)] : []),
      ...(i === 5 || i === 6 ? [transfer(buyer(5), buyer(6), 1.5, T0 - 3600)] : []),
      ...(i === 7 || i === 8 ? [transfer(buyer(8), buyer(7), 0.8, T0 - 1800)] : []),
    ]);
  }
}
