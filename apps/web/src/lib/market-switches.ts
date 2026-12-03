import "server-only";
import { logger } from "./logger";
import { getSettingValues } from "./runtime-settings";

/** Which outside market services may be asked (Settings → Data providers). All on until switched off. */
export interface MarketSwitches { dexscreener: boolean; geckoterminal: boolean; alchemy: boolean; goplus: boolean }

export async function getMarketSwitches(): Promise<MarketSwitches> {
  try {
    const v = await getSettingValues();
    return { dexscreener: v.useDexScreener !== 0, geckoterminal: v.useGeckoTerminal !== 0, alchemy: v.useAlchemyPrices !== 0, goplus: v.useGoPlus !== 0 };
  } catch (e) {
    logger.warn("provider switches unreadable; using defaults", { error: e instanceof Error ? e.message : "unknown" });
    return { dexscreener: true, geckoterminal: true, alchemy: true, goplus: true };
  }
}
