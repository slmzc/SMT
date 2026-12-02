import "server-only";
import { SOL_MINT, computePortfolio, utcDay, type Trade } from "@smia/shared";
import { HeliusBalanceProvider } from "./helius-balance";
import { logger } from "./logger";
import { HELIUS, leaseHelius } from "./provider-budget";
import { getRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";

export interface Holdings { sol: number | null; tokens: { mint: string; amount: number }[] }

const TTL_MS = 5 * 60_000;
const cache = new Map<string, { at: number; value: Holdings }>();

/** What a wallet holds now: 2 budgeted calls, kept for 5 minutes. null = not read (never shown as empty). */
export async function getHoldings(address: string, trades: readonly Trade[]): Promise<Holdings | null> {
  const cfg = await getRuntimeConfig();
  // Demo mode has no chain: the open positions of the invented trades stand in.
  if (cfg.mode === "demo") {
    return { sol: 12.5, tokens: computePortfolio(trades).positions.filter((p) => p.netQuantity > 0).map((p) => ({ mint: p.tokenMint, amount: p.netQuantity })) };
  }
  const hit = cache.get(address);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  if (cfg.mode !== "live" || !cfg.heliusKey) return null;
  try {
    const lease = await leaseHelius(2, "manual");
    try {
      if (lease.granted < 2) return null;
      await lease.wallets(await getRepository()).addProviderUsage(HELIUS, utcDay(new Date()), 2);
    } finally {
      await lease.release();
    }
    const b = await new HeliusBalanceProvider(cfg.heliusKey).fetchBalances("solana", address);
    if (!b) return null;
    const value: Holdings = {
      sol: b.nativeBalance !== undefined ? Number(b.nativeBalance) / 1e9 : null,
      tokens: (b.tokenBalances ?? []).flatMap((t) => (t.decimals === undefined || t.mint === SOL_MINT ? [] : [{ mint: t.mint, amount: Number(t.amount) / 10 ** t.decimals }])),
    };
    if (cache.size > 500) cache.clear();
    cache.set(address, { at: Date.now(), value });
    return value;
  } catch (e) {
    logger.warn("holdings unavailable", { error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}
