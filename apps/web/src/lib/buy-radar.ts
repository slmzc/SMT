import "server-only";
import {
  RADAR_WINDOWS, SOL_MINT, WINNER_SOURCE, buildBuyRadar, buildSellRadar, impliedMarketCap, judgeTrader, shortAddress, syntheticAddress,
  type RadarWindow, type WalletActivityEvent,
} from "@smia/shared";
import { getClusterRepository, getConfig, getRepository, getWalletMonitorRepository } from "./repository";
import { loadDevs } from "./dev-intel";
import { getQuotes } from "./market";
import { getRiskViews } from "./risk";
import { getTokenSupplies } from "./token-supply";
import { MOVE_SOURCE } from "./move-source";
import { loadOperators } from "./operators";
import { repeatWinners } from "./repeat-winners";
import { getTokenNames } from "./token-names";
import { followedWallets } from "./wallet-monitor";

const EVENT_LIMIT = 500;

/** Demo mode has no chain to watch, so the panel is drawn from invented, clearly labelled buys. Nothing is stored. */
function demoEvents(now: Date): WalletActivityEvent[] {
  const ev = (i: number, token: string, minsAgo: number, sol: number): WalletActivityEvent => ({
    id: `demo-${i}-${token}`, walletId: "", chain: "solana", walletAddress: syntheticAddress(`buyer-${i}`), signature: `synthetic-radar-${i}-${token}`,
    tokenMint: syntheticAddress(`demo-token-${token}`), side: "buy", blockTime: new Date(now.getTime() - minsAgo * 60_000).toISOString(),
    tokenAmount: 1000, quoteMint: "So11111111111111111111111111111111111111112", quoteAmount: sol, quoteKind: "SOL", source: "SYNTHETIC", tier: "standard", detectedAt: now.toISOString(),
  });
  return [ev(0, "9", 4, 3), ev(2, "9", 11, 1.5), ev(5, "9", 18, 2), ev(9, "9", 41, 0.8), ev(1, "8", 25, 5), ev(3, "8", 55, 1), ev(4, "7", 9, 0.5)];
}

export async function loadBuyRadar(window: RadarWindow, opts: { hideBots?: boolean } = {}) {
  const now = new Date();
  const cfg = getConfig();
  const [repo, monitor, clusters] = await Promise.all([getRepository(), getWalletMonitorRepository(), getClusterRepository()]);
  const [stored, followed, groups, control, runs] = await Promise.all([
    monitor.listEvents({ limit: EVENT_LIMIT }), followedWallets(), clusters.listClusters("solana", { includeDismissed: false }),
    monitor.getControl(), monitor.listRuns(1),
  ]);
  const synthetic = cfg.mode === "demo" && stored.length === 0;
  let events = stored;
  if (synthetic) {
    events = demoEvents(now);
    const ids = await repo.lookupWallets("solana", events.map((e) => e.walletAddress));
    events = events.map((e) => ({ ...e, walletId: ids.get(e.walletAddress)?.id ?? e.walletAddress }));
  }
  // Wallets that usually sell within a minute of buying, judged from their stored trades.
  const bots = new Set<string>();
  const byAddress = new Map(events.map((e) => [e.walletAddress, e.walletId]));
  for (const [address, walletId] of [...byAddress].slice(0, 80)) {
    const trades = synthetic ? [] : await repo.listTrades(walletId, 1000);
    if (trades.length && judgeTrader(trades).grade === "fast-bot") bots.add(address);
  }
  if (opts.hideBots) events = events.filter((e) => !bots.has(e.walletAddress));
  const clusterOf = new Map(groups.flatMap((c) => c.members.map((a) => [a, c.key] as const)));
  // Wallets paid by the same main wallet are one trader, not several.
  const first = buildBuyRadar(events, { now, windowMinutes: RADAR_WINDOWS[window], clusterOf });
  // The trail is read before each wallet's first stored buy, which can be much older than the buy on the radar.
  const ops = await loadOperators(first.flatMap((t) => t.buyers.map((b) => b.address)));
  for (const [address, t] of ops.trails) {
    clusterOf.set(address, `main:${t.main}`);
    clusterOf.set(t.main, `main:${t.main}`);
  }
  const tokens = buildBuyRadar(events, { now, windowMinutes: RADAR_WINDOWS[window], clusterOf });
  const allDevs = await loadDevs();
  const lookup = await repo.lookupWallets("solana", [...new Set([...ops.trails.values()].map((t) => t.main).concat(tokens.flatMap((t) => [...t.buyers.map((b) => b.address), ...(allDevs.byMint.get(t.mint) ? [allDevs.byMint.get(t.mint)!.address] : [])])))]);
  const names = await getTokenNames(tokens.map((t) => t.mint));
  const winnerEvents = await repo.listDiscoveryEvents({ sources: [WINNER_SOURCE], limit: 2000 });
  const winners = new Set(winnerEvents.map((e) => e.address));
  const followedSet = new Set(followed.map((w) => w.address));
  const devs = allDevs;
  // The creator selling is worth knowing even when the creator is not followed.
  const devInfo = new Map<string, { address: string; walletId: string; sold: string | null }>();
  for (const t of tokens) {
    const d = devs.byMint.get(t.mint);
    if (!d) continue;
    const stored = await repo.listTrades(d.walletId, 500);
    const sells = [...stored.filter((x) => x.tokenMint === t.mint && x.side === "sell").map((x) => x.blockTime),
      ...events.filter((x) => x.walletAddress === d.address && x.tokenMint === t.mint && x.side === "sell").map((x) => x.blockTime)].sort();
    devInfo.set(t.mint, { address: d.address, walletId: d.walletId, sold: sells.at(-1) ?? null });
  }
  return {
    events, clusterOf, bots,
    now, tokens, devInfo, ops, mains: ops.watched.size, devs: new Set(devs.byAddress.keys()),
    from: new Date(now.getTime() - RADAR_WINDOWS[window] * 60_000), names, synthetic, winners,
    nameOf: (a: string) => lookup.get(a)?.displayLabel ?? shortAddress(a, 4, 4),
    walletIdOf: (a: string) => lookup.get(a)?.id ?? null,
    followed: followed.map((w) => w.address),
    unfollowedWinners: repeatWinners(winnerEvents).filter((a) => !followedSet.has(a)).length,
    oneWinOnly: winners.size - repeatWinners(winnerEvents).length,
    paused: control.paused,
    lastCheck: runs[0]?.startedAt ?? null,
    truncated: !synthetic && events.length === EVENT_LIMIT && events.every((e) => Date.parse(e.blockTime) >= now.getTime() - RADAR_WINDOWS[window] * 60_000),
    live: cfg.mode === "live" && Boolean(cfg.heliusKey),
    webhookReady: Boolean(cfg.webhookSecret),
  };
}

/** Prices, warnings, sales and token moves shown around the radar cards. Every part may be missing. */
export async function loadRadarExtras(data: Awaited<ReturnType<typeof loadBuyRadar>>, window: RadarWindow) {
  const repo = await getRepository();
  const sells = buildSellRadar(data.events, { now: data.now, windowMinutes: RADAR_WINDOWS[window], clusterOf: data.clusterOf, limit: 8 });
  const since = data.from.getTime();
  const followed = new Set(data.followed);
  const moves = (await repo.listDiscoveryEvents({ sources: [MOVE_SOURCE], limit: 50 }))
    .filter((e) => Date.parse(e.event.seenAt) >= since && followed.has(e.address))
    .map((e) => ({ from: e.address, walletId: e.walletId, to: String(e.event.metadata?.to ?? ""), mint: String(e.event.metadata?.mint ?? ""), amount: Number(e.event.metadata?.amount), at: e.event.seenAt }))
    .slice(0, 10);
  const mints = data.tokens.map((t) => t.mint);
  const [quotes, supplies, risks, names] = await Promise.all([
    getQuotes([SOL_MINT, ...mints]), getTokenSupplies(mints), getRiskViews(mints),
    getTokenNames([...sells.map((s) => s.mint), ...moves.map((m) => m.mint)]),
  ]);
  const lookup = await repo.lookupWallets("solana", [...new Set([...sells.flatMap((s) => s.sellers), ...moves.map((m) => m.from)])]);
  const solUsd = quotes.get(SOL_MINT)?.priceUsd ?? null;
  // Market cap implied by the first followed buy in the window. SOL is converted at today's price, so it is an estimate.
  const entryCap = new Map<string, number>();
  for (const e of [...data.events].filter((x) => x.side === "buy" && Date.parse(x.blockTime) >= since).sort((a, b) => a.blockTime.localeCompare(b.blockTime))) {
    const usd = e.quoteKind === "USD" ? e.quoteAmount : e.quoteKind === "SOL" && solUsd ? e.quoteAmount * solUsd : null;
    const supply = supplies.get(e.tokenMint)?.supply;
    const cap = usd !== null && supply ? impliedMarketCap(usd, e.tokenAmount, supply) : null;
    if (cap !== null && !entryCap.has(e.tokenMint)) entryCap.set(e.tokenMint, cap);
  }
  return {
    sells, moves, names, quotes, entryCap, risks,
    nameOf: (a: string) => lookup.get(a)?.displayLabel ?? shortAddress(a, 4, 4),
    walletIdOf: (a: string) => lookup.get(a)?.id ?? null,
  };
}
