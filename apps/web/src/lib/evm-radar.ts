import "server-only";
import { EVM_CHAINS, EVM_STABLES, RADAR_WINDOWS, buildBuyRadar, shortAddress, type EvmChain, type RadarToken, type RadarWindow, type WalletActivityEvent } from "@smia/shared";
import { monitoredEvmWallets } from "./evm-monitor";
import { getRepository } from "./repository";
import { getEvmTokenNames } from "./token-names";

export interface EvmRadarRow extends RadarToken {
  chain: EvmChain;
  /** Spent by wallets still holding, in the chain's coin and in stablecoins. */
  boughtNative: number;
  symbol: string;
  logoUrl: string | null;
}

export interface EvmRadarView {
  rows: EvmRadarRow[];
  followed: number;
  walletName: (address: string) => string;
}

/**
 * Tokens bought by followed EVM wallets inside the window, from trades already stored (no provider reads of its own, so it
 * is only as fresh as the last check of each wallet). Wallets first paid by the same address count as one buyer.
 */
export async function loadEvmRadar(window: RadarWindow, now = new Date()): Promise<EvmRadarView> {
  const repo = await getRepository();
  const wallets = await monitoredEvmWallets();
  const names = new Map(wallets.map((w) => [w.address, w.displayLabel ?? shortAddress(w.address, 6, 4)]));
  const rows: EvmRadarRow[] = [];
  const since = now.getTime() - RADAR_WINDOWS[window] * 60_000;
  for (const chain of EVM_CHAINS) {
    const mine = wallets.filter((w) => w.chain === chain);
    if (!mine.length) continue;
    const events: WalletActivityEvent[] = [];
    for (const w of mine) {
      for (const t of await repo.listTrades(w.id, 500)) {
        if (Date.parse(t.blockTime) < since || EVM_STABLES[chain][t.tokenMint]) continue;
        events.push({
          ...t, id: `${w.id}|${t.signature}|${t.tokenMint}|${t.side}`, walletId: w.id, walletAddress: w.address,
          chain: "solana", // the radar maths never reads it; the real chain is kept on the row
          tier: "standard", detectedAt: t.blockTime,
        });
      }
    }
    if (!events.length) continue;
    const addresses = new Set(mine.map((w) => w.address));
    const funding = await repo.listRelationships({ chain, type: "funding", limit: 500 });
    const entities = new Set((await repo.listKnownEntities(chain)).map((e) => e.address));
    const clusterOf = new Map(funding.filter((e) => addresses.has(e.to) && !entities.has(e.from) && !e.viaInfrastructure).map((e) => [e.to, `main:${e.from}`]));
    // A funder that is itself followed belongs to the same group as the wallets it paid.
    for (const key of [...clusterOf.values()]) {
      const funder = key.slice("main:".length);
      if (addresses.has(funder)) clusterOf.set(funder, key);
    }
    const tokens = buildBuyRadar(events, { now, windowMinutes: RADAR_WINDOWS[window], clusterOf });
    const identity = await getEvmTokenNames(chain, tokens.map((t) => t.mint));
    for (const t of tokens) {
      const holding = new Set(t.buyers.filter((b) => !b.exited).map((b) => b.walletId));
      const boughtNative = events.filter((e) => e.side === "buy" && e.tokenMint === t.mint && holding.has(e.walletId) && e.quoteKind === "NATIVE").reduce((n, e) => n + e.quoteAmount, 0);
      rows.push({ ...t, chain, boughtNative, symbol: identity.get(t.mint)?.symbol ?? shortAddress(t.mint, 6, 4), logoUrl: identity.get(t.mint)?.logoUrl ?? null });
    }
  }
  rows.sort((a, b) => b.independent - a.independent || b.holders - a.holders || b.lastBuyAt.localeCompare(a.lastBuyAt));
  return { rows: rows.slice(0, 20), followed: wallets.length, walletName: (a) => names.get(a) ?? shortAddress(a, 6, 4) };
}
