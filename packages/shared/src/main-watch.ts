import { leaseBudget } from "./budget";
import { CHILD_TAG, FUNDED_SOURCE, MAIN_TAG, newlyFunded, type NewlyFunded } from "./funding-trail";
import { buildEntityIndex } from "./known-entities";
import type { TradeHistoryProvider, TransferHistoryProvider } from "./providers";
import type { WalletRepository } from "./repository";
import { utcDay } from "./trace-service";
import { pushedActivity, type NewActivityEvent } from "./wallet-monitor";

/** Money sent before this long ago is old news when a main wallet is checked. */
export const WATCH_LOOKBACK_HOURS = 24;
export const MAINS_PER_RUN = 3;
/** Marks a funded wallet whose buys since the payment have not been read yet (for example, one the webhook saved). */
export const UNREAD_TAG = "funded-unread";

export interface MainWallet { walletId: string; address: string }

export async function listMainWallets(wallets: WalletRepository): Promise<MainWallet[]> {
  const out: MainWallet[] = [];
  for (let page = 1; page <= 3; page++) {
    const r = await wallets.listWallets({ chain: "solana", tag: MAIN_TAG, status: "active", pageSize: 100, page });
    out.push(...r.items.map((w) => ({ walletId: w.id, address: w.address })));
    if (page >= r.pageCount) break;
  }
  return out;
}

/** Saves a wallet that received money from a main wallet and follows it. Returns its id, or null if it was already known. */
export async function saveFundedWallet(wallets: WalletRepository, main: string, f: NewlyFunded, synthetic = false): Promise<string | null> {
  const res = await wallets.ingestDiscovery({
    chain: "solana", address: f.address, source: FUNDED_SOURCE, isSynthetic: synthetic,
    reason: `Received ${f.sol.toFixed(2)} SOL from watched main wallet ${main.slice(0, 4)}…${main.slice(-4)}`,
    dedupeKey: `fund:${main}`, seenAt: f.at, metadata: { main, sol: f.sol, at: f.at, signature: f.signature },
  });
  const wallet = await wallets.findWallet("solana", f.address);
  // A wallet the person archived or excluded stays that way; one seen before from this main is not announced again.
  if (!wallet || wallet.status !== "active" || wallet.tags.some((t) => t.tag === CHILD_TAG)) return null;
  await wallets.addTag(res.walletId, CHILD_TAG, "auto");
  await wallets.addTag(res.walletId, UNREAD_TAG, "auto");
  await wallets.setFlags(res.walletId, { isMonitored: true });
  return res.walletId;
}

export interface MainWatchDeps {
  wallets: WalletRepository;
  provider: TransferHistoryProvider & TradeHistoryProvider;
  insertEvents: (events: NewActivityEvent[]) => Promise<unknown>;
  dailyCap: number;
  automationShare?: number;
  now?: () => Date;
}

export interface MainWatchResult { checked: number; found: number; buys: number; stoppedReason: string | null }

/**
 * Looks at what watched main wallets sent out lately. A new receiver is saved, followed, and its swaps since the money
 * arrived are read at once, so a buy made before the next poll is not lost. A few mains per run, in rotation.
 */
export async function checkMainWallets(deps: MainWatchDeps, slot: number): Promise<MainWatchResult> {
  const now = deps.now ?? (() => new Date());
  const result: MainWatchResult = { checked: 0, found: 0, buys: 0, stoppedReason: null };
  const mains = await listMainWallets(deps.wallets);
  if (!mains.length) return result;
  const turn = Array.from({ length: Math.min(MAINS_PER_RUN, mains.length) }, (_, i) => mains[(slot * MAINS_PER_RUN + i) % mains.length]!);
  const entities = buildEntityIndex(await deps.wallets.listKnownEntities("solana"));
  const mainSet = new Set(mains.map((m) => m.address));
  const day = utcDay(now());
  const take = async () => {
    const l = await leaseBudget(deps.wallets, { provider: deps.provider.id, day, calls: 1, dailyCap: deps.dailyCap, ...(deps.automationShare !== undefined ? { automationShare: deps.automationShare } : {}) });
    if (!l.granted) {
      await l.release();
      result.stoppedReason = "Provider budget for today is used up.";
      return false;
    }
    await l.wallets(deps.wallets).addProviderUsage(deps.provider.id, day, 1);
    await l.release();
    return true;
  };
  const since = new Date(now().getTime() - WATCH_LOOKBACK_HOURS * 3_600_000).toISOString();
  for (const main of turn) {
    if (!(await take())) break;
    const page = await deps.provider.fetchTransferHistory(main.address, { maxPages: 1 });
    result.checked++;
    // Receivers already saved from this check or earlier are skipped, so the limit applies to new ones only.
    const all = newlyFunded(page.transactions, main.address, { since, known: mainSet, isService: (a) => entities.has("solana", a), limit: 50 });
    const known = await deps.wallets.lookupWallets("solana", all.map((f) => f.address));
    for (const f of all.filter((x) => !known.has(x.address)).slice(0, 5)) {
      if (await saveFundedWallet(deps.wallets, main.address, f)) result.found++;
    }
  }
  await readUnread(deps, take, now, result);
  return result;
}

/** Reads the swaps made since the payment, once, for funded wallets not read yet. The monitor itself starts from "now". */
async function readUnread(deps: MainWatchDeps, take: () => Promise<boolean>, now: () => Date, result: MainWatchResult) {
  const unread = await deps.wallets.listWallets({ chain: "solana", tag: UNREAD_TAG, status: "active", pageSize: 5, page: 1 });
  if (!unread.items.length) return;
  const paidAt = new Map<string, string>();
  for (const e of await deps.wallets.listDiscoveryEvents({ sources: [FUNDED_SOURCE], limit: 500 })) {
    const at = String(e.event.metadata?.at ?? e.event.seenAt);
    if (!paidAt.has(e.address) || at > paidAt.get(e.address)!) paidAt.set(e.address, at);
  }
  for (const w of unread.items) {
    if (!(await take())) return;
    const swaps = await deps.provider.fetchSwapHistory(w.address, { maxPages: 1 });
    const from = paidAt.get(w.address) ?? now().toISOString();
    const events = pushedActivity(swaps.transactions, new Map([[w.address, { walletId: w.id }]]), now()).filter((e) => e.blockTime >= from);
    if (events.length) await deps.insertEvents(events);
    // A wallet that has not bought yet needs no second read: the monitor follows it from here on.
    await deps.wallets.removeTag(w.id, UNREAD_TAG);
    result.buys += events.filter((e) => e.side === "buy").length;
  }
}
