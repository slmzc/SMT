import "server-only";
import { ProviderError, type Chain, type MarketLiquidityProvider, type MarketLiquiditySnapshot, type TokenMetadata, type TokenMetadataProvider } from "@smia/shared";

export interface DexPair {
  chainId?: string;
  dexId?: string;
  pairAddress?: string;
  pairCreatedAt?: number;
  priceUsd?: string;
  /** Price of the base token in units of the quote token. */
  priceNative?: string;
  liquidity?: { usd?: number };
  volume?: { h24?: number };
  txns?: { h24?: { buys?: number; sells?: number } };
  marketCap?: number;
  fdv?: number;
  baseToken?: { address?: string; name?: string; symbol?: string };
  quoteToken?: { address?: string; name?: string; symbol?: string };
  info?: { imageUrl?: string };
  /** Set when the figures did not come from DexScreener. */
  source?: "geckoterminal";
}

const CHAIN_MAP: Record<string, Chain> = { solana: "solana", base: "base", ethereum: "ethereum", bnb: "bnb", bsc: "bnb", robinhood: "robinhood" };
const sameAddress = (chain: string, a?: string, b?: string) => (chain === "solana" ? a === b : a?.toLowerCase() === b?.toLowerCase());

/** Picks the deepest-liquidity pair on the right chain where the token is the BASE token (so name/symbol belong to it). */
export function pickPair(pairs: DexPair[], chain: string, address: string): DexPair | null {
  const onChain = pairs.filter((p) => CHAIN_MAP[String(p.chainId ?? "").toLowerCase()] === chain);
  const base = onChain.filter((p) => sameAddress(chain, p.baseToken?.address, address));
  const pool = base.length ? base : onChain;
  if (!pool.length) return null;
  return [...pool].sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0] ?? null;
}

/** DexScreener market/liquidity adapter. Server-side only. */
export class DexScreenerMarketProvider implements MarketLiquidityProvider {
  readonly id = "dexscreener";
  constructor(private baseUrl = "https://api.dexscreener.com") {}

  async fetchPair(chain: string, address: string): Promise<DexPair | null> {
    const res = await fetch(`${this.baseUrl}/latest/dex/tokens/${encodeURIComponent(address)}`, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new ProviderError(`DexScreener request failed (${res.status})`, res.status);
    const body = (await res.json()) as { pairs?: DexPair[] | null };
    return pickPair(body.pairs ?? [], chain, address);
  }

  async fetchMarketLiquidity(chain: string, address: string): Promise<MarketLiquiditySnapshot | null> {
    const pair = await this.fetchPair(chain, address);
    if (!pair) return null;
    return {
      chain, address,
      priceUsd: pair.priceUsd ? Number(pair.priceUsd) : undefined,
      liquidityUsd: pair.liquidity?.usd,
      volume24hUsd: pair.volume?.h24,
      marketCapUsd: pair.marketCap,
      fdvUsd: pair.fdv,
      pairAddress: pair.pairAddress,
      dex: pair.dexId,
      buys24h: typeof pair.txns?.h24?.buys === "number" ? pair.txns.h24.buys : undefined,
      sells24h: typeof pair.txns?.h24?.sells === "number" ? pair.txns.h24.sells : undefined,
      pairCreatedAt: typeof pair.pairCreatedAt === "number" && pair.pairCreatedAt > 0 ? new Date(pair.pairCreatedAt).toISOString() : undefined,
      source: pair.source ?? this.id,
      fetchedAt: new Date().toISOString(),
    };
  }
}

/** Name / symbol / logo from the best DexScreener pair. Not a verified identity claim. */
export class DexScreenerMetadataProvider implements TokenMetadataProvider {
  readonly id = "dexscreener";
  constructor(private market: DexScreenerMarketProvider) {}
  async fetchTokenMetadata(chain: string, address: string): Promise<TokenMetadata | null> {
    const pair = await this.market.fetchPair(chain, address);
    if (!pair) return null;
    const token = sameAddress(chain, pair.baseToken?.address, address) ? pair.baseToken : sameAddress(chain, pair.quoteToken?.address, address) ? pair.quoteToken : undefined;
    return { chain, address, name: token?.name || undefined, symbol: token?.symbol || undefined, logoUrl: pair.info?.imageUrl || undefined, source: this.id, fetchedAt: new Date().toISOString(), tags: [] };
  }
}

/**
 * Solana on-chain identity: decimals from the mint account (standard getAccountInfo, jsonParsed) and,
 * when a Helius key exists, name/symbol/logo from DAS getAsset. Errors never include the URL (it carries the API key).
 */
export class SolanaOnChainMetadataProvider implements TokenMetadataProvider {
  readonly id = "solana-rpc";
  constructor(private heliusKey?: string, private fetchImpl: typeof fetch = fetch) {}

  private async rpc<T>(method: string, params: unknown): Promise<T | null> {
    const url = this.heliusKey ? `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(this.heliusKey)}` : "https://api.mainnet-beta.solana.com";
    const res = await this.fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: "smr", method, params }), cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new ProviderError(`Solana RPC ${method} failed (${res.status})`, res.status);
    const body = (await res.json()) as { result?: T; error?: { message?: string } };
    if (body.error) throw new ProviderError(`Solana RPC ${method} error: ${String(body.error.message ?? "unknown").slice(0, 120)}`);
    return body.result ?? null;
  }

  async fetchTokenMetadata(chain: string, address: string): Promise<TokenMetadata | null> {
    if (chain !== "solana") return null;
    const out: TokenMetadata = { chain, address, source: this.id, fetchedAt: new Date().toISOString(), tags: [] };
    let found = false;
    let firstError: unknown = null;
    try {
      const acc = await this.rpc<{ value: { data?: { parsed?: { type?: string; info?: { decimals?: number } } } } | null }>("getAccountInfo", [address, { encoding: "jsonParsed" }]);
      const parsed = acc?.value?.data?.parsed;
      if (parsed?.type === "mint" && typeof parsed.info?.decimals === "number") {
        out.decimals = parsed.info.decimals;
        found = true;
      }
    } catch (e) {
      firstError = e;
    }
    if (this.heliusKey) {
      try {
        const asset = await this.rpc<{ content?: { metadata?: { name?: string; symbol?: string; description?: string }; links?: { image?: string } }; token_info?: { decimals?: number; symbol?: string } }>("getAsset", { id: address });
        const md = asset?.content?.metadata;
        if (md?.name) { out.name = md.name.trim() || undefined; found = true; }
        const symbol = (md?.symbol || asset?.token_info?.symbol || "").trim();
        if (symbol) { out.symbol = symbol; found = true; }
        if (md?.description) out.description = md.description.slice(0, 500);
        if (asset?.content?.links?.image) out.logoUrl = asset.content.links.image;
        if (out.decimals === undefined && typeof asset?.token_info?.decimals === "number") { out.decimals = asset.token_info.decimals; found = true; }
      } catch (e) {
        firstError ??= e;
      }
    }
    if (!found && firstError) throw firstError;
    return found ? out : null;
  }
}

/** Merges several metadata providers: the first provider with a value for a field wins; a failing provider does not block the others. */
export class CompositeMetadataProvider implements TokenMetadataProvider {
  readonly id: string;
  constructor(private providers: TokenMetadataProvider[]) {
    this.id = providers.map((p) => p.id).join("+");
  }
  async fetchTokenMetadata(chain: string, address: string): Promise<TokenMetadata | null> {
    const results = await Promise.allSettled(this.providers.map((p) => p.fetchTokenMetadata(chain, address)));
    const ok = results.flatMap((r) => (r.status === "fulfilled" && r.value ? [r.value] : []));
    if (ok.length === 0) {
      const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
      if (failed) throw failed.reason;
      return null;
    }
    const pick = <K extends "name" | "symbol" | "decimals" | "logoUrl" | "description">(k: K) => ok.map((m) => m[k]).find((v) => v !== undefined && v !== "");
    return { chain, address, name: pick("name"), symbol: pick("symbol"), decimals: pick("decimals"), logoUrl: pick("logoUrl"), description: pick("description"), tags: [], source: ok.map((m) => m.source).join("+"), fetchedAt: new Date().toISOString() };
  }
}
