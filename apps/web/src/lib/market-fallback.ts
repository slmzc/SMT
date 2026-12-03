import "server-only";
import type { Chain, MarketSource } from "@smia/shared";
import { DexScreenerMarketProvider, type DexPair } from "./dexscreener-market";
import { geckoTokenWithPool } from "./geckoterminal";
import { logger } from "./logger";
import { getMarketSwitches } from "./market-switches";

export const pairSource = (pair: DexPair): MarketSource => pair.source ?? "dexscreener";

/**
 * DexScreener first; GeckoTerminal when it has no pair or does not answer. The id stays "dexscreener" for provider health;
 * each snapshot records where its figures really came from.
 */
export class FallbackMarketProvider extends DexScreenerMarketProvider {
  override async fetchPair(chain: string, address: string): Promise<DexPair | null> {
    const on = await getMarketSwitches();
    let failure: unknown = null;
    if (on.dexscreener) {
      try {
        const pair = await super.fetchPair(chain, address);
        if (pair) return pair;
      } catch (e) {
        failure = e;
      }
    }
    if (on.geckoterminal) {
      try {
        const found = await geckoTokenWithPool(chain as Chain, address);
        if (found && (found.token.priceUsd !== null || found.poolAddress)) {
          const t = found.token;
          return {
            source: "geckoterminal", chainId: chain, dexId: found.dex ?? undefined, pairAddress: found.poolAddress ?? undefined,
            baseToken: { address, symbol: t.symbol ?? undefined, name: t.name ?? undefined },
            priceUsd: t.priceUsd === null ? undefined : String(t.priceUsd), liquidity: { usd: t.liquidityUsd ?? undefined },
            volume: { h24: t.volume24hUsd ?? undefined }, marketCap: t.marketCapUsd ?? undefined, info: { imageUrl: t.logoUrl ?? undefined },
          };
        }
      } catch (e) {
        logger.warn("geckoterminal unavailable", { error: e instanceof Error ? e.message : "error" });
      }
    }
    if (failure) throw failure;
    return null;
  }
}
