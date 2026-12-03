import "server-only";
import { ProviderError, type Chain, type NewTokenDiscoveryProvider, type RawDiscoveredToken } from "@smia/shared";

interface DexScreenerTokenProfile {
  chainId?: string;
  tokenAddress?: string;
  name?: string;
  symbol?: string;
  decimals?: string | number;
  icon?: string;
  description?: string;
}

const CHAIN_MAP: Record<string, Chain> = { solana: "solana", base: "base", ethereum: "ethereum", bnb: "bnb", bsc: "bnb", robinhood: "robinhood" };

/** DexScreener token-profile adapter. Server-side only; never exposes the fetch implementation or credentials. */
export class DexScreenerProvider implements NewTokenDiscoveryProvider {
  readonly id = "dexscreener";
  private readonly baseUrl: string;

  constructor(baseUrl = "https://api.dexscreener.com") {
    this.baseUrl = baseUrl.replace(/\/$/, "");
  }

  async fetchLatestTokens(opts: { limit: number }): Promise<RawDiscoveredToken[]> {
    const limit = Math.min(Math.max(1, opts.limit), 50);
    const res = await fetch(`${this.baseUrl}/token-profiles/latest/v1`, {
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new ProviderError(`DexScreener request failed (${res.status})`, res.status);
    const body = (await res.json()) as { tokenProfiles?: DexScreenerTokenProfile[] };
    const rows = Array.isArray(body.tokenProfiles) ? body.tokenProfiles : [];
    const out: RawDiscoveredToken[] = [];
    for (const row of rows) {
      const chain = CHAIN_MAP[String(row.chainId ?? "").toLowerCase()];
      const address = row.tokenAddress;
      if (!chain || !address) continue;
      out.push({
        chain,
        address,
        symbol: row.symbol || undefined,
        name: row.name || undefined,
        decimals: row.decimals !== undefined ? Number(row.decimals) : undefined,
        source: this.id,
        seenAt: new Date().toISOString(),
        metadata: { icon: row.icon ?? null, description: row.description ?? null, discovery: "dexscreener-token-profiles" },
      });
      if (out.length >= limit) break;
    }
    return out;
  }
}
