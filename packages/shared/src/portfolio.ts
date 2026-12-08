/**
 * One address across every EVM network. Alchemy's Portfolio API answers for many networks in one request; this file holds
 * the pure part: which network name belongs to which chain, and how an answer becomes a per-chain holdings list.
 * Written from the documented response; a row that does not look right is skipped, never guessed.
 */
import { safeLogoUrl } from "./token-identity";
import type { Chain } from "./types";

/** Alchemy network name for each chain. A network it does not serve is simply left out of the answer. */
export const PORTFOLIO_NETWORKS: Partial<Record<Chain, string>> = {
  ethereum: "eth-mainnet", base: "base-mainnet", bnb: "bnb-mainnet", polygon: "polygon-mainnet", arbitrum: "arb-mainnet",
  optimism: "opt-mainnet", avalanche: "avax-mainnet", linea: "linea-mainnet", scroll: "scroll-mainnet", zksync: "zksync-mainnet",
  gnosis: "gnosis-mainnet", mantle: "mantle-mainnet", sonic: "sonic-mainnet", celo: "celo-mainnet", cronos: "cronos-mainnet",
  sei: "sei-mainnet", metis: "metis-mainnet", mode: "mode-mainnet", berachain: "berachain-mainnet", ronin: "ronin-mainnet",
  boba: "boba-mainnet", opbnb: "opbnb-mainnet", worldchain: "worldchain-mainnet", unichain: "unichain-mainnet", apechain: "apechain-mainnet",
  astar: "astar-mainnet", kaia: "kaia-mainnet", zetachain: "zetachain-mainnet", xlayer: "xlayer-mainnet", soneium: "soneium-mainnet",
  abstract: "abstract-mainnet", bob: "bob-mainnet", frax: "frax-mainnet", flow: "flow-mainnet", hyperliquid: "hyperliquid-mainnet",
  lens: "lens-mainnet", monad: "monad-mainnet", megaeth: "megaeth-mainnet", ink: "ink-mainnet", zora: "zora-mainnet", robinhood: "robinhood-mainnet",
};
export const PORTFOLIO_CHAINS = Object.keys(PORTFOLIO_NETWORKS) as Chain[];
const CHAIN_BY_NETWORK = new Map(Object.entries(PORTFOLIO_NETWORKS).map(([c, n]) => [n as string, c as Chain]));

export interface PortfolioToken {
  /** null = the chain's own coin. */
  address: string | null;
  symbol: string | null;
  name: string | null;
  amount: number;
  priceUsd: number | null;
  valueUsd: number | null;
  logoUrl: string | null;
}
export interface PortfolioChain {
  chain: Chain;
  tokens: PortfolioToken[];
  /** Value of the priced holdings. An unpriced token is listed but never counted. */
  totalUsd: number;
}

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" ? (v as Record<string, unknown>) : null);
const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

function rawAmount(v: unknown): bigint | null {
  if (typeof v !== "string") return null;
  try {
    return /^0x[0-9a-fA-F]+$/.test(v) ? BigInt(v) : /^\d+$/.test(v) ? BigInt(v) : null;
  } catch {
    return null;
  }
}

/** Rows of one Portfolio API page → holdings per chain. Chains with nothing are not returned. */
export function parsePortfolio(body: unknown): PortfolioChain[] {
  const rows = rec(rec(body)?.data)?.tokens;
  const byChain = new Map<Chain, PortfolioToken[]>();
  for (const row of Array.isArray(rows) ? rows : []) {
    const r = rec(row);
    const chain = typeof r?.network === "string" ? CHAIN_BY_NETWORK.get(r.network) : undefined;
    const raw = rawAmount(r?.tokenBalance);
    if (!r || !chain || raw === null || raw === 0n) continue;
    const meta = rec(r.tokenMetadata);
    const address = typeof r.tokenAddress === "string" && /^0x[0-9a-fA-F]{40}$/.test(r.tokenAddress) ? r.tokenAddress.toLowerCase() : null;
    // The chain's own coin has no address and always 18 decimals; a token without decimals cannot be shown honestly.
    const decimals = address === null ? 18 : typeof meta?.decimals === "number" && meta.decimals >= 0 && meta.decimals <= 36 ? meta.decimals : null;
    if (decimals === null) continue;
    const amount = Number(raw) / 10 ** decimals;
    const usd = (Array.isArray(r.tokenPrices) ? r.tokenPrices : []).map(rec).find((p) => p?.currency === "usd");
    const price = usd ? Number(usd.value) : NaN;
    const priceUsd = Number.isFinite(price) && price > 0 ? price : null;
    const list = byChain.get(chain) ?? [];
    list.push({
      address, symbol: text(meta?.symbol, 24), name: text(meta?.name, 48), amount, priceUsd,
      valueUsd: priceUsd === null ? null : amount * priceUsd, logoUrl: safeLogoUrl(typeof meta?.logo === "string" ? meta.logo : null),
    });
    byChain.set(chain, list);
  }
  return [...byChain].map(([chain, tokens]) => finishChain(chain, tokens));
}

export function finishChain(chain: Chain, tokens: PortfolioToken[]): PortfolioChain {
  const sorted = [...tokens].sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
  return { chain, tokens: sorted, totalUsd: sorted.reduce((n, t) => n + (t.valueUsd ?? 0), 0) };
}

export const portfolioTotal = (chains: readonly PortfolioChain[]) => chains.reduce((n, c) => n + c.totalUsd, 0);

/** Alchemy accepts a few networks per request: split the list. */
export function networkChunks(size = 5): string[][] {
  const all = Object.values(PORTFOLIO_NETWORKS) as string[];
  const out: string[][] = [];
  for (let i = 0; i < all.length; i += size) out.push(all.slice(i, i + size));
  return out;
}
