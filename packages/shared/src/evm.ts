/**
 * EVM wallet trades from asset transfers. A swap is CALCULATED, not observed: inside one transaction the wallet's net
 * balance of exactly one token moves one way and exactly one payment (native coin or a listed stablecoin) moves the other
 * way. Anything else (plain transfer, airdrop, multi-token route, a payment this provider does not report) is not a trade.
 */
import type { Trade, QuoteKind } from "./analytics";
import type { NormalizeSummary } from "./helius-normalize";

export const EVM_CHAINS = ["ethereum", "base", "bnb", "robinhood"] as const;
export type EvmChain = (typeof EVM_CHAINS)[number];
export const isEvmChain = (c: string): c is EvmChain => (EVM_CHAINS as readonly string[]).includes(c);

export const NATIVE_SYMBOL: Record<EvmChain, string> = { ethereum: "ETH", base: "ETH", bnb: "BNB", robinhood: "ETH" };

/** Native gas-token symbol for ANY chain (not just EVM_CHAINS). */
const ALL_NATIVE: Record<string, string> = {
  solana: "SOL", ethereum: "ETH", base: "ETH", bnb: "BNB", robinhood: "ETH",
  polygon: "POL", arbitrum: "ETH", optimism: "ETH", avalanche: "AVAX",
  linea: "ETH", scroll: "ETH", zksync: "ETH", gnosis: "xDAI", mantle: "MNT",
  sonic: "S", celo: "CELO", cronos: "CRO", sei: "SEI", metis: "METIS",
  mode: "ETH", berachain: "BERA", ronin: "RON", boba: "ETH", opbnb: "BNB",
  worldchain: "ETH", unichain: "ETH", apechain: "APE", astar: "ASTR",
  kaia: "KAIA", zetachain: "ZETA", xlayer: "OKB", soneium: "ETH",
  abstract: "ETH", bob: "ETH", frax: "frxETH", flow: "FLOW",
  hyperliquid: "HYPE", lens: "GHO", monad: "MON", megaeth: "ETH",
  ink: "ETH", zora: "ETH",
};
export const nativeSymbol = (chain: string): string => ALL_NATIVE[chain] ?? (isEvmChain(chain) ? NATIVE_SYMBOL[chain] : "SOL");
/** `quoteMint` stored for the native coin (wrapped native is counted as the same coin). */
export const EVM_NATIVE = "native";
export const EVM_SOURCE = "evm-transfers";

export const WRAPPED_NATIVE: Record<EvmChain, string> = {
  ethereum: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2",
  base: "0x4200000000000000000000000000000000000006",
  bnb: "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c",
  robinhood: "0x0bd7d308f8e1639fab988df18a8011f41eacad73",
};
export const EVM_STABLES: Record<EvmChain, Record<string, string>> = {
  ethereum: { "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48": "USDC", "0xdac17f958d2ee523a2206206994597c13d831ec7": "USDT", "0x6b175474e89094c44da98b954eedeac495271d0f": "DAI" },
  base: { "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913": "USDC", "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca": "USDbC" },
  bnb: { "0x55d398326f99059ff775485246999027b3197955": "USDT", "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d": "USDC" },
  robinhood: { "0x5fc5360d0400a0fd4f2af552add042d716f1d168": "USDG" },
};
/** Smaller than this is dust or a refund, not a payment. */
const MIN_NATIVE = 1e-6;
const MIN_USD = 0.01;

export interface EvmTransfer {
  id: string;
  hash: string;
  block: number;
  at: string | null;
  from: string;
  to: string;
  /** null = the native coin. */
  token: string | null;
  amount: number;
}
export interface EvmTx { chain: EvmChain; hash: string; transfers: EvmTransfer[] }

export function normalizeEvmTx(tx: EvmTx, wallet: string): { status: "parsed"; trade: Trade } | { status: "ignored" | "unparsed"; reason: string } {
  const me = wallet.toLowerCase();
  const delta = new Map<string, number>();
  for (const t of tx.transfers) {
    const sign = (t.to === me ? 1 : 0) - (t.from === me ? 1 : 0);
    if (!sign) continue;
    const asset = t.token === null || t.token === WRAPPED_NATIVE[tx.chain] ? EVM_NATIVE : t.token;
    delta.set(asset, (delta.get(asset) ?? 0) + sign * t.amount);
  }
  const stables = EVM_STABLES[tx.chain];
  const quotes: [string, number][] = [];
  const tokens: [string, number][] = [];
  for (const [asset, v] of delta) {
    if (asset === EVM_NATIVE) { if (Math.abs(v) >= MIN_NATIVE) quotes.push([asset, v]); }
    else if (stables[asset]) { if (Math.abs(v) >= MIN_USD) quotes.push([asset, v]); }
    else if (v !== 0) tokens.push([asset, v]);
  }
  if (!tokens.length) return { status: "ignored", reason: "no token moved" };
  if (!quotes.length) return { status: "ignored", reason: "token moved with no payment seen" };
  if (tokens.length > 1) return { status: "unparsed", reason: "multi-token transaction" };
  const [tokenMint, moved] = tokens[0]!;
  const paid = quotes.filter(([, v]) => Math.sign(v) === -Math.sign(moved));
  if (paid.length !== 1) return { status: "unparsed", reason: "no single opposite payment" };
  const at = tx.transfers.find((t) => t.at)?.at;
  if (!at) return { status: "unparsed", reason: "missing timestamp" };
  const [quoteMint, q] = paid[0]!;
  const quoteKind: QuoteKind = quoteMint === EVM_NATIVE ? "NATIVE" : "USD";
  return { status: "parsed", trade: { signature: tx.hash, blockTime: at, source: EVM_SOURCE, side: moved > 0 ? "buy" : "sell", tokenMint, tokenAmount: Math.abs(moved), quoteMint, quoteAmount: Math.abs(q), quoteKind } };
}

export function normalizeEvmBatch(txs: readonly unknown[], wallet: string): NormalizeSummary {
  const out: NormalizeSummary = { trades: [], parsed: 0, ignored: 0, unparsed: 0, unparsedReasons: {} };
  for (const tx of txs as EvmTx[]) {
    const r = normalizeEvmTx(tx, wallet);
    if (r.status === "parsed") { out.parsed++; out.trades.push(r.trade); }
    else if (r.status === "ignored") out.ignored++;
    else { out.unparsed++; out.unparsedReasons[r.reason] = (out.unparsedReasons[r.reason] ?? 0) + 1; }
  }
  return out;
}

/**
 * Groups transfers into transactions. `floor` = lowest block that BOTH directions were fully read down to: a block at or
 * below a truncated direction's oldest block may be missing one side of a swap, so it is dropped.
 */
export function groupEvmTransfers(chain: EvmChain, transfers: readonly EvmTransfer[], floor = -1): EvmTx[] {
  const seen = new Set<string>();
  const by = new Map<string, EvmTransfer[]>();
  for (const t of transfers) {
    if (t.block <= floor || seen.has(t.id)) continue;
    seen.add(t.id);
    by.set(t.hash, [...(by.get(t.hash) ?? []), t]);
  }
  return [...by].map(([hash, list]) => ({ chain, hash, transfers: list })).sort((a, b) => b.transfers[0]!.block - a.transfers[0]!.block);
}

/** A string answer of symbol() / name(): the usual ABI string, or the older bytes32 form. null when it is neither. */
export function decodeAbiString(result: unknown, max = 48): string | null {
  if (typeof result !== "string" || !/^0x([0-9a-fA-F]{64})+$/.test(result)) return null;
  const bytes = Uint8Array.from(result.slice(2).match(/../g)!, (h) => parseInt(h, 16));
  let data = bytes.subarray(0, 32);
  if (bytes.length >= 64) {
    const length = Number(BigInt(`0x${result.slice(66, 130)}`));
    if (BigInt(`0x${result.slice(2, 66)}`) !== 32n || length > bytes.length - 64) return null;
    data = bytes.subarray(64, 64 + length);
  }
  // Control and direction-override characters can disguise a name.
  const text = new TextDecoder().decode(data).replace(/[\p{Cc}\p{Cf}\ufffd]/gu, "").trim();
  return text ? text.slice(0, max) : null;
}
