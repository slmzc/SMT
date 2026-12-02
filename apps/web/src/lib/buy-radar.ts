import "server-only";
import {
  RADAR_WINDOWS, WINNER_SOURCE, buildBuyRadar, shortAddress, syntheticAddress,
  type RadarWindow, type WalletActivityEvent,
} from "@smia/shared";
import { getClusterRepository, getConfig, getRepository, getWalletMonitorRepository } from "./repository";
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

export async function loadBuyRadar(window: RadarWindow) {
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
  const clusterOf = new Map(groups.flatMap((c) => c.members.map((a) => [a, c.key] as const)));
  const tokens = buildBuyRadar(events, { now, windowMinutes: RADAR_WINDOWS[window], clusterOf });
  const lookup = await repo.lookupWallets("solana", [...new Set(tokens.flatMap((t) => t.buyers.map((b) => b.address)))]);
  const names = await getTokenNames(tokens.map((t) => t.mint));
  const winnerEvents = await repo.listDiscoveryEvents({ sources: [WINNER_SOURCE], limit: 2000 });
  const winners = new Set(winnerEvents.map((e) => e.address));
  const followedSet = new Set(followed.map((w) => w.address));
  return {
    now, tokens, names, synthetic, winners,
    nameOf: (a: string) => lookup.get(a)?.displayLabel ?? shortAddress(a, 4, 4),
    walletIdOf: (a: string) => lookup.get(a)?.id ?? null,
    followed: followed.map((w) => w.address),
    unfollowedWinners: [...winners].filter((a) => !followedSet.has(a)).length,
    paused: control.paused,
    lastCheck: runs[0]?.startedAt ?? null,
    truncated: !synthetic && events.length === EVENT_LIMIT && events.every((e) => Date.parse(e.blockTime) >= now.getTime() - RADAR_WINDOWS[window] * 60_000),
    live: cfg.mode === "live" && Boolean(cfg.heliusKey),
    webhookReady: Boolean(cfg.webhookSecret),
  };
}
