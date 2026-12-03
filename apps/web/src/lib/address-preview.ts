import "server-only";
import {
  SyntheticTokenProvider, computePortfolio, judgeTrader, normalizeHeliusBatch, syntheticAddress, utcDay, leaseBudget,
  type Trade, type TraderRecord,
} from "@smia/shared";
import { SolanaOnChainMetadataProvider } from "./dexscreener-market";
import { FallbackMarketProvider } from "./market-fallback";
import { HeliusProvider } from "./helius";
import { HeliusBalanceProvider } from "./helius-balance";
import { logger } from "./logger";
import { getTokenSupplies } from "./token-supply";
import { HELIUS } from "./provider-budget";
import { getRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";

/** A first look at an address that is not saved yet. Read-only: nothing is stored. */
export interface TokenPreview {
  kind: "token";
  demo: boolean;
  symbol: string | null;
  name: string | null;
  decimals: number | null;
  totalSupply: number | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  buys24h: number | null;
  sells24h: number | null;
  dex: string | null;
  pairCreatedAt: string | null;
}
export interface WalletPreview {
  kind: "wallet";
  demo: boolean;
  sol: number | null;
  holdings: { mint: string; amount: number | null }[];
  holdingCount: number | null;
  /** Newest swaps of one provider page only. */
  trades: Trade[];
  record: TraderRecord | null;
  tradedTokens: number;
  notes: string[];
}
export type AddressPreview = TokenPreview | WalletPreview | { kind: "unknown"; demo: boolean; notes: string[] };

const emptyToken = (demo: boolean): TokenPreview => ({
  kind: "token", demo, symbol: null, name: null, decimals: null, totalSupply: null, priceUsd: null, marketCapUsd: null, liquidityUsd: null,
  volume24hUsd: null, buys24h: null, sells24h: null, dex: null, pairCreatedAt: null,
});

// Reloading the page, or browsing back to it, must not spend provider calls again.
const HOLDINGS_KEPT = 40;
const TTL_MS = 5 * 60_000;
const cache = new Map<string, { at: number; value: AddressPreview }>();

async function walletFromTrades(trades: Trade[]) {
  return { trades: trades.slice(0, 15), record: trades.length ? judgeTrader(trades) : null, tradedTokens: computePortfolio(trades).positions.length };
}

async function demoPreview(address: string, knownWallet: boolean): Promise<AddressPreview> {
  const isBuyer = Array.from({ length: 12 }, (_, i) => syntheticAddress(`buyer-${i}`)).includes(address);
  if (!isBuyer && knownWallet) return { kind: "wallet", demo: true, sol: 0, holdings: [], holdingCount: 0, notes: ["Demo name: an invented wallet with no trades."], ...(await walletFromTrades([])) };
  if (!isBuyer) return { ...emptyToken(true), totalSupply: 1_000_000_000, name: "Synthetic demo token", priceUsd: 0.00042, marketCapUsd: 420_000, liquidityUsd: 61_000, volume24hUsd: 188_000, buys24h: 912, sells24h: 640, dex: "synthetic" };
  const page = await new SyntheticTokenProvider(syntheticAddress("demo-token-0")).fetchSwapHistory(address);
  const { trades } = normalizeHeliusBatch(page.transactions, address);
  return { kind: "wallet", demo: true, sol: 12.5, holdings: [], holdingCount: 0, notes: [], ...(await walletFromTrades(trades)) };
}

async function livePreview(address: string, heliusKey: string | null, dailyCap: number, knownWallet: boolean): Promise<AddressPreview> {
  const notes: string[] = [];
  const pair = knownWallet ? null : await new FallbackMarketProvider().fetchPair("solana", address).catch((e) => {
    logger.warn("preview: market lookup failed", { error: e instanceof Error ? e.message : String(e) });
    notes.push("The market data service did not answer.");
    return null;
  });
  const side = pair?.baseToken?.address === address ? pair.baseToken : pair?.quoteToken?.address === address ? pair.quoteToken : null;
  if (pair && side) {
    const isBase = pair.baseToken?.address === address;
    return {
      ...emptyToken(false), totalSupply: (await getTokenSupplies([address])).get(address)?.supply ?? null, symbol: side.symbol ?? null, name: side.name ?? null,
      // Price and market cap describe the base token of the pair only.
      priceUsd: isBase && pair.priceUsd ? Number(pair.priceUsd) : null,
      marketCapUsd: isBase ? pair.marketCap ?? null : null,
      liquidityUsd: pair.liquidity?.usd ?? null, volume24hUsd: pair.volume?.h24 ?? null,
      buys24h: pair.txns?.h24?.buys ?? null, sells24h: pair.txns?.h24?.sells ?? null, dex: pair.dexId ?? null,
      pairCreatedAt: pair.pairCreatedAt ? new Date(pair.pairCreatedAt).toISOString() : null,
    };
  }
  if (!heliusKey) return { kind: "unknown", demo: false, notes: [...notes, "No market was found. Set HELIUS_API_KEY to look up wallets."] };

  const wallets = await getRepository();
  const day = utcDay(new Date());
  // 2 mint checks + 2 balance calls + 1 history page.
  const lease = await leaseBudget(wallets, { provider: HELIUS, day, calls: knownWallet ? 3 : 5, dailyCap });
  try {
    if (lease.granted < (knownWallet ? 3 : 5)) return { kind: "unknown", demo: false, notes: [...notes, "Today's provider budget is used up, so no live look-up was made."] };
    const count = (n: number) => lease.wallets(wallets).addProviderUsage(HELIUS, day, n);
    if (!knownWallet) await count(2);
    const mint = knownWallet ? null : await new SolanaOnChainMetadataProvider(heliusKey).fetchTokenMetadata("solana", address).catch(() => null);
    if (mint && mint.decimals !== undefined) return { ...emptyToken(false), symbol: mint.symbol ?? null, name: mint.name ?? null, decimals: mint.decimals, totalSupply: (await getTokenSupplies([address])).get(address)?.supply ?? null };
    await count(3);
    const [balance, page] = await Promise.all([
      new HeliusBalanceProvider(heliusKey).fetchBalances("solana", address).catch((e) => { notes.push(e instanceof Error ? e.message : "Balance lookup failed."); return null; }),
      new HeliusProvider(heliusKey).fetchSwapHistory(address, { maxPages: 1 }).catch((e) => { notes.push(e instanceof Error ? e.message : "History lookup failed."); return null; }),
    ]);
    const trades = page ? normalizeHeliusBatch(page.transactions, address).trades : [];
    return {
      kind: "wallet", demo: false, notes,
      sol: balance?.nativeBalance !== undefined ? Number(balance.nativeBalance) / 1e9 : null,
      holdings: (balance?.tokenBalances ?? []).slice(0, HOLDINGS_KEPT).map((b) => ({ mint: b.mint, amount: b.decimals === undefined ? null : Number(b.amount) / 10 ** b.decimals })),
      holdingCount: balance ? (balance.tokenBalances ?? []).length : null,
      ...(await walletFromTrades(trades)),
    };
  } finally {
    await lease.release();
  }
}

/** `knownWallet`: the address is a name's owner, so don't ask whether it is a token. */
export async function previewAddress(address: string, knownWallet = false): Promise<AddressPreview> {
  const cfg = await getRuntimeConfig();
  const key = `${knownWallet ? "w:" : ""}${address}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  try {
    const value = cfg.mode === "demo" ? await demoPreview(address, knownWallet)
      : cfg.mode === "live" ? await livePreview(address, cfg.heliusKey ?? null, cfg.dailyApiCap, knownWallet)
      : { kind: "unknown" as const, demo: false, notes: ["The app is not configured yet."] };
    // Failures are not cached, so a reload tries again.
    if (value.kind !== "unknown") {
      if (cache.size > 200) cache.clear();
      cache.set(key, { at: Date.now(), value });
    }
    return value;
  } catch (e) {
    logger.warn("address preview failed", { error: e instanceof Error ? e.message : String(e) });
    return { kind: "unknown", demo: false, notes: ["The look-up failed. Reload to try again."] };
  }
}
