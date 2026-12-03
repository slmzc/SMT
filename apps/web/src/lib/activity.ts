import "server-only";
import { MOVED_SOURCE, activityStatus, type ActivityStatus, type Chain } from "@smia/shared";
import { getRepository, getWalletMonitorRepository } from "./repository";

export interface Moved { address: string; sol: number; at: string; via: string[]; traded: boolean }

/** Whether each saved wallet still trades, from stored history and what the monitor has seen. No provider calls. */
export async function loadActivity(wallets: readonly { address: string; walletId: string; chain?: Chain }[]) {
  const repo = await getRepository();
  const monitor = await getWalletMonitorRepository();
  const list = wallets.slice(0, 120);
  const now = new Date();
  const [states, events] = await Promise.all([monitor.getStates(list.map((w) => w.walletId)), monitor.listEvents({ limit: 2000 })]);
  const readByMonitor = new Map(states.map((s) => [s.walletId, s.lastSuccessAt]));
  const out = new Map<string, ActivityStatus>();
  for (let i = 0; i < list.length; i += 10) {
    await Promise.all(list.slice(i, i + 10).map(async (w) => {
      const [trades, detail] = await Promise.all([repo.listTrades(w.walletId, 2000), repo.findWallet(w.chain ?? "solana", w.address)]);
      const reads = [readByMonitor.get(w.walletId), ...(detail?.metricsSnapshots.map((s) => s.capturedAt) ?? [])].filter((x): x is string => Boolean(x)).sort();
      out.set(w.address, activityStatus({
        tradeTimes: [...trades.map((t) => t.blockTime), ...events.filter((e) => e.walletId === w.walletId).map((e) => e.blockTime)],
        readAt: reads.at(-1) ?? null, now,
      }));
    }));
  }
  return out;
}

/** Where each wallet's money may have moved, as found earlier (keyed by the wallet it left). */
export async function loadMoved(): Promise<Map<string, Moved[]>> {
  const repo = await getRepository();
  const out = new Map<string, Moved[]>();
  for (const e of await repo.listDiscoveryEvents({ sources: [MOVED_SOURCE], limit: 2000 })) {
    const m = e.event.metadata ?? {};
    const from = String(m.from ?? "");
    if (!from) continue;
    out.set(from, [...(out.get(from) ?? []), { address: e.address, sol: Number(m.sol) || 0, at: String(m.at ?? e.event.seenAt), via: Array.isArray(m.via) ? m.via.map(String) : [], traded: Boolean(m.traded) }]);
  }
  return out;
}
