import { SOL_MINT, USDC_MINT, USDT_MINT } from "./analytics";
import type { WalletActivityEvent } from "./wallet-monitor";

/**
 * Which tokens the followed wallets are buying right now. Calculated from stored activity only. Buying together can come
 * before a price rise, and can equally be one team setting up a trap: this is a lead to check, not a recommendation.
 */
export type RadarLevel = "crowd" | "pair" | "single";

export interface RadarBuyer {
  walletId: string;
  address: string;
  clusterKey: string | null;
  buys: number;
  sells: number;
  firstBuyAt: string;
  lastBuyAt: string;
  boughtSol: number;
  boughtUsd: number;
  /** Sold at least as many tokens as it bought in the window: shown, not counted. */
  exited: boolean;
}

export interface RadarToken {
  mint: string;
  level: RadarLevel;
  /** Wallets still holding what they bought in the window. */
  holders: number;
  /** The same, with wallets of one money-linked cluster counted once. */
  independent: number;
  exited: number;
  boughtSol: number;
  boughtUsd: number;
  firstBuyAt: string;
  lastBuyAt: string;
  /** Wallets whose first buy was within the last `FRESH_MINUTES`. */
  fresh: number;
  buyers: RadarBuyer[];
}

export const RADAR_WINDOWS = { "1h": 60, "6h": 360, "24h": 1440 } as const;
export type RadarWindow = keyof typeof RADAR_WINDOWS;
export const FRESH_MINUTES = 30;
const BASE = new Set<string>([SOL_MINT, USDC_MINT, USDT_MINT]);

export function buildBuyRadar(
  events: readonly WalletActivityEvent[],
  opts: { now: Date; windowMinutes: number; clusterOf?: ReadonlyMap<string, string>; limit?: number },
): RadarToken[] {
  const now = opts.now.getTime();
  const from = now - opts.windowMinutes * 60_000;
  const byMint = new Map<string, Map<string, WalletActivityEvent[]>>();
  const seen = new Set<string>();
  for (const e of events) {
    const t = Date.parse(e.blockTime);
    const key = `${e.walletId}|${e.signature}|${e.tokenMint}|${e.side}`;
    if (BASE.has(e.tokenMint) || !(t >= from && t <= now + 60_000) || seen.has(key)) continue;
    seen.add(key);
    const m = byMint.get(e.tokenMint) ?? new Map<string, WalletActivityEvent[]>();
    m.set(e.walletId, [...(m.get(e.walletId) ?? []), e]);
    byMint.set(e.tokenMint, m);
  }

  const out: RadarToken[] = [];
  for (const [mint, perWallet] of byMint) {
    const buyers: RadarBuyer[] = [];
    for (const [walletId, list] of perWallet) {
      const buys = list.filter((e) => e.side === "buy").sort((a, b) => a.blockTime.localeCompare(b.blockTime));
      if (!buys.length) continue;
      const sells = list.filter((e) => e.side === "sell");
      const sum = (q: "SOL" | "USD") => buys.filter((e) => e.quoteKind === q).reduce((n, e) => n + e.quoteAmount, 0);
      const amount = (l: readonly WalletActivityEvent[]) => l.reduce((n, e) => n + e.tokenAmount, 0);
      buyers.push({
        walletId, address: buys[0]!.walletAddress, clusterKey: opts.clusterOf?.get(buys[0]!.walletAddress) ?? null,
        buys: buys.length, sells: sells.length, firstBuyAt: buys[0]!.blockTime, lastBuyAt: buys[buys.length - 1]!.blockTime,
        boughtSol: sum("SOL"), boughtUsd: sum("USD"), exited: amount(sells) >= amount(buys),
      });
    }
    const holding = buyers.filter((b) => !b.exited);
    if (!holding.length) continue;
    const independent = new Set(holding.map((b) => b.clusterKey ?? `w:${b.walletId}`)).size;
    buyers.sort((a, b) => a.firstBuyAt.localeCompare(b.firstBuyAt) || a.walletId.localeCompare(b.walletId));
    out.push({
      mint,
      level: independent >= 3 ? "crowd" : independent === 2 ? "pair" : "single",
      holders: holding.length, independent, exited: buyers.length - holding.length,
      boughtSol: holding.reduce((n, b) => n + b.boughtSol, 0), boughtUsd: holding.reduce((n, b) => n + b.boughtUsd, 0),
      firstBuyAt: holding.map((b) => b.firstBuyAt).sort()[0]!, lastBuyAt: holding.map((b) => b.lastBuyAt).sort().at(-1)!,
      fresh: holding.filter((b) => now - Date.parse(b.firstBuyAt) <= FRESH_MINUTES * 60_000).length,
      buyers,
    });
  }
  return out
    .sort((a, b) => b.independent - a.independent || b.holders - a.holders || b.lastBuyAt.localeCompare(a.lastBuyAt) || a.mint.localeCompare(b.mint))
    .slice(0, opts.limit ?? 12);
}
