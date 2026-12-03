import { isNativeAsset } from "./analytics";
import { EVM_STABLES, WRAPPED_NATIVE, isEvmChain } from "./evm";
import { BUILTIN_TOKENS } from "./token-identity";
import { verifiedCoin } from "./verified-coins";
import type { Chain } from "./types";

/**
 * How one cluster member is tied to a coin: bought it early, made a large gain on it, traded it, is recorded as its
 * creator, or sent / received it. A tie is a stored record, never proof that the members acted together.
 */
export const COIN_TIES = ["early", "won", "traded", "created", "moved"] as const;
export type CoinTie = (typeof COIN_TIES)[number];

export interface CoinFact { mint: string; address: string; tie: CoinTie }

export interface ClusterCoin {
  mint: string;
  /** Distinct members with any tie, sorted. */
  wallets: string[];
  /** Distinct members per tie. */
  count: Record<CoinTie, number>;
}

/** The chain's own coin, its wrapped form and listed stablecoins are payment, not what a cluster is "about". */
export function isMoneyAsset(chain: Chain, mint: string): boolean {
  if (!mint || isNativeAsset(mint) || BUILTIN_TOKENS.has(mint) || verifiedCoin(chain, mint)) return true;
  return isEvmChain(chain) && (WRAPPED_NATIVE[chain] === mint || Object.hasOwn(EVM_STABLES[chain], mint));
}

/** Coins of one cluster, the most shared first. Facts about addresses outside the cluster are ignored. */
export function clusterCoins(chain: Chain, members: readonly string[], facts: Iterable<CoinFact>): ClusterCoin[] {
  const inside = new Set(members);
  const coins = new Map<string, Record<CoinTie, Set<string>>>();
  for (const f of facts) {
    if (!inside.has(f.address) || isMoneyAsset(chain, f.mint)) continue;
    let c = coins.get(f.mint);
    if (!c) coins.set(f.mint, (c = { early: new Set(), won: new Set(), traded: new Set(), created: new Set(), moved: new Set() }));
    c[f.tie].add(f.address);
  }
  return [...coins]
    .map(([mint, c]) => ({
      mint,
      wallets: [...new Set(COIN_TIES.flatMap((t) => [...c[t]]))].sort(),
      count: Object.fromEntries(COIN_TIES.map((t) => [t, c[t].size])) as Record<CoinTie, number>,
    }))
    .sort((a, b) => b.wallets.length - a.wallets.length || b.count.won - a.count.won || b.count.early - a.count.early || (a.mint < b.mint ? -1 : 1));
}
