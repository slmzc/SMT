import "server-only";
import {
  EVM_STABLES, WRAPPED_NATIVE, activeHours, buildEntityIndex, computePortfolio, judgeTrader, tokenResults, type EvmChain,
} from "@smia/shared";
import { loadActivity } from "./activity";
import { getEvmBalances } from "./evm-read";
import { storedResult } from "./evm-snapshot";
import type { EvmMoneyData } from "./evm-intel";
import { getRepository } from "./repository";
import { getRuntimeConfig } from "./runtime-settings";
import { getEvmTokenNames } from "./token-names";

/**
 * Profile of one EVM address on one chain: stored trades and links, plus one balance read. Unlike the Solana profile it
 * never merges several wallets into one: no main-wallet inference exists for EVM.
 */
export async function loadEvmEntity(chain: EvmChain, address: string) {
  const repo = await getRepository();
  const found = await repo.findWallet(chain, address);
  const wallet = found ? await repo.getWallet(found.id) : null;
  const trades = wallet ? await repo.listTrades(wallet.id, 2000) : [];
  const edges = await repo.listRelationships({ chain, address, limit: 100 });
  const live = (await getRuntimeConfig()).mode === "live";
  const balances = live && !wallet?.isSynthetic ? await getEvmBalances(chain, address) : null;

  // The coin, its wrapped form and listed stablecoins are money, not investments.
  const money = new Set([WRAPPED_NATIVE[chain], ...Object.keys(EVM_STABLES[chain])]);
  const positions = computePortfolio(trades).positions.filter((p) => !money.has(p.tokenMint));
  const results = tokenResults(trades).filter((r) => !money.has(r.mint))
    .sort((a, b) => (b.pnlNative ?? -Infinity) - (a.pnlNative ?? -Infinity) || (b.pnlUsd ?? -Infinity) - (a.pnlUsd ?? -Infinity));
  const sum = (k: "NATIVE" | "USD") => {
    const closed = positions.filter((p) => p.realized[k].cost > 0);
    return closed.length ? closed.reduce((n, p) => n + p.realized[k].pnl, 0) : null;
  };
  // Realized result in the coin over time: each closed token once, at its last sale.
  const lastSale = new Map<string, string>();
  for (const t of trades) if (t.side === "sell" && t.blockTime > (lastSale.get(t.tokenMint) ?? "")) lastSale.set(t.tokenMint, t.blockTime);
  let total = 0;
  const pnl = positions.flatMap((p) => (p.realized.NATIVE.cost > 0 && lastSale.has(p.tokenMint) ? [{ at: lastSale.get(p.tokenMint)!, mint: p.tokenMint, sol: p.realized.NATIVE.pnl }] : []))
    .sort((a, b) => a.at.localeCompare(b.at)).map((p) => ({ ...p, total: (total += p.sol) }));

  const trail = (await storedResult<EvmMoneyData>("evm_money", chain, address))?.data ?? null;
  const entities = buildEntityIndex(await repo.listKnownEntities(chain));
  const others = [...new Set([...edges.flatMap((e) => [e.from, e.to]), ...(trail?.parties.map((p) => p.address) ?? []), ...(trail?.first ? [trail.first.from] : [])])];
  const lookup = await repo.lookupWallets(chain, others);
  const names = await getEvmTokenNames(chain, [...results.slice(0, 60).map((r) => r.mint), ...trades.slice(0, 60).map((t) => t.tokenMint), ...(balances?.tokens.map((t) => t.address) ?? [])]);
  const activity = wallet ? (await loadActivity([{ address, walletId: wallet.id, chain }])).get(address) : undefined;

  return {
    wallet, trades, edges, balances, results, pnl, trail, entities, lookup, names, activity,
    record: judgeTrader(trades), netNative: sum("NATIVE"), netUsd: sum("USD"), hours: activeHours(trades),
  };
}
