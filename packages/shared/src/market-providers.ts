import { safeLogoUrl } from "./token-identity";
import type { Chain } from "./types";

/** Where a market figure came from. Shown beside prices: the providers disagree at times and none is verified. */
export type MarketSource = "dexscreener" | "geckoterminal" | "alchemy";
export const MARKET_SOURCE_NAMES: Record<MarketSource, string> = { dexscreener: "DexScreener", geckoterminal: "GeckoTerminal", alchemy: "Alchemy" };

export const GECKO_NETWORK: Partial<Record<Chain, string>> = {
  solana: "solana", ethereum: "eth", base: "base", bnb: "bsc", robinhood: "robinhood",
  polygon: "polygon_pos", arbitrum: "arbitrum", optimism: "optimism", avalanche: "avax",
  linea: "linea", scroll: "scroll", zksync: "zksync", gnosis: "xdai", mantle: "mantle",
  celo: "celo", cronos: "cronos", sei: "sei-network", metis: "metis",
  mode: "mode", berachain: "berachain", ronin: "ronin", opbnb: "opbnb",
  zora: "zora-network",
};
/** Alchemy Prices API network names. */
export const ALCHEMY_PRICE_NETWORK: Partial<Record<Chain, string>> = {
  ethereum: "eth-mainnet", base: "base-mainnet", bnb: "bnb-mainnet", robinhood: "robinhood-mainnet",
  polygon: "polygon-mainnet", arbitrum: "arb-mainnet", optimism: "opt-mainnet", avalanche: "avax-mainnet",
  linea: "linea-mainnet", scroll: "scroll-mainnet", zksync: "zksync-mainnet",
};
export const GOPLUS_CHAIN_ID: Partial<Record<Chain, number>> = {
  ethereum: 1, base: 8453, bnb: 56, robinhood: 4663,
  polygon: 137, arbitrum: 42161, optimism: 10, avalanche: 43114,
  linea: 59144, scroll: 534352, gnosis: 100, cronos: 25, celo: 42220,
};

const positive = (v: unknown): number | null => {
  const n = typeof v === "string" || typeof v === "number" ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};
const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const key = (chain: Chain, address: string) => (chain === "solana" ? address : address.toLowerCase());

export interface GeckoToken { symbol: string | null; name: string | null; priceUsd: number | null; liquidityUsd: number | null; marketCapUsd: number | null; volume24hUsd: number | null; logoUrl: string | null }

type GeckoRow = { type?: string; attributes?: Record<string, unknown>; relationships?: { dex?: { data?: { id?: string } } } };

function geckoToken(a: Record<string, unknown>): GeckoToken {
  return {
    symbol: text(a.symbol, 16), name: text(a.name, 48), priceUsd: positive(a.price_usd), liquidityUsd: positive(a.total_reserve_in_usd),
    marketCapUsd: positive(a.market_cap_usd), volume24hUsd: positive((a.volume_usd as { h24?: unknown } | undefined)?.h24), logoUrl: safeLogoUrl(a.image_url),
  };
}

/** `GET /networks/{network}/tokens/multi/{addresses}`: keyed by the addresses that were asked for. */
export function parseGeckoTokens(chain: Chain, body: unknown, wanted: readonly string[]): Map<string, GeckoToken> {
  const asked = new Map(wanted.map((a) => [key(chain, a), a]));
  const out = new Map<string, GeckoToken>();
  const data = (body as { data?: unknown })?.data;
  for (const row of Array.isArray(data) ? (data as GeckoRow[]) : []) {
    const a = row?.attributes;
    const address = typeof a?.address === "string" ? asked.get(key(chain, a.address)) : undefined;
    if (a && address) out.set(address, geckoToken(a));
  }
  return out;
}

/** `GET /networks/{network}/tokens/{address}?include=top_pools`: the token and its deepest listed pool. */
export function parseGeckoTokenWithPools(body: unknown): { token: GeckoToken; poolAddress: string | null; dex: string | null } | null {
  const b = body as { data?: GeckoRow; included?: GeckoRow[] };
  if (!b?.data?.attributes) return null;
  const pools = (Array.isArray(b.included) ? b.included : []).filter((r) => r?.type === "pool" && typeof r.attributes?.address === "string");
  const best = pools.sort((x, y) => (positive(y.attributes!.reserve_in_usd) ?? 0) - (positive(x.attributes!.reserve_in_usd) ?? 0))[0];
  return { token: geckoToken(b.data.attributes), poolAddress: best ? String(best.attributes!.address) : null, dex: text(best?.relationships?.dex?.data?.id, 40) };
}

/** Alchemy `prices/v1/{key}/tokens/by-address`: USD price per lower-cased address. */
export function parseAlchemyPrices(body: unknown): Map<string, number> {
  const out = new Map<string, number>();
  const data = (body as { data?: unknown })?.data;
  for (const row of Array.isArray(data) ? (data as { address?: unknown; prices?: { currency?: unknown; value?: unknown }[] }[]) : []) {
    if (typeof row?.address !== "string" || !Array.isArray(row.prices)) continue;
    const price = positive(row.prices.find((p) => String(p?.currency).toLowerCase() === "usd")?.value);
    if (price !== null) out.set(row.address.toLowerCase(), price);
  }
  return out;
}

/** What GoPlus reports. null always means "not reported", never "no". */
export interface GoPlusReport {
  honeypot: boolean | null;
  cannotSellAll: boolean | null;
  cannotBuy: boolean | null;
  /** Fraction, 0..1. */
  buyTax: number | null;
  sellTax: number | null;
  openSource: boolean | null;
  hiddenOwner: boolean | null;
  blacklist: boolean | null;
  mintable: boolean | null;
  pausable: boolean | null;
  holders: number | null;
}

export function parseGoPlus(body: unknown, address: string): GoPlusReport | null {
  const b = body as { code?: unknown; result?: Record<string, Record<string, unknown>> };
  if (Number(b?.code) !== 1 || !b.result) return null;
  const r = Object.entries(b.result).find(([a]) => a.toLowerCase() === address.toLowerCase())?.[1];
  if (!r) return null;
  const flag = (v: unknown) => (v === "1" ? true : v === "0" ? false : null);
  const share = (v: unknown) => (typeof v === "string" && v !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null);
  const report: GoPlusReport = {
    honeypot: flag(r.is_honeypot), cannotSellAll: flag(r.cannot_sell_all), cannotBuy: flag(r.cannot_buy), buyTax: share(r.buy_tax), sellTax: share(r.sell_tax),
    openSource: flag(r.is_open_source), hiddenOwner: flag(r.hidden_owner), blacklist: flag(r.is_blacklisted), mintable: flag(r.is_mintable), pausable: flag(r.transfer_pausable),
    holders: share(r.holder_count),
  };
  return Object.values(report).some((v) => v !== null) ? report : null;
}
